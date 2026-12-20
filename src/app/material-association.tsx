'use client';

import { useState } from 'react';
import { buildMaterialAssociationCards } from '@/lib/material-association';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';
import { BUTTON, PRIMARY } from './quick-intake';

/** An explicit join is distinct from both retaining material and selecting an amount. */
export default function MaterialAssociation({ state, disabled, onAction, onJoined }: {
  state: PaymentReviewState; disabled: boolean; onAction: (action: PaymentAction) => void; onJoined: () => void;
}) {
  const [apart, setApart] = useState<string[]>([]);
  const cards = buildMaterialAssociationCards(state);
  if (!cards.length) return null;
  return <section className="pz-association" data-association-focus tabIndex={-1} aria-label="核对材料归属">
    {cards.map(({ base, material: m, assessment, title, scope, actionHint, duplicateOf }) => {
      const key = `${base.id}:${base.version}:${m.id}:${m.version}`;
      const match = assessment.status === 'match';
      return <div key={key}>
        <h2>{title}</h2>
        <p className="pz-hint mt-2">{scope}</p>
        {duplicateOf && <div className="pz-info">
          <p>材料 {duplicateOf.number} 和材料 {m.number} 原文完全相同。</p>
          <button type="button" className="pz-text-link" disabled={disabled}
            onClick={() => onAction({ type: 'remove-material', id: m.id })}>
            保留材料 {duplicateOf.number}，移除重复材料 {m.number}
          </button>
        </div>}
        {apart.includes(key) ? <div className="mt-3">
          <p role="status" className="pz-hint">已先分开放；材料 {m.number} 尚未归入，不改变其他有效确认。</p>
          <button type="button" className="pz-text-link" onClick={() => setApart(previous => previous.filter(k => k !== key))}>重新查看同单线索</button>
        </div> : <>
          {match ? <p className="mt-3">都来自{base.identity.platform?.value}，完整订单号相同。</p>
            : <p className="pz-warning">{[...assessment.reasons, ...assessment.gaps].join(' ')}</p>}
          <details className="pz-details mt-2"><summary>查看匹配详情</summary>
            <p className="pz-hint">左侧为参照材料 {base.number}，右侧为待核对材料 {m.number}。</p>
            <dl className="pz-identity"><div><dt>平台</dt><dd>{base.identity.platform?.value ?? '待补'} / {m.identity.platform?.value ?? '待补'}</dd></div>
              <div><dt>完整单号</dt><dd>{base.identity.orderId?.value ?? '待补'} / {m.identity.orderId?.value ?? '待补'}</dd></div></dl>
            {assessment.reasons.map(r => <p className="pz-hint" key={r}>{r}</p>)}
            {assessment.gaps.map(r => <p className="pz-warning" key={r}>{r}</p>)}
            <p className="pz-hint">支付流水：{base.identity.paymentId?.value ?? '待补'} / {m.identity.paymentId?.value ?? '待补'}</p>
            <p className="pz-hint">支付时间：{base.identity.paidAt?.value ?? '待补'} / {m.identity.paidAt?.value ?? '待补'}</p>
            <p className="pz-hint">币种：{base.identity.currency?.value ?? '待补'} / {m.identity.currency?.value ?? '待补'}</p>
          </details>
          <div className="pz-review-actions">
            {match && <button type="button" className={PRIMARY} disabled={disabled}
              onClick={() => { onAction({ type: 'join-materials', baseMaterialId: base.id, materialId: m.id }); onJoined(); }}>
              是同一笔，一起核对
            </button>}
            <button type="button" className={match ? 'pz-text-link' : BUTTON} onClick={() => setApart(previous => [...previous, key])}>先分开放</button>
          </div>
          <p className="pz-hint mt-2">{actionHint}</p>
        </>}
      </div>;
    })}
  </section>;
}
