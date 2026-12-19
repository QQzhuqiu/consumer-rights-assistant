export type ReviewHold = 'checking' | 'field' | 'material' | 'payment' | null;
export const REVIEW_HOLDS = {
  checking: '正在检查新凭证。检查完成后，事实单和 AI 整理会自动更新。',
  field: '有字段正在编辑。请先保存或取消修改，再预览事实单或 AI 整理。',
  payment: '实付选择或理由已修改。请重新确认或恢复原选择，再预览事实单或 AI 整理。',
  material: '有材料正在编辑。请先保存或取消修改，再预览事实单或 AI 整理。',
};
export function reviewHold(flags: { checking: boolean; material: boolean; field: boolean; payment: boolean }): ReviewHold {
  return flags.checking ? 'checking' : flags.material ? 'material' : flags.field ? 'field' : flags.payment ? 'payment' : null;
}
