import { createInitialFields } from '@/lib/extraction-fixture';
import { canConfirmField, createBlankFields, invalidateMaterialFields } from '@/lib/field-provenance';
import type { ExtractedField, ExtractionFieldKey, LocalMaterial } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT, type UserCaseContext } from '@/types/user-case';
import {
  createPaymentReviewState,
  effectivePaymentField,
  paymentReducer,
} from '@/lib/payment-review';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';
import { textBasisValid } from '@/lib/text-field-review';

export type TransactionMode = 'own' | 'demo';

/** 一笔交易的内存输入；id 同时隔离各步骤内部的草稿、勾选和请求。 */
export type TransactionState = {
  id: number;
  mode: TransactionMode;
  fields: ExtractedField[];
  userContext: UserCaseContext;
  material: LocalMaterial | null;
  evidenceVersion: number;
  paymentReview: PaymentReviewState;
  /** 另一笔订单留下的草稿，只允许逐项复核。 */
  orderReviewKeys: ExtractionFieldKey[];
};

export function createTransaction(mode: TransactionMode, id: number): TransactionState {
  return {
    id,
    mode,
    fields: mode === 'demo' ? createInitialFields() : createBlankFields(),
    userContext: { ...EMPTY_USER_CASE_CONTEXT },
    material: null,
    evidenceVersion: 0,
    paymentReview: createPaymentReviewState(),
    orderReviewKeys: [],
  };
}

export function hasTransactionContent(state: TransactionState): boolean {
  return state.material !== null ||
    state.paymentReview.materials.length > 0 ||
    state.fields.some((field) =>
      field.value !== null || field.confirmed || field.source === 'user',
    ) ||
    Object.values(state.userContext).some((value) => value.trim() !== '');
}

/** 手填编号只与当前完整订单号逐字核对，不能凭尾号视为一致。 */
export function hasOrderIdConflict(state: TransactionState): boolean {
  const current = state.paymentReview.target?.identity.orderId?.value.trim();
  const typed = state.fields.find((field) => field.key === 'orderId')?.value?.trim();
  return !!current && !!typed && current !== typed;
}

/** 本人交易的写入口拒绝演示载荷，防止恢复样例或 mock 意外写入。 */
export function updateTransactionFields(
  state: TransactionState,
  fields: ExtractedField[],
): TransactionState {
  if (state.mode === 'own' && fields.some((field) =>
    field.source === 'fixture' || field.source === 'mock',
  )) return state;
  fields = fields.map(field => textBasisValid(field, state.paymentReview) ? field : { ...field, confirmed: false });
  if (state.paymentReview.target === null) return { ...state, fields };
  const conflicting = hasOrderIdConflict({ ...state, fields });
  const nextFields = fields.map((field) => {
    if (field.key === 'amount') return state.fields.find((entry) => entry.key === 'amount')!;
    if (field.confirmed && (state.orderReviewKeys.includes(field.key) ||
      (field.key === 'orderId' && conflicting))) return { ...field, confirmed: false };
    return field;
  });
  return {
    ...state, fields: nextFields,
    orderReviewKeys: state.orderReviewKeys.filter((key) =>
      nextFields.some((field) => field.key === key && field.value?.trim())),
  };
}

/** 只在用户逐项检查旧订单草稿后调用。批量确认不走这个入口。 */
export function confirmOrderField(state: TransactionState, key: ExtractionFieldKey): TransactionState {
  if (!state.orderReviewKeys.includes(key) || (key === 'orderId' && hasOrderIdConflict(state))) return state;
  const field = state.fields.find((entry) => entry.key === key);
  if (!field?.value?.trim() || !canConfirmField(field)) return state;
  return {
    ...state,
    fields: state.fields.map((entry) => entry === field ? { ...entry, confirmed: true } : entry),
    orderReviewKeys: state.orderReviewKeys.filter((reviewKey) => reviewKey !== key),
  };
}

