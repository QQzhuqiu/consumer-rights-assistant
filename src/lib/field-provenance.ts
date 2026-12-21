import {
  FIELD_LABELS,
  type ExtractedField,
  type ExtractionFieldKey,
  type FieldBasis,
} from '@/types/extraction';

/** 本人交易永远从空白开始，不复用示例值或示例备注。 */
export function createBlankFields(): ExtractedField[] {
  return (Object.keys(FIELD_LABELS) as ExtractionFieldKey[]).map((key) => ({
    key,
    label: FIELD_LABELS[key],
    value: null,
    source: 'unconfirmed',
    confidence: 'unknown',
    confirmed: false,
  }));
}

/** 只撤销依赖旧材料的字段，保留值作为草稿，不给它们附上新材料。 */
export function invalidateMaterialFields(
  fields: ExtractedField[],
  materialId: string,
  status: 'replaced' | 'removed',
): ExtractedField[] {
  return fields.map((field) =>
    field.basis?.kind === 'material' &&
    field.basis.materialId === materialId &&
    field.basis.status === 'current'
      ? { ...field, confirmed: false, basis: { ...field.basis, status } }
      : field,
  );
}

export function canConfirmField(field: Pick<ExtractedField, 'basis'>): boolean {
  return (field.basis?.kind !== 'material' && field.basis?.kind !== 'text' && field.basis?.kind !== 'text-field') ||
    field.basis.status === 'current';
}

/** undefined 表示没有重选依据。原样保存返回同一个对象，不产生无效变更。 */
export function applyFieldEdit(
  field: ExtractedField,
  draftValue: string,
  chosenBasis?: FieldBasis,
): ExtractedField {
  const trimmed = draftValue.trim();
  if (trimmed === (field.value?.trim() ?? '') && chosenBasis === undefined) {
    return field;
  }
  const { note: _oldNote, ...rest } = field;
  void _oldNote;
  return {
    ...rest,
    value: trimmed === '' ? null : trimmed,
    source: 'user',
    confirmed: false,
    confidence: trimmed === '' ? 'unknown' : field.confidence,
    basis: chosenBasis ?? field.basis ?? { kind: 'memory' },
  };
}

export function formatFieldBasis(
  field: Pick<ExtractedField, 'source' | 'basis'>,
): string {
  if (field.source === 'fixture') return '固定示例（合成数据）';
  if (field.source === 'mock') return '演示测试数据';
  if (field.source === 'model') return '模型提取，尚需人工核对';
  if (field.basis?.kind === 'text-field') {
    const b = field.basis;
    return `${b.fromTranscript ? '图片转写' : '文本材料'} ${b.materialNumber} · 版本 ${b.materialVersion} · ${b.method === 'rule' ? '由文本提取后本人确认' : '对照文本手填'} · ${b.status === 'current' ? '当前原句依据' : '依据已变更，需重新核对'}`;
  }
  if (field.basis?.kind === 'text') {
    const basis = field.basis;
    const method = basis.method === 'rule' ? '本地规则提取' : '你对照文本手动核对';
    return `${method} · ${basis.fromTranscript ? '图片转写' : '文本材料'}版本 ${basis.materialVersion}` +
      (basis.status === 'current' ? ' · 用户选择的当前依据' : ' · 原依据已撤回或变更，需重新核对');
  }
  if (field.source === 'unconfirmed') return '尚未填写依据';
  if (!field.basis || field.basis.kind === 'memory') {
    return '你手动填写 · 凭记忆填写';
  }
  const { materialName, status } = field.basis;
  if (status === 'current') return `你手动填写 · 对照${field.basis.fileKind === 'pdf' ? 'PDF' : '截图'}手填 · 本地材料「${materialName}」`;
  return `你手动填写 · 原依据「${materialName}」已${status === 'replaced' ? '替换' : '移除'}，需重新核对`;
}
