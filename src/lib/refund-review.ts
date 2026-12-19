import type { PaymentReviewState } from '@/types/payment-review';
import { parseCents } from '@/lib/payment-review';

export type RefundRecord = {
  materialId: string; materialNumber: number; version: number;
  start: number; end: number; quote: string;
  kind: 'promise' | 'request' | 'received' | 'unclear';
  status: 'negative' | 'failed' | 'pending' | 'future' | 'record' | 'uncertain';
  cents: number | null; currency: string | null; duplicate: boolean;
  amounts: { cents: number; currency: string | null }[];
  scope: 'current' | 'unassigned' | 'removed';
};
export const REFUND_KIND_LABELS = { promise: '承诺 / 预计退款', request: '退款申请', received: '到账文字记录', unclear: '退款信息不足' };
export const REFUND_STATUS_LABELS = {
  negative: '否定 / 未到账', failed: '失败 / 撤销', pending: '处理中 / 待核对',
  future: '将来 / 预计', record: '原文有到账 / 入账表述，尚需对照账户核对', uncertain: '语义不确定',
};
/** 退款只作有出处的核对记录。不求和、不推断欠退、不生成已确认字段。 */
export function buildRefundReview(state: PaymentReviewState): RefundRecord[] {
  const records: RefundRecord[] = [];
  const seen = new Set<string>();
  for (const m of state.materials) {
    // 同一行/句保留上下文，避免把句末“失败”“未到账”漏掉。
    for (const match of m.text.matchAll(/[^\n\r。；;｜|]+/g)) {
      let quote = match[0].trim();
      const after = m.text.slice(match.index + match[0].length);
      const previousLine = m.text.slice(0, match.index).trimEnd().split(/\r?\n/).at(-1) ?? '';
      if (/^摘要[:：]\s*退款$/.test(quote) && /^入账\s*\d/.test(previousLine.trim())) continue;
      const adjacentBankSummary = /^\r?\n\s*摘要[:：]\s*退款(?:\s|$)/.test(after);
      if (!/退款|退回|退还|承诺退|同意退|退[款钱]?\s*[¥￥]?\d/.test(quote) &&
        !(/^入账\s*\d/.test(quote) && adjacentBankSummary)) continue;
      const start = match.index + match[0].indexOf(quote);
      const suffix = /^(?:[｜|]|\r?\n)\s*((?:状态[:：]\s*[^\n\r。；;｜|]+)|(?:(?:失败|处理中|未到账|未入账|待到账|待入账|审核中|不确定)[^\n\r。；;｜|]*)|(?:摘要[:：]\s*退款))/.exec(m.text.slice(match.index + match[0].length));
      if (suffix) quote = m.text.slice(start, match.index + match[0].length + suffix[0].length).trim();
      const intention = /承诺|答应|同意退|将退|预计|会(?:为.{0,8})?退款|(?:可以|会|帮|代|拟|准备|计划).{0,8}申请退款/.test(quote);
      const kind = intention ? 'promise'
        : /申请/.test(quote) ? 'request' : /到账|入账|已退款|退回|退还/.test(quote) ? 'received' : 'unclear';
      const status = /失败|撤销|取消|驳回|关闭|退回失败/.test(quote) ? 'failed'
        : /未(?:实际)?(?:到账|入账)|未到|没(?:到账|入账)|没有.{0,12}(?:到账|入账)|无.{0,8}退款.*(?:到账|入账)|尚未|未收到|没收到|并未|没有退|未退款|未退还|未退回|未成功|否认|不是|不代表|未能/.test(quote) ? 'negative'
        : /可能|不确定|待确认|据说|是否|[?？]/.test(quote) ? 'uncertain'
        : intention || /将|明天|日内/.test(quote) ? 'future'
        : /处理中|审核中|待到账|待入账|等待|待处理|申请中|已提交|待商家处理/.test(quote) ? 'pending'
        : kind === 'received' && /到账|入账/.test(quote) ? 'record' : 'uncertain';
      const amounts = [...quote.matchAll(/(?:¥|￥)?(\d[\d,]*(?:\.\d{1,2})?)\s*(元|CNY|RMB|人民币|USD|美元|HKD|港币|EUR|欧元|JPY|日元)/g)];
      const cents = amounts.length === 1 ? parseCents(amounts[0][1]) : null;
      const rawUnit = amounts[0]?.[2];
      const currency = rawUnit ? ({ 元: 'CNY', 人民币: 'CNY', RMB: 'CNY', 美元: 'USD', 港币: 'HKD', 欧元: 'EUR', 日元: 'JPY' }[rawUnit] ?? rawUnit) : null;
      const amountValues = amounts.flatMap(a => {
        const value = parseCents(a[1]);
        const unit = ({ 元: 'CNY', 人民币: 'CNY', RMB: 'CNY', 美元: 'USD', 港币: 'HKD', 欧元: 'EUR', 日元: 'JPY' }[a[2]] ?? a[2]);
        return value === null ? [] : [{ cents: value, currency: unit }];
      });
      const active = !m.removed && m.assigned && !!state.target;
      const refundId = /退款(?:流水|单号|编号)\s*[:：]?\s*([A-Za-z0-9_-]+)/.exec(quote)?.[1];
      const fingerprint = refundId ? `id:${refundId}` : quote.replace(/\s/g, '');
      const duplicate = active && seen.has(fingerprint);
      if (active) seen.add(fingerprint);
      records.push({ materialId: m.id, materialNumber: m.number, version: m.version, start, end: start + quote.length, quote,
        kind, status, cents, currency, amounts: amountValues, duplicate, scope: m.removed ? 'removed' : active ? 'current' : 'unassigned' });
    }
  }
  return records;
}
