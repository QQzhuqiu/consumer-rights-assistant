'use client';

import { useEffect, useRef, useState } from 'react';
import { assessMaterialAssignment, formatCents, parseCents } from '@/lib/payment-review';
import {
  AMOUNT_MEANING_LABELS,
  IDENTITY_LABELS,
  type AmountMeaning,
  type CandidateRef,
  type IdentityKey,
  type PaymentAction,
  type PaymentCandidate,
  type PaymentReviewState,
  type TextMaterial,
  type TextMaterialVersion,
  type TextRange,
} from '@/types/payment-review';

const INPUT = 'mt-1 block w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline-2 focus-visible:outline-ocean-primary';
const BUTTON = 'field-action-button rounded-md border border-ocean-border bg-white px-3 py-2 text-sm font-medium text-ocean-deep hover:bg-ocean-soft disabled:cursor-not-allowed disabled:opacity-45';
const PRIMARY = 'field-action-button rounded-md bg-ocean-primary px-3 py-2 text-sm font-medium text-white hover:bg-ocean-primary-hover disabled:cursor-not-allowed disabled:opacity-45';
const identityKeys = Object.keys(IDENTITY_LABELS) as IdentityKey[];

type Editor =
  | { kind: 'replace'; materialId: string; title: string; text: string }
  | { kind: 'identity'; materialId: string; values: Record<IdentityKey, string>; complete: boolean }
  | { kind: 'candidate'; materialId: string; candidateId: string | null; amount: string; meaning: AmountMeaning; currency: string; range?: TextRange };

function sameRef(ref: CandidateRef | null | undefined, materialId: string, version: number) {
  return ref?.materialId === materialId && ref.version === version;
}

function OriginalText({
  materialId,
  number,
  version,
  target,
}: {
  materialId: string;
  number: number;
  version: TextMaterialVersion;
  target: CandidateRef | null;
}) {
  const markRef = useRef<HTMLElement | null>(null);
  const rawRef = useRef<HTMLPreElement | null>(null);
  const active = sameRef(target, materialId, version.version);
  const candidate = active
    ? version.candidates.find((item) => item.id === target?.candidateId)
    : undefined;
  const range = candidate?.range;
  const validRange = range && range.start >= 0 && range.end > range.start && range.end <= version.text.length;
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      const element = markRef.current ?? rawRef.current;
      element?.focus({ preventScroll: true });
      if (markRef.current && rawRef.current) {
        rawRef.current.scrollTop = Math.max(0, markRef.current.offsetTop - 100);
      }
      if (element) {
        window.scrollTo({
          top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - 100),
          behavior: 'instant',
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, target, version.version]);

  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-slate-600">材料 {number} · 版本 {version.version} · {version.transcript
        ? `图片转写${version.transcript.corrected ? '（已修改）' : ''} · 仅保留校对后的文字` : '完整原文'}</p>
      <pre
        ref={rawRef}
        tabIndex={-1}
        data-testid={`material-original-${number}-v${version.version}`}
        className="relative mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-slate-200 bg-ocean-pearl p-3 font-sans text-sm leading-7 text-slate-800 focus-visible:outline-2 focus-visible:outline-ocean-primary"
      >
        {validRange ? <>
          {version.text.slice(0, range.start)}
          <mark
            ref={markRef}
            tabIndex={-1}
            data-testid="located-candidate"
            data-start={range.start}
            data-end={range.end}
            data-material-id={materialId}
            data-version={version.version}
            className="rounded bg-amber-200 px-0.5 text-slate-950 outline-2 outline-amber-600"
          >{version.text.slice(range.start, range.end)}</mark>
          {version.text.slice(range.end)}
        </> : version.text}
      </pre>
      {active && !validRange && (
        <p role="status" className="mt-2 text-xs text-amber-800">
          这项为人工补充或修正，未记录可定位的原文位置。请对照本材料的完整原文核对。
        </p>
      )}
    </div>
  );
}

