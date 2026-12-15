import { createInitialFields } from '@/lib/extraction-fixture';
import { createBlankFields, invalidateMaterialFields } from '@/lib/field-provenance';
import type { ExtractedField, LocalMaterial } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT, type UserCaseContext } from '@/types/user-case';
import {
  createPaymentReviewState,
  effectivePaymentField,
  paymentReducer,
} from '@/lib/payment-review';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';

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

/** 本人交易的写入口拒绝演示载荷，防止恢复样例或 mock 意外写入。 */
export function updateTransactionFields(
  state: TransactionState,
  fields: ExtractedField[],
): TransactionState {
  if (state.mode === 'own' && fields.some((field) =>
    field.source === 'fixture' || field.source === 'mock',
  )) return state;
  return {
    ...state,
    fields: state.paymentReview.target === null ? fields : fields.map((field) =>
      field.key === 'amount' ? state.fields.find((entry) => entry.key === 'amount')! : field),
  };
}

/** 所有结果、预览与摘要只读取这一份金额投影，不保留第二条独立事实。 */
export function transactionFields(state: TransactionState): ExtractedField[] {
  if (state.paymentReview.target === null) return state.fields;
  const amount = effectivePaymentField(state.paymentReview);
  return state.fields.map((field) => field.key === 'amount' ? amount : field);
}

export function updateTransactionPayment(
  state: TransactionState,
  action: PaymentAction,
): TransactionState {
  if (state.mode === 'demo') return state;
  const paymentReview = paymentReducer(state.paymentReview, action);
  return paymentReview === state.paymentReview ? state : { ...state, paymentReview };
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
