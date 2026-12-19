'use client';

import { useEffect, useState } from 'react';
import type { ExtractedField, ExtractionFieldKey, LocalMaterial } from '@/types/extraction';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';
import { buyerGuidance } from '@/lib/buyer-guidance';
import { canUseTextMaterial, makeTextField, textFieldSuggestions } from '@/lib/text-field-review';
import { formatFieldBasis } from '@/lib/field-provenance';

export const INPUT = 'mt-2 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
export const BUTTON = 'field-action-button rounded-md border border-ocean-border bg-white px-4 py-2 text-sm font-semibold text-ocean-deep disabled:opacity-45';
export const PRIMARY = 'field-action-button rounded-md bg-ocean-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-45';
const keys: { key: ExtractionFieldKey; label: string }[] = [
  { key: 'merchantName', label: '商家名称' }, { key: 'itemName', label: '商品/服务名称' }, { key: 'transactionDate', label: '交易日期' },
];

export function NarrativeIntake({ value, onChange, onContinue }: { value: string; onChange: (value: string) => void; onContinue: () => void }) {
  const [shown, setShown] = useState(false);
  const advice = shown ? buyerGuidance(value) : null;
  return <section className="rounded-lg border border-ocean-border bg-white p-4" aria-label="说说你的情况">
    <h2 className="font-semibold text-ocean-deep">说说情况（可选）</h2>
    <label htmlFor="buyer-narrative" className="mt-2 block text-sm">你的陈述（尚未对照材料）</label>
    <textarea id="buyer-narrative" data-testid="buyer-narrative" className={INPUT} value={value} maxLength={500}
      placeholder="例如：客服说耳机退299，我还没收到。" onChange={e => { onChange(e.target.value); setShown(false); }} />
    <button type="button" className={`${PRIMARY} mt-2`} data-testid="narrative-feedback" disabled={!value.trim()} onClick={() => setShown(true)}>看看下一步</button>
    {advice && <div data-testid="buyer-advice" role="status" className="mt-3 text-sm leading-7">
      <p>你的陈述（尚未对照材料）：{value}</p>
      <p className="font-semibold">{advice.suggestion}</p><p>{advice.reason}</p>
      <p>这里的数字属于口述未核，没有确认付款或到账。陈述不会自动进入正式文件或在线服务。</p>
      <button type="button" className={BUTTON} data-testid="narrative-continue" onClick={() => { setShown(false); onContinue(); }}>跳过建议，继续添加手边材料</button>
    </div>}
  </section>;
}

