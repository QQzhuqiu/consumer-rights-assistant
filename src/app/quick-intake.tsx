'use client';

import { useEffect, useRef, useState } from 'react';
import type { ExtractedField, ExtractionFieldKey, LocalMaterial } from '@/types/extraction';
import type { PaymentAction, PaymentReviewState } from '@/types/payment-review';
import { BUYER_SCENARIOS, detectBuyerScenarios, scenarioGuidance, type BuyerScenario, type GuidanceAction, type GuidancePaymentContext } from '@/lib/buyer-guidance';
import './scenario-guidance.css';
import { canUseTextMaterial, makeTextField, textFieldSuggestions } from '@/lib/text-field-review';
import { formatFieldBasis } from '@/lib/field-provenance';

export const INPUT = 'mt-2 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
export const BUTTON = 'field-action-button rounded-md border border-ocean-border bg-white px-4 py-2 text-sm font-semibold text-ocean-deep disabled:opacity-45';
export const PRIMARY = 'field-action-button rounded-md bg-ocean-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-45';
const keys: { key: ExtractionFieldKey; label: string }[] = [
  { key: 'merchantName', label: '商家名称' }, { key: 'itemName', label: '商品/服务名称' }, { key: 'transactionDate', label: '交易日期' },
];

export function NarrativeIntake({ value, onChange, onContinue, onAction, onScenarioChange, paymentContext, request }: {
  value: string; onChange: (value: string) => void; onContinue: () => void;
  onAction?: (action: GuidanceAction) => void; onScenarioChange?: (scenario: BuyerScenario) => void;
  paymentContext?: GuidancePaymentContext;
  request?: { revision: number; scenario?: BuyerScenario };
}) {
  const [shown, setShown] = useState(false);
  const [ended, setEnded] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [selected, setSelected] = useState<BuyerScenario>('general');
  // A shortcut may request guidance without inventing a narrative. External edits invalidate the snapshot.
  const displayAdvice = shown && submitted === value;
  const detected = detectBuyerScenarios(value);
  const adviceRef = useRef<HTMLDivElement>(null);
  const advice = displayAdvice ? scenarioGuidance(selected, paymentContext) : null;
  const choose = (scenario: BuyerScenario) => {
    setSelected(scenario); setSubmitted(value); setShown(true); setEnded(false); onScenarioChange?.(scenario);
  };
  const consumedRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!request || consumedRequest.current === request.revision) return;
    consumedRequest.current = request.revision;
    setSelected(request.scenario ?? detectBuyerScenarios(value)[0]);
    setSubmitted(value); setShown(true); setEnded(false);
    onScenarioChange?.(request.scenario ?? detectBuyerScenarios(value)[0]);
  }, [request, value, onScenarioChange]);
  const act = (action: GuidanceAction) => { if (onAction) onAction(action); else onContinue(); };
  useEffect(() => {
    if (!displayAdvice) return;
    const frame = requestAnimationFrame(() => {
      const element = adviceRef.current;
      element?.focus({ preventScroll: true });
      const navigation = element?.closest('.pz-workspace')?.querySelector('.pz-service-nav');
      if (element) window.scrollTo({ top: Math.max(0, element.getBoundingClientRect().top + scrollY - (navigation?.getBoundingClientRect().height ?? 0) - 20), behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [displayAdvice]);
  return <section aria-label="说说你的情况">
    <div hidden={displayAdvice}>
      <label htmlFor="buyer-narrative" className="sr-only">你遇到了什么问题？</label>
      <textarea id="buyer-narrative" data-testid="buyer-narrative" className="pz-narrative" value={value} maxLength={500}
        placeholder="比如：客服说能退款，钱还没到。" onChange={e => { onChange(e.target.value); setShown(false); setEnded(false); }} />
      <button type="button" className={`${PRIMARY} pz-main-action`} data-testid="narrative-feedback" disabled={!value.trim()}
        onClick={() => choose(detected[0])}>帮我看看</button>
      <div className="pz-scenario-shortcuts" aria-label="快捷求助方向">
        <p className="pz-hint">或先选一个方向，原话不会被改写：</p>
        <div>{BUYER_SCENARIOS.filter(item => ['refund', 'quality', 'payment'].includes(item.key)).map(item =>
          <button type="button" key={item.key} className="pz-scenario-chip" onClick={() => choose(item.key)}>{item.label}</button>)}</div>
      </div>
      <div className="pz-entry-alternatives" aria-label="直接添加材料">
        <button type="button" className="pz-text-link" onClick={() => act('text')}>直接粘贴订单</button>
        <button type="button" className="pz-text-link" onClick={() => act('file')}>选截图 / PDF</button>
      </div>
    </div>
    {advice && <div data-testid="buyer-advice" role="status" ref={adviceRef} tabIndex={-1} className="pz-advice pz-scenario-advice">
      <button type="button" className="pz-text-link" onClick={() => { setShown(false); setEnded(false); requestAnimationFrame(() => document.getElementById('buyer-narrative')?.focus()); }}>
        {value.trim() ? '← 修改刚才的话' : '← 返回输入'}</button>
      <p className="pz-self-label">本机引导 · 尚未核验事实</p>
      <h2>{advice.suggestion}</h2><p className="mt-3">{advice.reason}</p>
      <button type="button" className="pz-text-link pz-ask-now" onClick={() => act('result')}>先拿一段客服询问 →</button>
      <p className="pz-hint mt-3">{advice.preparation}</p>
      {advice.contextNote && <p className="pz-info" data-testid="guidance-material-context">{advice.contextNote}</p>}
      {value.trim() && <details className="pz-details mt-3"><summary>查看你的原话</summary><p className="pz-quote">{value}</p></details>}
      <div className="pz-scenario-picker">
        <label htmlFor="buyer-scenario">这次先处理</label>
        <select id="buyer-scenario" value={selected} onChange={e => {
          const scenario = e.target.value as BuyerScenario;
          setSelected(scenario); setEnded(false); onScenarioChange?.(scenario);
        }}>
          {BUYER_SCENARIOS.map(item => <option value={item.key} key={item.key}>{item.label}</option>)}
        </select>
      </div>
      <p className="pz-hint">{detected.length > 1 && value.trim() ? '原话可能涉及多个问题，可以改选先处理哪件。' : '方向不合适可以改选或返回。'} 自述和方向选择都不会自动变成已确认事实。</p>
      {ended ? <div className="pz-info mt-4"><p>可以先到这里。原话暂存在本页，刷新会清空。</p>
        <button type="button" className="pz-text-link" onClick={() => setEnded(false)}>继续处理</button></div>
        : <>
          <div className="pz-review-actions mt-4">
            <button type="button" className={PRIMARY} data-testid="narrative-continue" onClick={() => act(advice.primary.action)}>{advice.primary.label}</button>
            <button type="button" className="pz-text-link" onClick={() => setEnded(true)}>先到这里</button>
          </div>
          <div className="pz-scenario-alternatives" aria-label="其他继续方式">
            {advice.primary.action !== 'text' && <button type="button" className="pz-text-link" onClick={() => act('text')}>粘贴材料原文</button>}
            {advice.primary.action !== 'file' && <button type="button" className="pz-text-link" onClick={() => act('file')}>选截图 / PDF 对照</button>}
            <button type="button" className="pz-text-link" onClick={() => act('memory')}>暂无材料，记本人回忆</button>
          </div>
        </>}
    </div>}
  </section>;
}

export function TextFieldReview({ state, fields, onFields, onEditingChange, onAction, disabled = false, focusField, onReturnResult }: {
  state: PaymentReviewState; fields: ExtractedField[]; onFields: (fields: ExtractedField[]) => void; disabled?: boolean;
  onEditingChange: (editing: boolean) => void; onAction: (action: PaymentAction) => void;
  focusField?: { key: ExtractionFieldKey; materialId: string; revision: number };
  onReturnResult?: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const revision = state.materials.map(m => `${m.id}:${m.version}:${m.removed}`).join('|');
  useEffect(() => { setDrafts({}); }, [revision]);
  useEffect(() => { onEditingChange(Object.keys(drafts).length > 0); return () => onEditingChange(false); }, [drafts, onEditingChange]);
  const live = state.materials.filter(m => !m.removed);
  return <section aria-label="对照文字确认信息" data-text-review-focus tabIndex={-1} className="pz-text-review">
    {live.map(material => {
      const eligible = canUseTextMaterial(state, material);
      const suggestions = textFieldSuggestions(material.text);
      const renderSuggestion = (suggestion: ReturnType<typeof textFieldSuggestions>[number], index: number) => {
        const id = `${material.id}:${material.version}:${index}`;
        const inputId = `text-fact-${material.id}-${index}`;
        const prior = fields.find(f => f.key === suggestion.key && f.basis?.kind === 'text-field' && f.basis.materialId === material.id &&
          f.basis.materialVersion === material.version && f.basis.range.start === suggestion.start);
        const value = drafts[id] ?? prior?.value ?? suggestion.value;
        const editing = id in drafts;
        const confirmed = !!prior?.confirmed && !editing;
        const valid = !!value.trim() && suggestion.value.includes(value.trim());
        const short = suggestion.key === 'merchantName' ? '店名' : suggestion.key === 'itemName' ? '商品或服务' : '日期';
        const cancel = () => setDrafts(previous => { const next = { ...previous }; delete next[id]; return next; });
        const targeted = focusField?.key === suggestion.key && focusField.materialId === material.id;
        return <div key={id} className="pz-text-fact" tabIndex={-1} data-text-fact-target={targeted ? 'true' : undefined}>
          <p className="pz-hint">{keys.find(k => k.key === suggestion.key)?.label} · 材料 {material.number}</p>
          {editing ? <><label htmlFor={inputId} className="sr-only">{keys.find(k => k.key === suggestion.key)?.label}</label>
            <input id={inputId} className={INPUT} data-testid={`text-fact-value-${material.number}-${suggestion.key}`} value={value}
              onChange={event => setDrafts(previous => ({ ...previous, [id]: event.target.value }))}
              onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></>
            : <p className="pz-fact-value">{value}</p>}
          <blockquote className="pz-quote" data-testid={`text-fact-quote-${material.number}-${index}`}>原句：{suggestion.quote}</blockquote>
          {!valid && <p role="status" className="pz-warning">填写值须确实出现在这项原句中；不能把无关内容挂到材料上。</p>}
          {confirmed ? <p className="pz-confirmed" role="status">{short}已确认 · 仅依据材料 {material.number} · 版本 {material.version}</p>
            : <button type="button" className={PRIMARY} data-testid={`text-fact-confirm-${material.number}-${suggestion.key}`}
              disabled={disabled || !eligible || !valid} onClick={() => { onFields(makeTextField(fields, material, suggestion, value, value === suggestion.value ? 'rule' : 'manual')); cancel(); }}>
              {editing ? `我已对照，确认${short}` : `确认${short}`}</button>}
          <button type="button" className="pz-text-link ml-4" onClick={editing ? cancel : () => setDrafts(previous => ({ ...previous, [id]: value }))}>
            {editing ? '取消修改，恢复原内容' : '修改'}</button>
          {!confirmed && <p className="pz-hint mt-2">尚待本人确认，未写入事实单。</p>}
          {targeted && confirmed && onReturnResult && <button type="button" className="pz-text-link" onClick={onReturnResult}>此项已确认，返回结果</button>}
        </div>;
      };
      return <div key={`${material.id}:${material.version}`} className="pz-source-review">
        {material.transcript && <p className="pz-hint">材料 {material.number} · 图片转写{material.transcript.corrected ? '（已修改）' : ''} · 仅加入文字，事实需另行确认。</p>}
        {!eligible && <div className="pz-warning">
          <p>{state.target ? '这份尚未归入当前订单，不能混用确认。' : '这份尚未支持当前记录。可明确选一份单独整理，不会混用其他材料。'}</p>
          {!state.target && <button type="button" className={BUTTON} disabled={disabled} onClick={() => onAction({ type: 'select-standalone', materialId: material.id })}>只整理这份非金额信息</button>}
        </div>}
        {suggestions.length ? <>
          {renderSuggestion(suggestions[0], 0)}
          {suggestions.length > 1 && <details className="pz-details" open={focusField?.materialId === material.id && suggestions[0].key !== focusField.key ? true : undefined}><summary>其他可核对的信息</summary>{suggestions.slice(1).map((suggestion, index) => renderSuggestion(suggestion, index + 1))}</details>}
        </> : <p className="pz-hint">材料 {material.number} 暂无明确的店名、商品或日期原句。可补一份订单详情，或在更多核对中对照手填 / 单独确认回忆。</p>}
        <details className="pz-details"><summary>查看材料 {material.number} {material.transcript ? '校对文字' : '完整原文'}</summary>
          <p className="pz-hint">未提取全部对话金额或时间承诺，请自行对照；未展示不代表没有说过。</p><pre className="pz-original">{material.text}</pre>
        </details>
      </div>;
    })}
    {!live.length && <p className="pz-hint mt-4">先添加一份手边材料，或在下方单独填写本人回忆。没有单号也可以先整理非金额信息。</p>}
  </section>;
}

export function FileFieldReview({ material, fields, version, onFields, onEditingChange, focusField }: {
  material: LocalMaterial | null; fields: ExtractedField[]; version: number;
  onFields: (fields: ExtractedField[]) => void; onEditingChange: (editing: boolean) => void;
  focusField?: { key: ExtractionFieldKey; revision: number };
}) {
  const [key, setKey] = useState<ExtractionFieldKey>('merchantName');
  const [drafts, setDrafts] = useState<Partial<Record<ExtractionFieldKey, string>>>({});
  const value = drafts[key] ?? '';
  const setValue = (value: string) => setDrafts(previous => ({ ...previous, [key]: value }));
  const hasDraft = Object.values(drafts).some(value => !!value?.trim());
  useEffect(() => { onEditingChange(hasDraft); return () => onEditingChange(false); }, [hasDraft, onEditingChange]);
  useEffect(() => { setDrafts({}); }, [material?.id]);
  useEffect(() => {
    if (focusField && keys.some(item => item.key === focusField.key)) setKey(focusField.key);
  }, [focusField]);
  if (!material) return null;
  const kind = material.kind === 'pdf' ? 'PDF' : '截图';
  return <section className="mt-3 rounded-lg border border-ocean-border p-4" aria-label="就地对照手填">
    <h2 className="font-semibold text-ocean-deep">对照{kind}，先确认一项</h2>
    <p className="mt-2 text-sm">{material.kind === 'pdf' ? 'PDF 不进行文字识别，请对照预览手填。' : '不想识别整张图？也可以只手填一项。'}确认后可直接保存，其余待补。</p>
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
    {keys.filter(item => item.key !== key && !!drafts[item.key]?.trim()).map(item => <p key={item.key} className="pz-hint mt-2">
      {item.label}还有未确认手填草稿，已保留。<button type="button" className="pz-text-link" onClick={() => setKey(item.key)}>继续填写{item.label}</button>
    </p>)}
    <p className="mt-2 text-xs">本地凭证 · 版本 {version} · 对照{kind}手填</p>
    {fields.filter(f => f.confirmed && f.basis?.kind === 'material').map(f => <p key={f.key} className="mt-2 text-sm">{f.label}：{f.value} · {formatFieldBasis(f)}</p>)}
  </section>;
}