export default function TextMaterials({
  state,
  onAction,
  onEditingChange,
  editingField,
  locateTarget = null,
  onLocate,
  onAdded,
  onNarrative,
  onDraftChange,
}: {
  state: PaymentReviewState;
  onAction: (action: PaymentAction) => void;
  onEditingChange: (editing: boolean) => void;
  editingField: boolean;
  locateTarget?: CandidateRef | null;
  onLocate?: (ref: CandidateRef) => void;
  onAdded?: () => void;
  onNarrative?: (text: string) => void;
  onDraftChange?: (hasDraft: boolean) => void;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  useEffect(() => { onDraftChange?.(!!title.trim() || !!text.trim()); }, [title, text, onDraftChange]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState('');
  const selectionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [localTarget, setLocalTarget] = useState<CandidateRef | null>(locateTarget);
  useEffect(() => {
    if (locateTarget) setLocalTarget(locateTarget);
  }, [locateTarget]);
  const target = localTarget;
  const editing = editor !== null;
  useEffect(() => { onEditingChange(editing); }, [editing, onEditingChange]);
  const locate = (ref: CandidateRef) => {
    setLocalTarget(ref);
    onLocate?.(ref);
  };
  const rememberSelection = (element: HTMLTextAreaElement, materialId: string) => {
    const { selectionStart: start, selectionEnd: end } = element;
    if (end <= start) return;
    setEditor((previous) =>
      previous?.kind === 'candidate' && previous.candidateId === null && previous.materialId === materialId
        ? { ...previous, range: { start, end } }
        : previous,
    );
  };
  const editIdentity = (material: TextMaterial) => {
    if (editing) return;
    setError('');
    setEditor({
      kind: 'identity', materialId: material.id,
      values: Object.fromEntries(identityKeys.map((key) => [key, material.identity[key]?.value ?? ''])) as Record<IdentityKey, string>,
      complete: material.identity.orderId?.complete === true,
    });
  };
  const saveEditor = () => {
    if (!editor) return;
    const material = state.materials.find((item) => item.id === editor.materialId);
    if (!material || material.removed) {
      setError('这份材料已移除，请先取消本次编辑。');
      return;
    }
    if (editor.kind === 'replace') {
      if (!editor.text.trim()) {
        setError('替换原文不能为空；原有材料与核对结论保持原样。');
        return;
      }
      onAction({ type: 'replace-material', id: material.id, title: editor.title.trim() || material.title, text: editor.text });
    } else if (editor.kind === 'identity') {
      for (const key of identityKeys) {
        const value = editor.values[key].trim();
        if (value !== (material.identity[key]?.value ?? '') ||
          material.identityIssues.some((issue) => issue.key === key) ||
          (key === 'orderId' && editor.complete !== (material.identity.orderId?.complete === true))) {
          onAction({
            type: 'correct-identity', id: material.id, key, value,
            ...(key === 'orderId' ? { complete: editor.complete } : {}),
          });
        }
      }
    } else {
      const cents = parseCents(editor.amount);
      if (cents === null) {
        setError('金额请填写非负数字，最多两位小数；这次编辑尚未保存。');
        return;
      }
      if (editor.candidateId === null) {
        const selectionInput = selectionInputRef.current;
        const selectedRange = selectionInput && selectionInput.selectionEnd > selectionInput.selectionStart
          ? { start: selectionInput.selectionStart, end: selectionInput.selectionEnd }
          : editor.range;
        onAction({
          type: 'add-candidate', id: material.id,
          cents, meaning: editor.meaning, currency: editor.currency.trim() || null,
          ...(selectedRange ? { range: selectedRange } : {}),
          label: '人工补充',
        });
      } else {
        onAction({
          type: 'correct-candidate', id: material.id, candidateId: editor.candidateId,
          cents, meaning: editor.meaning, currency: editor.currency.trim() || null,
        });
      }
    }
    setEditor(null);
    setError('');
  };
  const cancelEditor = () => {
    setEditor(null);
    setError('');
  };
  const candidateButton = (material: TextMaterial, candidate: PaymentCandidate) => (
    <li key={candidate.id} className="rounded-md border border-slate-200 bg-white p-3">
      <button
        type="button"
        data-testid={`candidate-${material.number}-${candidate.id}`}
        data-candidate-id={candidate.id}
        onClick={() => locate({ materialId: material.id, version: material.version, candidateId: candidate.id })}
        className="text-left text-sm font-semibold text-ocean-deep underline decoration-ocean-border underline-offset-4 focus-visible:outline-2 focus-visible:outline-ocean-primary"
      >
        {candidate.label} · {AMOUNT_MEANING_LABELS[candidate.meaning]} · {formatCents(candidate.cents)} {candidate.currency ?? '币种待核对'}
      </button>
      <p className="mt-1 text-xs text-slate-600">
        {candidate.origin === 'rule' ? '本机规则提取的候选，尚需人工核对' : '人工补充或修正，原文保留'}
        {candidate.range ? ' · 点击可定位原文' : ' · 尚无准确原文位置'}
      </p>
      {candidate.sentenceRange && (
        <blockquote className="mt-2 whitespace-pre-wrap border-l-2 border-ocean-border pl-3 text-xs leading-6 text-slate-600">
          {material.text.slice(candidate.sentenceRange.start, candidate.sentenceRange.end)}
        </blockquote>
      )}
      <button
        type="button"
        data-testid={`material-candidate-edit-${material.number}-${candidate.id}`}
        disabled={editing || material.removed}
        onClick={() => {
          if (editing) return;
          setError('');
          setEditor({
            kind: 'candidate', materialId: material.id, candidateId: candidate.id,
            amount: formatCents(candidate.cents), meaning: candidate.meaning, currency: candidate.currency ?? '',
          });
        }}
        className={`${BUTTON} mt-2 text-xs`}
      >人工修正金额或含义</button>
    </li>
  );

  return (
    <section aria-labelledby="text-materials-heading" className="pz-text-materials">
      <h2 id="text-materials-heading" className="sr-only">粘贴订单原文</h2>
      {editingField && <p role="status" className="pz-warning">有字段正在编辑，请先保存或取消修改，再新增或指定订单。</p>}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (editing || editingField) return;
          if (!text.trim()) {
            setError('请先粘贴一份材料的原文。');
            return;
          }
          onAction({ type: 'add-material', id: crypto.randomUUID(), title: title.trim() || '未命名文本材料', text });
          setTitle('');
          setText('');
          setError('');
          onAdded?.();
        }}
      >
        <label className="sr-only" htmlFor="text-material-text">粘贴订单原文</label>
        <textarea id="text-material-text" data-testid="text-material-text" className={`${INPUT} min-h-36`} value={text} maxLength={20000} onChange={(event) => setText(event.target.value)} placeholder="保留平台、完整订单号、支付流水、时间、币种及金额含义，缺少的内容可以之后人工补充。" />
        <button type="submit" data-testid="add-text-material" disabled={editing || editingField || !text.trim()} className={`${PRIMARY} pz-main-action`}>核对这份材料</button>
        <details className="pz-details"><summary>材料标题与粘贴说明（选填）</summary>
          <label className="block text-sm" htmlFor="text-material-title">材料标题（可不填）</label>
          <input id="text-material-title" data-testid="text-material-title" className={INPUT} value={title} maxLength={80} onChange={event => setTitle(event.target.value)} placeholder="例如：订单详情、支付明细" />
          <p className="pz-hint mt-2">每份原文独立保留。新增不会替换已有材料，不自动归属或确认金额。</p>
        </details>
        {onNarrative && /客服|快递|还没|我(?:买|说|的)|没有收到/.test(text) && !/平台[：:]|订单号|店铺[：:]|商家[：:]/.test(text) && <div className="pz-info">
          <p>这是你说的情况吗？可以继续保留为原文，也可以转到自述，追加在已有口述之后。</p>
          <button type="button" className="pz-text-link" onClick={() => onNarrative(text)}>转到说说情况（保留已有口述）</button>
        </div>}
      </form>
      {editing && <p role="status" className="mt-3 text-sm text-amber-800">正在编辑一份材料。请先保存或明确取消，再修改其他材料；普通切换步骤会保留草稿。</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {state.notice && <p role="status" className="mt-3 text-sm text-ocean-deep">{state.notice}</p>}

      <details className="pz-details mt-5" open={editing || !!target || undefined}>
        <summary>材料与来源（{state.materials.length} 份）</summary>
        {state.target && <p className="pz-info">当前订单：{state.target.identity.platform?.value} · {state.target.identity.orderId?.value}</p>}
        <div className="mt-4 space-y-5">
        {state.materials.map((material) => {
          const assessment = assessMaterialAssignment(state, material.id);
          const thisEditor = editor?.materialId === material.id ? editor : null;
          return (
            <article key={material.id} data-testid={`material-${material.number}`} className={`min-w-0 rounded-lg border p-3 sm:p-4 ${material.removed ? 'border-slate-200 bg-slate-50' : 'border-ocean-border bg-white'}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 break-words text-sm font-semibold text-ocean-deep">材料 {material.number} · {material.title} · 版本 {material.version}</h3>
                <span className={`rounded-full px-2 py-1 text-xs ${material.removed ? 'bg-slate-200 text-slate-600' : material.assigned ? 'bg-ocean-soft text-ocean-deep' : 'bg-amber-50 text-amber-900'}`}>
                  {material.removed ? '已移除，仅保留本地记录' : material.assigned ? '已归入当前订单' : '待分配，尚未支持当前事实'}
                </span>
              </div>
              <OriginalText materialId={material.id} number={material.number} version={material} target={target} />
              {!material.removed && (!material.identity.orderId?.complete || !material.identity.platform) && (
                <div className="mt-3 text-sm text-amber-900" data-testid={`material-next-step-${material.number}`}>
                  <p>现在可以先核对这份原文中的商家、商品或日期；同屏有当前订单时须先确认归属。</p>
                  <p>实付暂不能确认：{!material.identity.platform ? '平台信息缺失。' : ''}{!material.identity.orderId?.complete ? '缺少可核对的完整订单号。' : ''}补线索后仍需核对支付流水、时间、币种与矛盾。</p>
                  <p>最值得补一份：含平台和完整单号的订单详情。也可展开下方操作手工补线索；不会保证补一项就解锁。</p>
                </div>
              )}
              <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                {identityKeys.map((key) => {
                  const value = material.identity[key];
                  return <div key={key} className="min-w-0 rounded border border-slate-100 p-2">
                    <dt className="font-medium text-slate-600">{IDENTITY_LABELS[key]}</dt>
                    <dd className="mt-1 break-all text-slate-800">{value?.value || '尚未可靠读取，保留缺口'}</dd>
                    {value && <dd className="mt-1 text-slate-500">{value.origin === 'manual' ? '人工补充或修正' : '本机规则读取'}{key === 'orderId' && value.complete !== true ? ' · 未确认为完整编号' : ''}</dd>}
                  </div>;
                })}
              </dl>
              {material.identityIssues.length > 0 && (
                <div data-testid={`material-identity-issues-${material.number}`} className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs leading-6 text-amber-950">
                  <h4 className="font-semibold">这份材料内部有未解决的编号或身份矛盾</h4>
                  {material.identityIssues.map((issue) => (
                    <div key={issue.key} className="mt-2">
                      <p>{issue.message}</p>
                      <p>{IDENTITY_LABELS[issue.key]}的原文记录：{issue.values.map((entry) => entry.value).join(' / ')}</p>
                    </div>
                  ))}
                  <p className="mt-2">请人工核对并明确保存采用的信息。矛盾解决前不能建立当前订单、归入材料或确认实付；原文继续保留。</p>
                </div>
              )}
              {!material.assigned && !material.removed && state.target && (
                <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-950">
                  <p className="font-semibold">{assessment.status === 'match' ? '可核对归入的依据' : '暂不能自动视为同一订单'}</p>
                  {assessment.reasons.map((reason) => <p key={reason}>{reason}</p>)}
                  {assessment.gaps.map((gap) => <p key={gap}>待核对：{gap}</p>)}
                  {assessment.totalDifferenceCents !== undefined && assessment.totalDifferenceCents !== 0 && <p>整单实付候选相差 {formatCents(Math.abs(assessment.totalDifferenceCents))}，归入后仍需单独核对金额。</p>}
                </div>
              )}
              {!material.removed && <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" data-testid={`material-standalone-${material.number}`} disabled={editing || editingField}
                  className={BUTTON} onClick={() => onAction({ type: 'select-standalone', materialId: material.id })}>只整理这份非金额信息（其他材料保留）</button>
                <button
                  type="button"
                  data-testid={`material-target-${material.number}`}
                  disabled={editingField || editing || (state.target?.establishedFrom.materialId === material.id && state.target.establishedFrom.version === material.version)}
                  className={state.target ? BUTTON : PRIMARY}
                  onClick={() => onAction({ type: 'establish-target', materialId: material.id })}
                >{state.target ? '按此材料重新核对当前订单（重置归属 / 实付）' : '指定为当前订单并归入'}</button>
                {state.target && !material.assigned && <button type="button" data-testid={`material-assign-${material.number}`} disabled={editing || assessment.status !== 'match'} className={PRIMARY} onClick={() => onAction({ type: 'assign-material', materialId: material.id })}>我核对了匹配理由，归入当前订单</button>}
                {material.assigned && <button type="button" data-testid={`material-unassign-${material.number}`} disabled={editing} className={BUTTON} onClick={() => onAction({ type: 'unassign-material', id: material.id })}>撤回这份材料的归属</button>}
              </div>}
              {!material.removed && <details className="mt-3" open={thisEditor !== null || undefined}><summary className="cursor-pointer text-sm font-medium text-ocean-deep">更多材料操作：补线索、改金额、替换或移除</summary><div className="mt-3 flex flex-wrap gap-2">
                <button type="button" data-testid={`material-identity-edit-${material.number}`} disabled={editing} className={BUTTON} onClick={() => editIdentity(material)}>人工补充 / 修正编号信息</button>
                <button type="button" data-testid={`material-add-candidate-${material.number}`} disabled={editing} className={BUTTON} onClick={() => {
                  if (editing) return;
                  setError('');
                  setEditor({
                    kind: 'candidate', materialId: material.id, candidateId: null,
                    amount: '', meaning: 'unknown', currency: material.identity.currency?.value ?? '',
                  });
                }}>人工补充未读取的金额</button>
                <button type="button" data-testid={`material-replace-${material.number}`} disabled={editing} className={BUTTON} onClick={() => {
                  if (editing) return;
                  setError('');
                  setEditor({ kind: 'replace', materialId: material.id, title: material.title, text: material.text });
                }}>替换这份材料</button>
                <button type="button" data-testid={`material-remove-${material.number}`} disabled={editing} className={BUTTON} onClick={() => onAction({ type: 'remove-material', id: material.id })}>移除此材料</button>
              </div></details>}
              {state.target && !material.removed && (
                <p className="mt-2 text-xs leading-6 text-slate-500">
                  重新核对当前订单会采用这份材料的编号信息，撤销其他材料的归属与原实付确认；
                  原文和历史选择继续留在本机，需你重新归入、选择与确认。
                </p>
              )}

              {thisEditor && <form className="mt-4 space-y-3 rounded-md border border-ocean-border bg-ocean-pearl p-3" onSubmit={(event) => { event.preventDefault(); saveEditor(); }}>
                <h4 className="text-sm font-semibold text-ocean-deep">{thisEditor.kind === 'replace' ? '替换当前材料 · 原版本保留，相关确认将撤销' : thisEditor.kind === 'identity' ? '人工核对编号与身份矛盾 · 不改写原文' : thisEditor.candidateId === null ? '人工补充金额候选 · 不改写原文' : '人工修正候选 · 不改写原文'}</h4>
                {thisEditor.kind === 'replace' ? <>
                  <label className="block text-xs font-medium" htmlFor="replace-material-title">替换后的标题</label>
                  <input id="replace-material-title" data-testid="replace-material-title" className={INPUT} value={thisEditor.title} maxLength={80} onChange={(event) => setEditor({ ...thisEditor, title: event.target.value })} />
                  <label className="block text-xs font-medium" htmlFor="replace-material-text">替换后的完整原文</label>
                  <textarea id="replace-material-text" data-testid="replace-material-text" className={`${INPUT} min-h-36`} value={thisEditor.text} maxLength={20000} onChange={(event) => setEditor({ ...thisEditor, text: event.target.value })} />
                </> : thisEditor.kind === 'identity' ? <>
                  {identityKeys.map((key) => <div key={key}>
                    <label className="block text-xs font-medium" htmlFor={`identity-edit-${key}`}>{IDENTITY_LABELS[key]}</label>
                    <input id={`identity-edit-${key}`} data-testid={`identity-edit-${key}`} className={INPUT} value={thisEditor.values[key]} maxLength={200} onChange={(event) => setEditor({ ...thisEditor, values: { ...thisEditor.values, [key]: event.target.value } })} />
                    {material.identityIssues.some((issue) => issue.key === key) && (
                      <p className="mt-1 text-xs leading-6 text-amber-800">此项存在不同原文记录。保存表示你已核对并明确采用上方内容，即使值未改动也会记录为人工核对。</p>
                    )}
                  </div>)}
                  <label className="flex items-start gap-2 text-xs leading-6"><input type="checkbox" className="mt-1 accent-ocean-primary" data-testid="identity-order-complete" checked={thisEditor.complete} onChange={(event) => setEditor({ ...thisEditor, complete: event.target.checked })} />我已核对：填写的是完整订单号，不是尾号或打码片段。</label>
                </> : <>
                  {thisEditor.candidateId === null && <>
                    <label className="block text-xs font-medium" htmlFor="candidate-original-selection">选中这笔金额在原文中的位置（可选）</label>
                    <textarea
                      id="candidate-original-selection"
                      data-testid="candidate-original-selection"
                      ref={selectionInputRef}
                      readOnly
                      value={material.text}
                      className={`${INPUT} min-h-28`}
                      onSelect={(event) => rememberSelection(event.currentTarget, material.id)}
                      onMouseUp={(event) => rememberSelection(event.currentTarget, material.id)}
                      onKeyUp={(event) => rememberSelection(event.currentTarget, material.id)}
                      onBlur={(event) => rememberSelection(event.currentTarget, material.id)}
                    />
                    <p className="text-xs leading-6 text-slate-500">{thisEditor.range
                      ? `已记录准确选区：“${material.text.slice(thisEditor.range.start, thisEditor.range.end)}”。重复数字按本次选区定位。`
                      : '不选原文位置也可手工补充，但会明确保留“尚无准确原文位置”。'}</p>
                  </>}
                  <label className="block text-xs font-medium" htmlFor="candidate-edit-amount">金额（最多两位小数）</label>
                  <input id="candidate-edit-amount" data-testid="candidate-edit-amount" inputMode="decimal" className={INPUT} value={thisEditor.amount} onChange={(event) => {
                    const amount = event.target.value;
                    setEditor((previous) => previous?.kind === 'candidate' ? { ...previous, amount } : previous);
                  }} />
                  <label className="block text-xs font-medium" htmlFor="candidate-edit-meaning">这笔金额的含义</label>
                  <select id="candidate-edit-meaning" data-testid="candidate-edit-meaning" className={INPUT} value={thisEditor.meaning} onChange={(event) => {
                    const meaning = event.target.value as AmountMeaning;
                    setEditor((previous) => previous?.kind === 'candidate' ? { ...previous, meaning } : previous);
                  }}>{(Object.keys(AMOUNT_MEANING_LABELS) as AmountMeaning[]).map((meaning) => <option key={meaning} value={meaning}>{AMOUNT_MEANING_LABELS[meaning]}</option>)}</select>
                  <label className="block text-xs font-medium" htmlFor="candidate-edit-currency">币种（例如 CNY，无法确认则留空）</label>
                  <input id="candidate-edit-currency" data-testid="candidate-edit-currency" className={INPUT} value={thisEditor.currency} onChange={(event) => {
                    const currency = event.target.value;
                    setEditor((previous) => previous?.kind === 'candidate' ? { ...previous, currency } : previous);
                  }} />
                </>}
                <div className="flex flex-wrap gap-2"><button type="submit" data-testid={thisEditor.kind === 'replace' ? 'save-material-replacement' : 'save-material-correction'} className={PRIMARY}>{thisEditor.kind === 'replace' ? '保存替换' : thisEditor.kind === 'identity' ? '保存人工核对，解决已列身份矛盾' : '保存人工修正'}</button><button type="button" data-testid="cancel-material-edit" className={BUTTON} onClick={cancelEditor}>取消本次编辑</button></div>
              </form>}
              <h4 className="mt-4 text-xs font-semibold text-slate-700">原文中的金额候选</h4>
              {material.candidates.length ? <ul className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">{material.candidates.map((candidate) => candidateButton(material, candidate))}</ul> : <p className="mt-2 text-xs text-slate-600">尚未可靠读取金额，未生成任何金额事实。</p>}
              {material.history.length > 0 && <details className="mt-4" open={material.history.some((version) => sameRef(target, material.id, version.version)) || undefined}>
                <summary className="cursor-pointer text-xs font-medium text-ocean-deep">查看保留的 {material.history.length} 个原版本</summary>
                {material.history.map((version) => <div key={version.version} className="mt-3 rounded border border-dashed border-slate-300 p-3"><p className="text-xs text-slate-500">历史版本仅供核对，不支持当前已确认事实。</p><OriginalText materialId={material.id} number={material.number} version={version} target={target} /></div>)}
              </details>}
            </article>
          );
        })}
        </div>
      </details>
    </section>
  );
}
