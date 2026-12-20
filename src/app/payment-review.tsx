"use client";

import { useEffect, useId, useState } from 'react';
import { comparePaymentReview, formatCents } from '@/lib/payment-review';
import {
  AMOUNT_MEANING_LABELS,
  type CandidateRef,
  type ComparedCandidate,
  type PaymentAction,
  type PaymentReviewState,
} from '@/types/payment-review';
import './payment-review.css';

const BUTTON = 'field-action-button payment-button';

function sameCandidate(first: CandidateRef | null, second: CandidateRef) {
  return first?.materialId === second.materialId && first.version === second.version && first.candidateId === second.candidateId;
}

function CandidateSource({ candidate, onLocate }: { candidate: ComparedCandidate; onLocate: (ref: CandidateRef) => void }) {
  const quote = candidate.sentenceRange
    ? candidate.text.slice(candidate.sentenceRange.start, candidate.sentenceRange.end)
    : '';
  return <div className="payment-source">
    <button
      type="button"
      data-testid={`payment-source-${candidate.materialNumber}-${candidate.id}`}
      onClick={() => onLocate(candidate.ref)}
      className="field-action-button payment-source-link"
      aria-label={`材料 ${candidate.materialNumber} · ${candidate.materialTitle} · 版本 ${candidate.ref.version} · 查看原文位置`}
    >材料 {candidate.materialNumber} · 查看原文</button>
    {quote ? <blockquote className="payment-source-quote" title={quote}>{quote}</blockquote>
      : <p className="payment-fine">人工补充，未标原句；请回查完整原文。</p>}
    <p className="payment-origin">版本 {candidate.ref.version} · {candidate.origin === 'manual' ? '人工补充或修正' : '规则提取'}</p>
  </div>;
}