/** 快捷区的逐项明确确认，必须对照当前有效依据；不接受批量或记忆升级。 */
export function confirmReviewedFields(state: TransactionState, fields: ExtractedField[]): TransactionState {
  const reviewedKeys = fields.filter(f => f !== state.fields.find(old => old.key === f.key) &&
    f.confirmed && (f.basis?.kind === 'text-field' ? textBasisValid(f, state.paymentReview)
      : f.basis?.kind === 'material' && f.basis.materialId === state.material?.id && f.basis.status === 'current'))
    .map(f => f.key);
  return updateTransactionFields({ ...state, orderReviewKeys: state.orderReviewKeys.filter(key => !reviewedKeys.includes(key)) }, fields);
}

/** 所有结果、预览与摘要只读取这一份金额投影，不保留第二条独立事实。 */
export function transactionFields(state: TransactionState): ExtractedField[] {
  const checked = state.fields.map(field => {
    if (textBasisValid(field, state.paymentReview)) return field;
    if (field.basis?.kind !== 'text-field') return { ...field, confirmed: false };
    const basis = field.basis;
    const material = state.paymentReview.materials.find(m => m.id === basis.materialId);
    const status = material?.removed ? 'removed' : material?.version !== basis.materialVersion ? 'replaced' : 'withdrawn';
    return { ...field, confirmed: false, basis: { ...basis, status } } as ExtractedField;
  });
  if (state.paymentReview.target === null) return checked;
  const amount = effectivePaymentField(state.paymentReview);
  return checked.map((field) => field.key === 'amount' ? amount : field);
}

export function updateTransactionPayment(
  state: TransactionState,
  action: PaymentAction,
): TransactionState {
  if (state.mode === 'demo') return state;
  const paymentReview = paymentReducer(state.paymentReview, action);
  if (paymentReview === state.paymentReview) return state;
  // 失效写回保存，不能通过重新归入材料让旧确认自动复活。
  const invalidText = state.fields.some(field => !textBasisValid(field, paymentReview));
  const next = { ...state, paymentReview, fields: invalidText
    ? transactionFields({ ...state, paymentReview }).map((field) => field.key === 'amount' ? state.fields.find(f => f.key === 'amount')! : field)
    : state.fields };
  if (action.type === 'select-standalone' && paymentReview.standaloneMaterialId !== state.paymentReview.standaloneMaterialId) {
    return { ...next, fields: next.fields.map(field => ({ ...field, confirmed: false })),
      orderReviewKeys: next.fields.filter(f => f.key !== 'amount' && f.value?.trim()).map(f => f.key) };
  }
  if (action.type !== 'establish-target' || !paymentReview.target ||
    paymentReview.target === state.paymentReview.target) return next;

  const before = state.paymentReview.target?.identity;
  const after = paymentReview.target.identity;
  const changed = before
    ? before.platform?.value.trim() !== after.platform?.value.trim() ||
      before.orderId?.value.trim() !== after.orderId?.value.trim()
    : state.fields.some((field) => field.key === 'orderId' && field.confirmed) && hasOrderIdConflict(next);
  if (!changed) return next;
  // 草稿以及本地文件都保留，不把它们自动当作新订单的事实。
  return {
    ...next,
    fields: next.fields.map((field) => field.confirmed ? { ...field, confirmed: false } : field),
    orderReviewKeys: state.fields.filter((field) =>
      field.key !== 'amount' && field.value?.trim()).map((field) => field.key),
    paymentReview: {
      ...paymentReview,
      notice: '本次指定的订单与之前的订单不同。原手填内容已退回草稿，请按当前订单逐项核对。实付需单独确认。',
    },
  };
}

/** 只使依赖旧材料的字段失效，独立陈述与记忆录入继续保留。 */
export function changeTransactionMaterial(
  state: TransactionState,
  material: LocalMaterial | null,
): TransactionState {
  if (state.mode === 'demo' || state.material?.id === material?.id) return state;
  return {
    ...state,
    fields: state.material === null
      ? state.fields
      : invalidateMaterialFields(
          state.fields,
          state.material.id,
          material === null ? 'removed' : 'replaced',
        ),
    material,
    evidenceVersion: state.evidenceVersion + 1,
  };
}
