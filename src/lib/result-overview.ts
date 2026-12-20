import { buildFactSheetPreview } from '@/lib/fact-sheet';
import type { TransactionState } from '@/lib/transaction-state';
import type { ExtractionFieldKey } from '@/types/extraction';
import type { ReviewHold } from '@/lib/review-hold';

export type ResultTask = {
  key: ExtractionFieldKey | 'editing';
  label: string;
  action: 'text' | 'file' | 'manual' | 'payment' | 'recover';
};

const labels = {
  merchantName: '核对商家名称',
  itemName: '补充商品或服务',
  transactionDate: '核对交易日期',
  amount: '核对付款记录和金额',
} as const;

/** 待办与事实单使用同一份资格投影，不从口述或材料名猜测已确认事实。 */
export function resultOverview(transaction: TransactionState, pending: ReviewHold) {
  const sheet = buildFactSheetPreview(transaction);
  if (pending) return { facts: [], memories: [], tasks: [
    { key: 'editing', label: '完成或取消正在进行的修改', action: 'recover' },
  ] as ResultTask[] };
  const tasks: ResultTask[] = [];
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    if (sheet.facts.some(fact => fact.key === key)) continue;
    const memory = sheet.memories.some(fact => fact.key === key);
    tasks.push({
      key,
      label: memory ? `${labels[key]}的材料依据（目前仅有回忆）` : labels[key],
      action: key === 'amount' && transaction.paymentReview.target ? 'payment'
        : transaction.material ? 'file'
        : transaction.paymentReview.materials.some(material => !material.removed) ? 'text' : 'manual',
    });
  }
  return { facts: sheet.facts, memories: sheet.memories, tasks };
}
