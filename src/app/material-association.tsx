'use client';

import { useState } from 'react';
import { assessMaterialPair } from '@/lib/payment-review';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';
import { BUTTON, PRIMARY } from './quick-intake';

/** An explicit join is distinct from both retaining material and selecting an amount. */
export default function MaterialAssociation({ state, disabled, onAction, onJoined }: {
  state: PaymentReviewState; disabled: boolean; onAction: (action: PaymentAction) => void; onJoined: () => void;
}) {
  const [apart, setApart] = useState<string[]>([]);
  const available = state.materials.filter(m => !m.removed);
  const base = state.target
    ? available.find(m => m.id === state.target?.establishedFrom.materialId && m.assigned) ?? available.find(m => m.assigned)
    : available.find(m => m.id === state.standaloneMaterialId) ?? available[0];
  const pending = available.filter(m => m !== base && !m.assigned);
  if (!base || !pending.length) return null;
  return <section className="pz-association" data-association-focus tabIndex={-1} aria-label="核对材料归属">
    {pending.map(m => {
      const key = `${base.id}:${base.version}:${m.id}:${m.version}`;
      const assessment = assessMaterialPair(state, base.id, m.id);
      const match = assessment.status === 'match';
      return <div key={key}>
        <h2>{match ? '这两份是同一笔订单吗？' : '这份先分开放，别混进原记录'}</h2>
        <p className="pz-hint mt-2">目前只使用材料 {base.number}；新材料先单独保留。</p>
        {apart.includes(key) ? <div className="mt-3">
          <p role="status" className="pz-hint">已先分开放；原来有效的确认仍可单独预览。</p>
          <button type="button" className="pz-text-link" onClick={() => setApart(previous => previous.filter(k => k !== key))}>重新查看同单线索</button>
        </div> : <>
          {match ? <p className="mt-3">都来自{base.identity.platform?.value}，完整订单号相同。</p>
            : <p className="pz-warning">{[...assessment.reasons, ...assessment.gaps].join(' ')}</p>}
          <details className="pz-details mt-2"><summary>查看匹配详情</summary>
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
          <p className="pz-hint mt-2">{state.target ? '合并到这笔订单，其他材料不变。' : `以材料 ${base.number} 为准，把材料 ${m.number} 放进这笔订单。`}合并后，实付还要单独核对。</p>
        </>}
      </div>;
    })}
  </section>;
}