export function TextFieldReview({ state, fields, onFields, onEditingChange, onAction, disabled = false }: {
  state: PaymentReviewState; fields: ExtractedField[]; onFields: (fields: ExtractedField[]) => void; disabled?: boolean;
  onEditingChange: (editing: boolean) => void;
  onAction: (action: PaymentAction) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const revision = state.materials.map(m => `${m.id}:${m.version}:${m.removed}`).join('|');
  useEffect(() => { setDrafts({}); }, [revision]);
  useEffect(() => { onEditingChange(Object.keys(drafts).length > 0); return () => onEditingChange(false); }, [drafts, onEditingChange]);
  return <section aria-label="对照文字确认信息" className="mt-4 rounded-lg border border-ocean-border p-4">
    <h2 className="font-semibold text-ocean-deep">对照文字，确认一项就能保存</h2>
    {state.materials.filter(m => !m.removed).map(material => {
      const eligible = canUseTextMaterial(state, material);
      const suggestions = textFieldSuggestions(material.text);
      return <div key={`${material.id}:${material.version}`} className="mt-3 border-t border-ocean-border pt-3">
        <p className="text-sm font-semibold">文本材料 {material.number} · 版本 {material.version}</p>
        {!eligible && (state.target
          ? <p className="text-sm text-amber-900">这份材料尚未支持当前订单。请先核对编号并归入，或明确切换订单；不会混入已建立的订单。</p>
          : <div className="text-sm text-amber-900">
            <p>多份材料尚未建立当前订单。可以明确选择一份单独整理非金额信息，其他材料保留但不混入。</p>
            <button type="button" data-testid={`text-standalone-${material.number}`} className={`${BUTTON} mt-2`}
              disabled={disabled} onClick={() => onAction({ type: 'select-standalone', materialId: material.id })}>只整理这份非金额信息</button>
          </div>)}
        <details className="mt-2 text-sm"><summary className="cursor-pointer text-ocean-deep">查看这份完整原文（自行对照未提取的说法）</summary>
          <p className="mt-2 text-slate-600">规则未提取全部对话金额或时间承诺。未展示为候选不表示原文没有，请对照完整原文；这里不会自动确认其真实性。</p>
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans">{material.text}</pre>
        </details>
        {!suggestions.length && <p className="text-sm">尚无明确的商家、商品或日期原句。可在原文中使用真实字段标签，如“商家：…”；也可以对照截图手填或单独确认本人回忆。</p>}
        {suggestions.map((s, index) => {
          const id = `${material.id}:${material.version}:${index}`;
          const prior = fields.find(f => f.key === s.key && f.basis?.kind === 'text-field' &&
            f.basis.materialId === material.id && f.basis.materialVersion === material.version && f.basis.range.start === s.start);
          const value = drafts[id] ?? prior?.value ?? s.value;
          const confirmed = fields.some(f => f.key === s.key && f.confirmed && f.value === value && f.basis?.kind === 'text-field' &&
            f.basis.materialId === material.id && f.basis.materialVersion === material.version && f.basis.range.start === s.start);
          const valid = !!value.trim() && s.value.includes(value.trim());
          return <div key={id} className="mt-3 text-sm">
            <label htmlFor={`text-fact-${material.number}-${index}`}>{keys.find(k => k.key === s.key)?.label}</label>
            <blockquote className="my-2 whitespace-pre-wrap text-slate-600" data-testid={`text-fact-quote-${material.number}-${index}`}>原句：{s.quote}</blockquote>
            <input id={`text-fact-${material.number}-${index}`} data-testid={`text-fact-value-${material.number}-${s.key}`} className={INPUT}
              value={value} onChange={e => setDrafts({ ...drafts, [id]: e.target.value })} />
            {!valid && <p role="status" className="text-amber-900">填写值必须确实出现在此项原句的对应内容中，不能把无关内容挂到材料上。</p>}
            <button type="button" data-testid={`text-fact-confirm-${material.number}-${s.key}`} className={`${BUTTON} mt-2`}
              disabled={disabled || !eligible || !valid || (confirmed && !(id in drafts))} onClick={() => {
                onFields(makeTextField(fields, material, s, value, value === s.value ? 'rule' : 'manual'));
                setDrafts(previous => { const next = { ...previous }; delete next[id]; return next; });
              }}>
              {confirmed ? '已确认此项原句' : '我已对照原句，确认此项'}
            </button>
            {id in drafts && <button type="button" className={`${BUTTON} mt-2`} data-testid={`text-fact-cancel-${material.number}-${s.key}`} onClick={() => setDrafts(previous => {
              const next = { ...previous }; delete next[id]; return next;
            })}>取消修改，恢复原内容</button>}
            <p className="mt-1 text-xs text-slate-600">{confirmed && !(id in drafts) ? (value === s.value ? '由文本提取后本人确认' : '对照文本手填，已确认') : '文字候选 / 手填草稿，尚待本人确认'} · 文本材料 {material.number} · 版本 {material.version}</p>
          </div>;
        })}
      </div>;
    })}
    {!state.materials.some(m => !m.removed) && <p className="mt-2 text-sm">先添加一段订单原文。缺少单号也可以先确认其中有明确出处的非金额信息。</p>}
  </section>;
}

export function FileFieldReview({ material, fields, version, onFields, onEditingChange }: {
  material: LocalMaterial | null; fields: ExtractedField[]; version: number;
  onFields: (fields: ExtractedField[]) => void; onEditingChange: (editing: boolean) => void;
}) {
  const [key, setKey] = useState<ExtractionFieldKey>('merchantName');
  const [value, setValue] = useState('');
  useEffect(() => { onEditingChange(!!value.trim()); return () => onEditingChange(false); }, [value, onEditingChange]);
  useEffect(() => { setValue(''); }, [material?.id]);
  if (!material) return null;
  const kind = material.kind === 'pdf' ? 'PDF' : '截图';
  return <section className="mt-3 rounded-lg border border-ocean-border p-4" aria-label="就地对照手填">
    <h2 className="font-semibold text-ocean-deep">对照{kind}，先确认一项</h2>
    <p className="mt-2 text-sm">本页没有读取图中文字。请你对照上方预览手填，确认后可直接保存，其余待补。</p>
    <label className="mt-2 block text-sm" htmlFor="file-fact-key">要确认的信息</label>
    <select id="file-fact-key" className={INPUT} value={key} onChange={e => setKey(e.target.value as ExtractionFieldKey)}>
      {keys.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
    </select>
    <label className="mt-2 block text-sm" htmlFor="file-fact-value">对照{kind}手填内容</label>
    <input id="file-fact-value" data-testid="file-fact-value" className={INPUT} value={value} maxLength={200} onChange={e => setValue(e.target.value)} />
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={PRIMARY} data-testid="file-fact-confirm" disabled={!value.trim()} onClick={() => {
        onFields(fields.map(f => f.key === key ? { ...f, value: value.trim(), source: 'user', confirmed: true, basis: {
          kind: 'material', materialId: material.id, materialName: material.name, fileKind: material.kind, status: 'current',
        } } : f)); setValue('');
      }}>我已对照{kind}，确认此项</button>
      <button type="button" className={BUTTON} onClick={() => setValue('')}>取消手填</button>
    </div>
    <p className="mt-2 text-xs">本地凭证 · 版本 {version} · 对照{kind}手填</p>
    {fields.filter(f => f.confirmed && f.basis?.kind === 'material').map(f => <p key={f.key} className="mt-2 text-sm">{f.label}：{f.value} · {formatFieldBasis(f)}</p>)}
  </section>;
}
