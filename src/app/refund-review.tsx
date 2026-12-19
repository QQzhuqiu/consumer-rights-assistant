'use client';
import { useState } from 'react';
import type { PaymentReviewState } from '@/types/payment-review';
import { formatCents } from '@/lib/payment-review';
import { buildRefundReview, REFUND_KIND_LABELS, REFUND_STATUS_LABELS } from '@/lib/refund-review';
import { BUTTON } from './quick-intake';

export default function RefundReview({ state }: { state: PaymentReviewState }) {
  const records = buildRefundReview(state);
  const [skip, setSkip] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!records.length) return null;
  const current = records.filter(r => r.scope === 'current');
  return <section data-testid="refund-review" className="mt-5 rounded-lg border border-ocean-border p-4" aria-label="退款进展核对">
    <h2 className="font-semibold text-ocean-deep">退款进展核对 · 与实付分开</h2>
    <p className="mt-2 text-sm">承诺、申请、到账文字记录分别保留。不自动累计、不推断欠退或责任，也不代表已到账。此区不进入正式事实单或 AI 事实输入。</p>
    <p className="mt-2 text-sm">退款申请不等于已经到账。</p>
    <p className="mt-2 text-sm text-slate-600">规则未提取全部对话金额或时间承诺。请用每条旁的「回查这份原文」自行对照，未提取不代表没有说过，也不自动作为事实。</p>
    {!state.target && <p className="mt-2 text-sm text-amber-900">尚无当前订单，这些是待归属材料的文字记录；先核对平台和完整单号。</p>}
    {state.target && !current.length && <p className="mt-2 text-sm text-amber-900">当前订单尚无已归入的退款材料。待归属的退款不能混入本单。</p>}
    <div className="mt-3 space-y-3">{records.map((r, i) => {
      const key = `${r.materialId}:${r.version}:${r.start}`;
      return <article key={key} data-testid={`refund-record-${i}`} className="rounded border border-slate-200 p-3 text-sm">
        <h3 className="font-semibold">{r.status === 'negative' ? '否定记录 / 未到账'
          : r.status === 'failed' ? '退款失败 / 撤销记录'
          : r.status === 'pending' && r.kind === 'received' ? '待到账 / 待入账，尚在处理'
          : r.status === 'future' && r.kind === 'received' ? '预计办理，尚非到账'
          : r.kind === 'promise' ? '客服承诺 / 拟办理，尚非已提交'
          : r.kind === 'received' && r.status === 'uncertain' ? '退款操作文字，尚不能说明账户到账'
          : REFUND_KIND_LABELS[r.kind]} · {r.cents === null ? '金额信息不足 / 同句多金额' : `${formatCents(r.cents)} ${r.currency ?? '币种待核对'}`}</h3>
        <p>{r.scope === 'current' ? '已归入当前订单，仅供核对' : r.scope === 'removed' ? '已移除，不支持当前订单' : '待归属，不支持当前订单'} · 材料 {r.materialNumber} · 版本 {r.version}</p>
        <p className="mt-1 text-amber-900">{REFUND_STATUS_LABELS[r.status]}{r.duplicate ? ' · 可能重复，不累计' : ''}</p>
        {r.amounts.length > 1 && <p className="mt-1">同一原句含：{r.amounts.map(a => `${formatCents(a.cents)} ${a.currency ?? '币种待核对'}`).join(' / ')}。分别仅为原文数字，未判断各自用途，不累计。</p>}
        <blockquote className="mt-2 whitespace-pre-wrap break-words">{r.quote}</blockquote>
        <button type="button" className={`${BUTTON} mt-2`} onClick={() => setOpen(open === key ? null : key)}>回查这份原文</button>
        {open === key && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans">{state.materials.find(m => m.id === r.materialId)?.text}</pre>}
      </article>;
    })}</div>
    <p className="mt-3 text-sm">各阶段金额是不同口径，存在差异也不能直接相减或求和。否定、失败、重复和信息不足的记录保留核对，不确认为到账。</p>
    {!skip && <div data-testid="refund-next-step" className="mt-3 text-sm">
      <p>下一步只需补一份：{state.target ? '当前订单的退款详情页，核对状态、退款流水与账户入账记录。' : '包含平台和完整单号的订单详情；补齐后仍要核对其他身份线索。'}</p>
      <button type="button" className={`${BUTTON} mt-2`} onClick={() => setSkip(true)}>先不补，保留核对记录</button>
    </div>}
  </section>;
}