export default function PaymentReview({
  state,
  onAction,
  onLocate,
  onEditingChange,
  showChoices = true,
  onDefer,
  onConfirmed,
}: {
  state: PaymentReviewState;
  onAction: (action: PaymentAction) => void;
  onLocate: (ref: CandidateRef) => void;
  onEditingChange: (editing: boolean) => void;
  showChoices?: boolean;
  onDefer?: () => void;
  onConfirmed?: () => void;
}) {
  const idPrefix = useId();
  const reasonId = `${idPrefix}-payment-reason`;
  const comparison = comparePaymentReview(state);
  const comparisonBlocked = comparison.blockingGaps.length > 0;
  // One complete material can remain in totals while another assigned material
  // leaves the whole comparison blocked. Such totals are read-only references.
  const choicesEnabled = showChoices && !comparisonBlocked;
  const decision = state.decision;
  const confirmed = decision?.status === 'confirmed';
  const normalJoinNotice = state.notice === '你已确认材料归属；金额仍需单独核对确认。';
  const [choice, setChoice] = useState<CandidateRef | null>(confirmed ? decision.candidateRef : null);
  const [reason, setReason] = useState(confirmed ? decision.reason : '');
  const selected = comparison.totals.find((candidate) => sameCandidate(choice, candidate.ref));
  const differenceUnit = comparison.totals[0]?.currency === 'CNY'
    ? '元' : comparison.totals[0]?.currency ?? '（币种待核对）';
  // 首次选择不阻止单独保存其他已确认项；旧实付被改动时共用出单/AI阻塞。
  const editing = !comparisonBlocked && confirmed && (!sameCandidate(choice, decision.candidateRef) || reason.trim() !== decision.reason);
  useEffect(() => {
    onEditingChange(editing);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);
  // 依据失效、重新归入或重新指定时，不沿用组件内的旧选择和理由。
  const decisionKey = JSON.stringify([state.decisionRevision, decision]);
  useEffect(() => {
    setChoice(!comparisonBlocked && decision?.status === 'confirmed' ? decision.candidateRef : null);
    setReason(!comparisonBlocked && decision?.status === 'confirmed' ? decision.reason : '');
    // decisionKey covers the stored decision, not local edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisionKey, comparisonBlocked]);

  const canConfirm = choicesEnabled && !!selected && (!comparison.conflict || !!reason.trim());
  function cancelChoice() {
    setChoice(confirmed ? decision.candidateRef : null);
    setReason(confirmed ? decision.reason : '');
  }
  function defer() {
    setChoice(null);
    setReason('');
    onAction({ type: 'defer-conflict' });
    onDefer?.();
  }

  return (
    <section
      role="region"
      aria-label={showChoices ? '实付核对' : '实付核对结论与保留记录'}
      tabIndex={-1}
      data-payment-focus
      className="payment-review"
    >
      <header className="payment-header">
        <h2>{comparison.conflict && comparison.differenceCents !== null
          ? `${comparison.totals.length > 2 ? '这些记录' : '两份记录'}的实付相差 ${formatCents(comparison.differenceCents)} ${differenceUnit}`
          : showChoices ? '实付核对' : '实付核对记录'}</h2>
        <p className="payment-description">{comparison.conflict
          ? '对照原句决定，也可以先不选。'
          : '只核对已归入当前订单的材料，选择后仍需本人确认。'}</p>
      </header>

      {decision?.status === 'invalidated' && <p data-testid="payment-pending" className="payment-warning">
        旧金额依据已失效：{(decision.invalidatedReason ?? '材料或核对依据发生变化').replace(/[。]+$/, '')}。请重新核对，不会自动采信其他金额。
      </p>}
      {comparison.blockingGaps.length > 0 && <div className="payment-warning">
        <h3>比较前还需核对</h3>
        <ul>{comparison.blockingGaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
        <p className="mt-2">以下金额仅供回查原文，暂不能选择或确认。补齐缺口并重新核对后，再选择实付；也可以先预览其他已确认信息。</p>
      </div>}

      {comparison.totals.length === 0 ? <p className="payment-empty">
        还没有可比较的整单实付。可以先确认其他信息并保存；需要核对实付时，再补平台、完整单号、支付流水、时间及币种。
      </p> : <form className="payment-form" onSubmit={(event) => {
        event.preventDefault();
        if (!canConfirm || !selected) return;
        onAction({ type: 'select-amount', candidateRef: selected.ref, reason: reason.trim() });
        onAction({ type: 'confirm-amount' });
        onConfirmed?.();
      }}>
        <fieldset className="payment-candidates">
          <legend className="sr-only">已归入材料中的整单实付候选</legend>
          <ul className="payment-totals">
            {comparison.totals.map((candidate) => <li
              key={`${candidate.ref.materialId}:${candidate.ref.version}:${candidate.id}`}
              className={`payment-total ${sameCandidate(choice, candidate.ref) ? 'payment-total-selected' : ''}`}
            >
              {choicesEnabled ? <label className="payment-choice" htmlFor={`${idPrefix}-payment-choice-${candidate.materialNumber}-${candidate.id}`}>
                <span className="payment-choice-label">
                  <input
                    type="radio" name={`${idPrefix}-payment-amount-choice`}
                    id={`${idPrefix}-payment-choice-${candidate.materialNumber}-${candidate.id}`}
                    data-testid={`payment-choice-${candidate.materialNumber}-${candidate.id}`}
                    checked={sameCandidate(choice, candidate.ref)}
                    onChange={() => {
                      // 理由属于一次明确选择，改到另一项（包括改回）都须重填。
                      if (!sameCandidate(choice, candidate.ref)) setReason('');
                      setChoice(candidate.ref);
                    }}
                  />
                  {AMOUNT_MEANING_LABELS[candidate.meaning]}
                </span>
                <span className="payment-total-price">
                  {formatCents(candidate.cents)} <small>{candidate.currency ?? '币种待核对'}</small>
                </span>
              </label> : <div><p className="payment-choice-label">{AMOUNT_MEANING_LABELS[candidate.meaning]} · 仅供回查</p>
                <p className="payment-total-price">{formatCents(candidate.cents)} <small>{candidate.currency ?? '币种待核对'}</small></p></div>}
              <CandidateSource candidate={candidate} onLocate={onLocate} />
              {confirmed && !sameCandidate(decision.candidateRef, candidate.ref) && <p className="payment-origin">另一条保留记录，不是当前采信金额。</p>}
            </li>)}
          </ul>
        </fieldset>

        {choicesEnabled && <>
          {comparison.conflict && <button
            type="button"
            data-testid="payment-defer"
            className={`${BUTTON} payment-defer`}
            onClick={defer}
          >{onDefer ? '先不选金额，预览已确认内容' : '先不选金额，保留待核对'}</button>}
          {selected && <div className="payment-reason">
            <label htmlFor={reasonId}>{comparison.conflict ? '你为什么选这条？' : '核对理由（可不填）'}</label>
            <p className="payment-fine">{comparison.conflict ? '冲突时请写明依据，理由只留在本机。' : '单一候选也需要你明确确认。'}</p>
            <textarea id={reasonId} data-testid="payment-reason" value={reason} maxLength={600}
              onChange={(event) => setReason(event.target.value)}
              placeholder="对照了哪份记录，为什么采用这个金额？" />
            <div className="payment-actions">
              <button type="submit" data-testid="payment-confirm" disabled={!canConfirm} className={`${BUTTON} payment-primary`}>我已核对，确认所选实付</button>
              <button type="button" data-testid={editing ? 'payment-restore' : 'payment-cancel'} className={BUTTON} onClick={cancelChoice}>
                {editing ? '恢复已确认的实付与理由' : confirmed ? '取消修改' : '取消这次选择'}
              </button>
            </div>
          </div>}
          {editing && <p role="status" className="payment-warning">实付选择或理由已修改。请重新确认或恢复原选择，再预览事实单或 AI 整理。</p>}
          {!editing && confirmed ? <div data-testid="payment-current-decision" className="payment-confirmed">
            已确认整单实付：{formatCents(decision.cents)} {decision.currency}
            <details><summary>查看已确认的依据与理由</summary>
              <p className="payment-fine">{decision.reason || '单一可比实付，未另填理由'}</p>
              <button type="button" className="payment-source-link" onClick={() => onLocate(decision.candidateRef)}>查看已选金额的原文依据</button>
            </details>
          </div> : !editing && !normalJoinNotice && <p data-testid="payment-pending" className="payment-fine payment-pending">
            {state.deferred ? '已先不处理，两个金额仍待核对。' : '点选只是草稿，明确确认后才写入事实。'}
          </p>}
        </>}
      </form>}

      {comparison.gaps.some(gap => !comparison.blockingGaps.includes(gap)) && <details className="payment-details">
        <summary>其他材料的补充提示</summary>
        <p className="payment-fine">这些提示不阻塞当前可比较的实付确认。</p>
        <ul>{comparison.gaps.filter(gap => !comparison.blockingGaps.includes(gap)).map(gap => <li key={gap}>{gap}</li>)}</ul>
      </details>}
      {comparison.channels.length > 0 && <details className="payment-details">
        <summary>支付渠道分项（不作为另一笔整单实付）</summary>
        <ul className="payment-supporting-list">{comparison.channels.map((candidate) => <li key={`${candidate.ref.materialId}:${candidate.id}`}>
          <p>{candidate.label}：{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'}</p>
          <CandidateSource candidate={candidate} onLocate={onLocate} />
        </li>)}</ul>
        {comparison.channelTotalCents !== null && <p className="payment-fine">
          同支付渠道分项合计 {formatCents(comparison.channelTotalCents)}。
          {comparison.channelMatchesTotal === true ? '与整单实付候选一致。' : comparison.channelMatchesTotal === false ? '与整单实付候选有差异，请继续对照。' : '尚不足以和整单实付作同口径比较。'}
        </p>}
        {comparison.channelGroups.length > 1 && <ul className="payment-supporting-list">
          {comparison.channelGroups.map((group) => <li key={group.materialId}>
            材料 {group.materialNumber} 分项合计 {formatCents(group.totalCents)}：
            {group.matchesTotal === true ? '与整单实付候选一致。' : group.matchesTotal === false ? '与整单实付候选有差异，需继续核对。' : '尚无可对照的整单实付。'}
          </li>)}
          <li>不同材料的渠道分项分别核对，不跨材料累加。</li>
        </ul>}
      </details>}
      {comparison.otherAmounts.some(c => !c.meaning.startsWith('refund-')) && <details className="payment-details">
        <summary>其他金额（不参与整单实付选择）</summary>
        <ul className="payment-supporting-list">{comparison.otherAmounts.filter(c => !c.meaning.startsWith('refund-')).map((candidate) => <li key={`${candidate.ref.materialId}:${candidate.id}`}>
          <p>{AMOUNT_MEANING_LABELS[candidate.meaning]}：{formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'}</p>
          <CandidateSource candidate={candidate} onLocate={onLocate} />
        </li>)}</ul>
      </details>}
      {decision?.status === 'invalidated' && <details className="payment-details">
        <summary>查看历史选择</summary>
        <p className="payment-fine">历史金额 {formatCents(decision.cents)} {decision.currency}；理由：{decision.reason || '未另填'}。这些不属于当前已确认事实。</p>
      </details>}
      {state.notice && <p role="status" className="payment-fine payment-notice">
        {normalJoinNotice ? '已归入同一订单，实付需另行确认。' : state.notice}
      </p>}
    </section>
  );
}
