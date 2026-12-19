'use client';

import { useEffect, useState } from 'react';
import { comparePaymentReview, formatCents } from '@/lib/payment-review';
import {
  AMOUNT_MEANING_LABELS,
  type CandidateRef,
  type ComparedCandidate,
  type PaymentAction,
  type PaymentReviewState,
} from '@/types/payment-review';

const BUTTON = 'field-action-button rounded-md border border-ocean-border bg-white px-3 py-2 text-sm font-medium text-ocean-deep hover:bg-ocean-soft disabled:cursor-not-allowed disabled:opacity-45';

function sameCandidate(first: CandidateRef | null, second: CandidateRef) {
  return first?.materialId === second.materialId && first.version === second.version && first.candidateId === second.candidateId;
}

function CandidateSource({ candidate, onLocate }: { candidate: ComparedCandidate; onLocate: (ref: CandidateRef) => void }) {
  const quote = candidate.sentenceRange
    ? candidate.text.slice(candidate.sentenceRange.start, candidate.sentenceRange.end)
    : '';
  return <>
    <button
      type="button"
      data-testid={`payment-source-${candidate.materialNumber}-${candidate.id}`}
      onClick={() => onLocate(candidate.ref)}
      className="mt-1 text-left text-xs font-medium text-ocean-deep underline decoration-ocean-border underline-offset-4"
    >材料 {candidate.materialNumber} · {candidate.materialTitle} · 版本 {candidate.ref.version} · 查看原文位置</button>
    {quote ? <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-ocean-border pl-3 text-xs leading-6 text-slate-700">{quote}</blockquote> : <p className="mt-2 text-xs text-slate-600">人工补充的候选，未记录准确原句；请打开完整原文核对。</p>}
    <p className="mt-1 text-xs text-slate-500">{candidate.origin === 'manual' ? '人工补充或修正' : '本机规则提取'} · 尚需用户核对</p>
  </>;
}

export default function PaymentReview({
  state,
  onAction,
  onLocate,
  onEditingChange,
  showChoices = true,
}: {
  state: PaymentReviewState;
  onAction: (action: PaymentAction) => void;
  onLocate: (ref: CandidateRef) => void;
  onEditingChange: (editing: boolean) => void;
  showChoices?: boolean;
}) {
  const comparison = comparePaymentReview(state);
  const decision = state.decision;
  const confirmed = decision?.status === 'confirmed';
  const [choice, setChoice] = useState<CandidateRef | null>(confirmed ? decision.candidateRef : null);
  const [reason, setReason] = useState(confirmed ? decision.reason : '');
  const selected = comparison.totals.find((candidate) => sameCandidate(choice, candidate.ref));
  // 初次选择前没有旧实付可误导出，其他已确认项仍能单独保存。
  const editing = confirmed && (!sameCandidate(choice, decision.candidateRef) || reason.trim() !== decision.reason);
  useEffect(() => { onEditingChange(editing); }, [editing, onEditingChange]);
  const headingId = showChoices ? 'payment-review-heading' : 'payment-result-heading';
  return (
    <section aria-labelledby={headingId} className="mt-8 rounded-lg border border-ocean-border bg-white p-4 sm:p-5">
      <h2 id={headingId} className="text-base font-semibold text-ocean-deep">{showChoices ? '实付核对 · 归属之后再确认金额' : '实付核对结论与保留记录'}</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">只比较已明确归入当前订单的材料。先核对同一订单、同一次支付、币种和金额含义，候选不会自动成为事实。</p>
      {confirmed ? <div data-testid="payment-current-decision" className="mt-4 rounded-md border border-ocean-border bg-ocean-soft p-3">
        <p className="text-sm font-semibold text-ocean-deep">你已确认的当前整单实付：{formatCents(decision.cents)} {decision.currency}</p>
        <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-slate-700">你的核对理由（仅本地保留）：{decision.reason || '无争议的单一实付，未另填理由'}</p>
        <button type="button" className={`${BUTTON} mt-2 text-xs`} onClick={() => onLocate(decision.candidateRef)}>查看已选金额的原文依据</button>
        <p className="mt-2 text-xs text-slate-600">这是用户作出的采信结论；其他金额及原文继续保留，不同时作为当前事实。</p>
      </div> : <div data-testid="payment-pending" className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {state.deferred ? '已暂不处理：以下实付记录保留待核对，尚无已确认金额。' : decision?.status === 'invalidated' ? `旧金额依据已失效：${(decision.invalidatedReason ?? '材料或核对依据发生变化').replace(/[。]+$/, '')}。请重新核对，不能自动采信其他金额。` : '当前实付尚待你明确确认，候选金额不进入已确认事实或 AI 事实输入。'}
      </div>}

      {comparison.conflict && <div data-testid="payment-conflict" className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3">
        <h3 className="text-sm font-semibold text-amber-950">同一次整单实付出现不同金额</h3>
        {comparison.differenceCents !== null && <p className="mt-1 text-sm text-amber-900">候选差额：{formatCents(comparison.differenceCents)}。请对照以下原句，先搁置或明确选择；系统不会代你判定哪个正确。</p>}
      </div>}
      {comparison.blockingGaps.length > 0 && <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3">
        <h3 className="text-sm font-medium text-slate-800">比较前还需核对</h3>
        <ul className="mt-2 list-inside list-disc space-y-1 text-xs leading-6 text-slate-600">{comparison.blockingGaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
      </div>}
      {comparison.gaps.some(gap => !comparison.blockingGaps.includes(gap)) && <div className="mt-3 text-sm text-slate-600">
        <h3 className="font-medium">其他材料的补充提示（不阻塞当前可比实付确认）</h3>
        <ul className="mt-2 list-inside list-disc text-xs leading-6">{comparison.gaps.filter(gap => !comparison.blockingGaps.includes(gap)).map(gap => <li key={gap}>{gap}</li>)}</ul>
      </div>}

      {comparison.totals.length === 0 && <p className="mt-3 text-sm text-slate-600">还没有可比的整单实付；现在可以先确认非金额信息并保存。需要时补包含支付流水、时间、币种的订单详情，再核对归属和实付。</p>}
      <form className="mt-4" hidden={comparison.totals.length === 0} onSubmit={(event) => {
        event.preventDefault();
        if (!showChoices || !selected || (comparison.conflict && !reason.trim()) || comparison.blockingGaps.length > 0) return;
        onAction({ type: 'select-amount', candidateRef: selected.ref, reason: reason.trim() });
        onAction({ type: 'confirm-amount' });
      }}>
        <fieldset>
          <legend className="text-sm font-medium text-slate-800">已归入材料中的整单实付候选</legend>
          {comparison.totals.length ? <ul className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {comparison.totals.map((candidate) => <li key={`${candidate.ref.materialId}:${candidate.ref.version}:${candidate.id}`} className="min-w-0 rounded-md border border-slate-200 p-3">
              {showChoices ? <label className="flex cursor-pointer items-start gap-2 text-sm font-semibold text-ocean-deep" htmlFor={`payment-choice-${candidate.materialNumber}-${candidate.id}`}>
                <input
                  type="radio" name="payment-amount-choice"
                  id={`payment-choice-${candidate.materialNumber}-${candidate.id}`} data-testid={`payment-choice-${candidate.materialNumber}-${candidate.id}`}
                  checked={sameCandidate(choice, candidate.ref)}
                  onChange={() => setChoice(candidate.ref)}
                  className="mt-1 accent-ocean-primary"
                />
                <span>{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'} · {AMOUNT_MEANING_LABELS[candidate.meaning]}</span>
              </label> : <p className="text-sm font-semibold text-ocean-deep">{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'} · {AMOUNT_MEANING_LABELS[candidate.meaning]}</p>}
              <CandidateSource candidate={candidate} onLocate={onLocate} />
              {confirmed && !sameCandidate(decision.candidateRef, candidate.ref) && <p className="mt-2 text-xs text-amber-800">保留的另一条记录，未作为当前采信金额。</p>}
            </li>)}
          </ul> : <p className="mt-2 text-sm text-slate-500">尚无可核对的整单实付候选。请回到材料步骤补充原文、核对含义并确认归属。</p>}
        </fieldset>
        {showChoices && <>
          <label className="mt-4 block text-xs font-medium text-slate-700" htmlFor="payment-reason">{comparison.conflict ? '我选择这个金额的核对理由（冲突时必填，仅留在本机）' : '核对理由（可不填，单一可比实付仍需本人确认）'}</label>
          <textarea id="payment-reason" data-testid="payment-reason" value={reason} maxLength={600} onChange={(event) => setReason(event.target.value)} className="mt-1 min-h-24 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline-2 focus-visible:outline-ocean-primary" placeholder="写明你对照了哪些记录，以及为什么采信这一金额。" />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" data-testid="payment-confirm" disabled={!selected || (comparison.conflict && !reason.trim()) || comparison.blockingGaps.length > 0} className="field-action-button rounded-md bg-ocean-primary px-3 py-2 text-sm font-medium text-white hover:bg-ocean-primary-hover disabled:cursor-not-allowed disabled:opacity-45">我已核对，确认所选实付与依据</button>
            {editing && <button type="button" data-testid="payment-restore" className={BUTTON} onClick={() => {
              setChoice(decision.candidateRef);
              setReason(decision.reason);
            }}>恢复已确认的实付与理由</button>}
            {comparison.conflict && <button type="button" data-testid="payment-defer" className={BUTTON} onClick={() => onAction({ type: 'defer-conflict' })}>暂不处理，保留待核对</button>}
          </div>
          {editing && <p role="status" className="mt-2 text-sm text-amber-900">实付选择或理由已修改。请重新确认或恢复原选择，再保存事实单。</p>}
          <p className="mt-2 text-xs leading-relaxed text-slate-500">点选候选只是选择草稿。只有明确确认后才进入事实；依据变化后需要重新核对。批量确认不能处理这里的冲突。</p>
        </>}
      </form>

      {comparison.channels.length > 0 && <div className="mt-5 rounded-md border border-ocean-border bg-ocean-pearl p-3">
        <h3 className="text-sm font-medium text-ocean-deep">支付渠道分项 · 不作为第二个整单实付</h3>
        <ul className="mt-2 space-y-3">{comparison.channels.map((candidate) => <li key={`${candidate.ref.materialId}:${candidate.id}`}>
          <p className="text-sm text-slate-800">{candidate.label}：{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'}</p>
          <CandidateSource candidate={candidate} onLocate={onLocate} />
        </li>)}</ul>
        {comparison.channelTotalCents !== null && <p className="mt-3 text-xs leading-6 text-ocean-deep">已核对同支付渠道分项合计 {formatCents(comparison.channelTotalCents)}。{comparison.channelMatchesTotal === true ? '与整单实付候选一致，拆分支付不构成实付冲突。' : comparison.channelMatchesTotal === false ? '与整单实付候选存在差异，请保留原文继续核对。' : '尚无足够信息与整单实付作同口径比较。'}</p>}
        {comparison.channelGroups.length > 1 && <ul className="mt-3 space-y-1 text-xs leading-6 text-ocean-deep">
          {comparison.channelGroups.map((group) => <li key={group.materialId}>
            材料 {group.materialNumber} 的支付分项合计 {formatCents(group.totalCents)}，
            {group.matchesTotal === true ? '与整单实付候选一致。' : group.matchesTotal === false ? '与整单实付候选存在差异，需继续核对。' : '尚无可对照的同口径整单实付。'}
          </li>)}
          <li>不同材料的渠道分项分别核对，不跨材料叠加。</li>
        </ul>}
      </div>}
      {comparison.otherAmounts.some(c => !c.meaning.startsWith('refund-')) && <div className="mt-5">
        <h3 className="text-sm font-medium text-slate-800">其他金额含义 · 不参与整单实付二选一</h3>
        <ul className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2">{comparison.otherAmounts.filter(c => !c.meaning.startsWith('refund-')).map((candidate) => <li key={`${candidate.ref.materialId}:${candidate.id}`} className="rounded-md border border-slate-200 p-3">
          <p className="text-sm text-slate-800">{AMOUNT_MEANING_LABELS[candidate.meaning]}：{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'}</p>
          <CandidateSource candidate={candidate} onLocate={onLocate} />
          {candidate.meaning === 'refund-request' && <p className="mt-2 text-xs text-amber-800">退款申请不等于已经到账。</p>}
        </li>)}</ul>
      </div>}
      {decision?.status === 'invalidated' && <p className="mt-4 text-xs leading-6 text-slate-500">历史选择：{formatCents(decision.cents)} {decision.currency}；原核对理由保留：{decision.reason}。以上不属于当前已确认事实。</p>}
      {state.notice && <p role="status" className="mt-4 text-sm text-ocean-deep">{state.notice}</p>}
    </section>
  );
}
