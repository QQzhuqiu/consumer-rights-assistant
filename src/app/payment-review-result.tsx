'use client';

import { comparePaymentReview, formatCents } from '@/lib/payment-review';
import type { CandidateRef, PaymentReviewState } from '@/types/payment-review';
import './payment-review.css';

type Props = {
  state: PaymentReviewState;
  onReview: () => void;
  onLocate: (ref: CandidateRef) => void;
};

/** 只读本地记录。原文、编号和选择理由不进入 AI 输入。 */
export default function PaymentReviewResult({ state, onReview, onLocate }: Props) {
  if (state.target === null) return null;
  const comparison = comparePaymentReview(state);
  const confirmed = state.decision?.status === 'confirmed';
  return (
    <section data-testid="payment-result" className="payment-result-summary">
      <h2>实付核对记录 · 仅本地</h2>
      <p data-testid="payment-result-status" className="mt-2 text-sm text-slate-800">
        {confirmed ? '当前金额由你选择并确认。' :
          state.deferred ? '暂不处理：以下金额均待核对，不作为事实。' :
            comparison.conflict ? '同次支付出现不同的整单实付，尚未明确确认。' :
              '当前实付尚待你选择并确认。'}
      </p>
      {comparison.differenceCents !== null ? (
        <p className="mt-2 text-sm text-amber-900">
          同口径差额：{formatCents(comparison.differenceCents)}；不以商品总额、优惠或渠道分项充当另一笔整单实付。
        </p>
      ) : null}
      <ul className="payment-result-list">
        {comparison.totals.map((candidate) => (
          <li key={`${candidate.ref.materialId}:${candidate.ref.version}:${candidate.id}`}>
            <p>
              {formatCents(candidate.cents)} {candidate.currency} · 材料 {candidate.materialNumber} · 版本 {candidate.ref.version}
              {state.decision?.candidateRef.materialId === candidate.ref.materialId &&
                state.decision.candidateRef.candidateId === candidate.id &&
                state.decision.candidateRef.version === candidate.ref.version &&
                confirmed ? ' · 本次已选择' : ' · 保留核对记录'}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-600">
              {candidate.sentenceRange
                ? candidate.text.slice(candidate.sentenceRange.start, candidate.sentenceRange.end)
                : '人工补充，未指定原文位置'}
            </p>
            <button type="button" onClick={() => onLocate(candidate.ref)} className="field-action-button mt-2 rounded border border-ocean-border px-3 py-2 text-xs text-ocean-deep hover:bg-ocean-soft">
              查看这条原文
            </button>
          </li>
        ))}
      </ul>
      {state.decision?.reason ? (
        <p data-testid="payment-selection-reason" className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-700">
          {confirmed ? '本次选择理由' : '先前选择理由（当前未确认）'}：{state.decision.reason}
        </p>
      ) : null}
      {state.decision?.invalidatedReason ? (
        <p className="mt-2 text-sm text-amber-900">{state.decision.invalidatedReason}</p>
      ) : null}
      {comparison.gaps.length > 0 ? (
        <ul className="mt-3 space-y-1 text-xs text-amber-900">
          {comparison.gaps.map((gap) => <li key={gap}>{gap}</li>)}
        </ul>
      ) : null}
      <button type="button" onClick={onReview} className="field-action-button mt-4 rounded-md bg-ocean-primary px-4 py-2 text-sm font-semibold text-white hover:bg-ocean-primary-hover">
        返回实付核对
      </button>
      <p className="mt-3 text-xs text-slate-500">订单归属与实付分别确认。退款进展另行对照，不据此推断到账。</p>
    </section>
  );
}
