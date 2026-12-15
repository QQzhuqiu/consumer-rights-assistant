import { createInitialFields } from '@/lib/extraction-fixture';
import { createBlankFields, invalidateMaterialFields } from '@/lib/field-provenance';
import type { ExtractedField, LocalMaterial } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT, type UserCaseContext } from '@/types/user-case';

export type TransactionMode = 'own' | 'demo';

/** 一笔交易的内存输入；id 同时隔离各步骤内部的草稿、勾选和请求。 */
export type TransactionState = {
  id: number;
  mode: TransactionMode;
  fields: ExtractedField[];
  userContext: UserCaseContext;
  material: LocalMaterial | null;
  evidenceVersion: number;
};

export function createTransaction(mode: TransactionMode, id: number): TransactionState {
  return {
    id,
    mode,
    fields: mode === 'demo' ? createInitialFields() : createBlankFields(),
    userContext: { ...EMPTY_USER_CASE_CONTEXT },
    material: null,
    evidenceVersion: 0,
  };
}

export function hasTransactionContent(state: TransactionState): boolean {
  return state.material !== null ||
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
  return { ...state, fields };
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
