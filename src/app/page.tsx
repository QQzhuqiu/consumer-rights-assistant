"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { changeTransactionMaterial, confirmOrderField, confirmReviewedFields, createDemoTransaction, createTransaction,
  hasOrderIdConflict, transactionFields, updateTransactionFields, updateTransactionPayment,
  type TransactionState } from '@/lib/transaction-state';
import { comparePaymentReview, projectionRevisionKey } from '@/lib/payment-review';
import { buildFactSheet, buildFactSheetPreview } from '@/lib/fact-sheet';
import { resultOverview, type ResultTask } from '@/lib/result-overview';
import { REVIEW_HOLDS, reviewHold } from '@/lib/review-hold';
import { buildRefundReview } from '@/lib/refund-review';
import { hasBuyerProgress } from '@/lib/workspace-progress';
import { canUseTextMaterial, textFieldSuggestions } from '@/lib/text-field-review';
import type { BuyerScenario, GuidanceAction } from '@/lib/buyer-guidance';
import type { CommunicationIntent } from '@/types/communication';
import type { CandidateRef, PaymentAction } from '@/types/payment-review';
import type { ExtractedField, ExtractionFieldKey } from '@/types/extraction';
import { FIELD_LABELS } from '@/types/extraction';
import type { UserCaseContext } from '@/types/user-case';
import EvidencePreview from './evidence-preview';
import ExtractionReview from './extraction-review';
import FactSheetExport from './fact-sheet-export';
import TextMaterials from './text-materials';
import PaymentReview from './payment-review';
import PaymentReviewResult from './payment-review-result';
import UserCaseContextSection from './user-case-context';
import TransactionReplaceDialog from './transaction-replace-dialog';
import { NarrativeIntake, FileFieldReview, TextFieldReview, BUTTON, PRIMARY } from './quick-intake';
import MaterialAssociation from './material-association';
import RefundReview from './refund-review';
import AISummarySection from './ai-summary-result';
import CommunicationAssistant from './communication-assistant';
import FactTimeline from './fact-timeline';
import MaterialChecklist from './material-checklist';
import HomeDesigns from './home-designs';
import { ServiceIcon } from './service-icon';
import AppearanceControls from './appearance-controls';
import { resolveTheme, type Design, type ThemePreference } from '@/lib/appearance';
import './buyer-workspace.css';
import './appearance.css';

type Service = 'story' | 'materials' | 'fields' | 'result';
type InputKind = 'text' | 'file';
const SERVICES = [
  { key: 'story', label: '说明情况' }, { key: 'materials', label: '整理材料' },
  { key: 'fields', label: '核对事实' }, { key: 'result', label: '获取结果' },
] as const;
const SCENARIO_INTENTS: Record<BuyerScenario, CommunicationIntent> = {
  refund: 'refund-progress', delivery: 'delivery-status', quality: 'product-issue', payment: 'payment-check', general: 'general',
};

/** Own and demo remain separate mounted trees; files, drafts and requests never cross. */
export default function HomePage() {
  const [demo, setDemo] = useState(false);
  const [demoOpened, setDemoOpened] = useState(false);
  const [ownId, setOwnId] = useState(1);
  const [home, setHome] = useState(true);
  const [homeVisit, setHomeVisit] = useState(0);
  const [design, setDesign] = useState<Design>('C');
  const [theme, setTheme] = useState<ThemePreference>('auto');
  const [collapsed, setCollapsed] = useState(false);
  const ownWasHome = useRef(true);
  const appearance = resolveTheme(design, theme);
  useLayoutEffect(() => { document.documentElement.dataset.pzTheme = appearance; }, [appearance]);
  const goHome = () => { setDemo(false); setHome(true); setHomeVisit(v => v + 1); window.scrollTo(0, 0); };
  const changeDesign = (next: Design) => { setDesign(next); goHome(); };
  const openDemo = () => { ownWasHome.current = home; setDemoOpened(true); setDemo(true); setHome(false); window.scrollTo(0, 0); };
  const returnOwn = () => { setDemo(false); setHome(ownWasHome.current); if (ownWasHome.current) setHomeVisit(v => v + 1); window.scrollTo(0, 0); };
  return <div id="pz-app" className="app-shell min-h-screen" data-appearance={appearance} data-home-design={design} data-home-visible={home && !demo ? 'true' : 'false'}>
    <AppearanceControls design={design} onDesignChange={changeDesign} theme={theme} onThemeChange={setTheme}
      collapsed={collapsed} onCollapsedChange={setCollapsed} onHome={goHome} onDemo={openDemo} demo={demo} homeVisible={home && !demo} />
    <BuyerWorkspace key={`own-${ownId}`} active={!demo} home={home} design={design} homeVisit={homeVisit}
      onEnter={() => setHome(false)} onDemo={openDemo} initial={() => createTransaction('own', ownId)}
      onReset={() => { setOwnId(id => id + 1); setHome(true); setHomeVisit(v => v + 1); }} />
    {demoOpened && <BuyerWorkspace active={demo} home={false} design={design} homeVisit={0} onEnter={() => setHome(false)}
      onDemo={openDemo} initial={() => createDemoTransaction(-1)} onReset={returnOwn} onReturnOwn={returnOwn} />}
  </div>;
}

function BuyerWorkspace({ active, home, design, homeVisit, onEnter, onDemo, initial, onReset, onReturnOwn }: {
  active: boolean; home: boolean; design: Design; homeVisit: number; onEnter: () => void; onDemo: () => void;
  initial: () => TransactionState; onReset: () => void; onReturnOwn?: () => void;
}) {
  const [transaction, setTransaction] = useState(initial);
  const { mode, material, userContext, paymentReview } = transaction;
  const fields = transactionFields(transaction);
  const demo = mode === 'demo';
  const [service, setService] = useState<Service>(demo ? 'fields' : 'story');
  const [inputKind, setInputKind] = useState<InputKind>('text');
  const [scenario, setScenario] = useState<BuyerScenario>('general');
  const [resetOpen, setResetOpen] = useState(false);
  const [editingField, setEditingField] = useState(false);
  const [editingPayment, setEditingPayment] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState(false);
  const [checkingFile, setCheckingFile] = useState(false);
  const [editingQuick, setEditingQuick] = useState(false);
  const [editingTextFact, setEditingTextFact] = useState(false);
  const [textDraft, setTextDraft] = useState(false);
  const [manualDraft, setManualDraft] = useState(false);
  const [intakeRequest, setIntakeRequest] = useState<{revision: number; scenario?: BuyerScenario}>();
  const [locateTarget, setLocateTarget] = useState<CandidateRef | null>(null);
  const [fullReviewOpen, setFullReviewOpen] = useState(false);
  const [manualRequest, setManualRequest] = useState<{key: ExtractionFieldKey; revision: number; memory?: boolean}>();
  const [textRequest, setTextRequest] = useState<{key: ExtractionFieldKey; materialId: string; revision: number}>();
  const [fileRequest, setFileRequest] = useState<{key: ExtractionFieldKey; revision: number}>();
  const [fieldRecovery, setFieldRecovery] = useState<ExtractionFieldKey | null>(null);
  const [transferNotice, setTransferNotice] = useState('');
  const [focus, setFocus] = useState({ key: demo ? 'payment' : 'none', revision: 0 });
  const workspaceRef = useRef<HTMLDivElement>(null);
  const consumedFocus = useRef(-1);
  const localWork = useRef(false);
  const hasProgress = hasBuyerProgress(transaction, [textDraft, manualDraft, editingQuick, editingMaterial, editingTextFact, editingPayment]);
  const pendingReview = reviewHold({ checking: checkingFile, material: editingMaterial,
    field: editingField || editingQuick || editingTextFact, payment: editingPayment });
  const sheet = buildFactSheetPreview(transaction);
  const recoveryField = fieldRecovery && !sheet.facts.some(row => row.key === fieldRecovery) ? fieldRecovery : null;
  const overview = resultOverview(transaction, pendingReview);
  const hasConfirmed = sheet.facts.length + sheet.memories.length > 0;
  const canPreview = !pendingReview && hasConfirmed;
  const comparison = comparePaymentReview(paymentReview);
  const liveMaterials = paymentReview.materials.filter(m => !m.removed);
  const transcript = material?.kind === 'image'
    ? liveMaterials.find(item => item.transcript?.imageId === material.id) : undefined;
  const hasMaterials = liveMaterials.length > 0 || !!material;
  const refundRecords = buildRefundReview(paymentReview);
  const revisionKey = JSON.stringify([transaction.id, transaction.evidenceVersion, projectionRevisionKey(paymentReview), fields, userContext, scenario]);
  const navigate = useCallback((next: Service, key = 'heading') => {
    setService(next); setFocus(previous => ({ key, revision: previous.revision + 1 }));
  }, []);
  const directService = (next: Service) => {
    const nav = workspaceRef.current?.querySelector<HTMLElement>('.pz-service-nav');
    const origin = workspaceRef.current?.querySelector<HTMLElement>('[data-service-origin]');
    const navTop = origin ? origin.getBoundingClientRect().top + window.scrollY : 0;
    const wasDeep = nav ? window.scrollY > navTop : false;
    setService(next);
    setFocus(previous => ({ key: 'none', revision: previous.revision + 1 }));
    if (wasDeep) requestAnimationFrame(() => {
      window.scrollTo({ top: Math.max(0, navTop), behavior: 'instant' });
    });
  };
  const enterService = (next: Service) => { onEnter(); navigate(next, 'heading'); };
  const helpFromHome = (chosen?: BuyerScenario) => {
    onEnter(); setService('story');
    setIntakeRequest(previous => ({revision: (previous?.revision ?? 0) + 1, scenario: chosen}));
    setFocus(previous => ({key: 'none', revision: previous.revision + 1}));
  };
  const changeInput = (kind: InputKind) => { setInputKind(kind); navigate('materials', 'input'); };
  const openManual = (key: ExtractionFieldKey = 'merchantName', memory = false) => {
    setFullReviewOpen(true);
    setManualRequest(previous => ({ key, memory, revision: (previous?.revision ?? 0) + 1 }));
    navigate('materials', 'manual');
  };
  useEffect(() => {
    if (!active || home || focus.key === 'none' || consumedFocus.current === focus.revision) return;
    const frame = requestAnimationFrame(() => {
      // Changing a material tab is not a new page-navigation request.
      consumedFocus.current = focus.revision;
      const root = workspaceRef.current;
      const selector = focus.key === 'original' ? '[data-demo-original-focus]' : focus.key === 'payment' ? '[data-payment-focus]'
        : focus.key === 'association' ? '[data-association-focus]' : focus.key === 'refund' ? '[data-refund-focus]'
        : focus.key === 'manual' ? '[data-manual-focus]'
        : focus.key === 'target-text' ? '[data-text-fact-target="true"]'
        : focus.key === 'file-field' ? '[data-testid="file-fact-value"]'
        : focus.key === 'field-recovery' ? '[data-field-recovery]'
        : focus.key === 'communication' ? '[data-communication-focus]'
        : focus.key === 'text-review' ? '[data-text-review-focus]'
        : focus.key === 'input' ? (service === 'story' ? '#buyer-narrative' : inputKind === 'text' ? '#text-material-text' : '[data-evidence-focus]')
        : '[data-pz-heading]';
      const element = root?.querySelector<HTMLElement>(selector);
      const target = element ?? root?.querySelector<HTMLElement>('[data-pz-heading]');
      target?.focus({ preventScroll: true });
      const navHeight = root?.querySelector<HTMLElement>('.pz-service-nav')?.getBoundingClientRect().height ?? 0;
      if (target) window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - navHeight - (demo ? 82 : 20)), behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, home, demo, focus, inputKind, service]);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) setFocus(previous => ({ key: service === 'story' ? 'input' : 'heading', revision: previous.revision + 1 }));
    wasActive.current = active;
  }, [active, service]);
  useEffect(() => {
    if (!active || home) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches('input,textarea,select') || target.isContentEditable)) return;
      if (service !== 'story') { event.preventDefault(); navigate('story'); }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [active, home, navigate, service]);
  const setFields: Dispatch<SetStateAction<ExtractedField[]>> = useCallback(action => {
    setTransaction(previous => updateTransactionFields(previous, typeof action === 'function' ? action(previous.fields) : action));
  }, []);
  const reviewedFields = useCallback((next: ExtractedField[]) => setTransaction(previous => confirmReviewedFields(previous, next)), []);
  const setUserContext: Dispatch<SetStateAction<UserCaseContext>> = useCallback(action => {
    setTransaction(previous => ({ ...previous, userContext: typeof action === 'function' ? action(previous.userContext) : action }));
  }, []);
  const onMaterialChange = useCallback((next: typeof material, keepTranscript = false) =>
    setTransaction(previous => changeTransactionMaterial(previous, next, keepTranscript)), []);
  const onPaymentAction = useCallback((action: PaymentAction) => setTransaction(previous => updateTransactionPayment(previous, action)), []);
  const locate = (ref: CandidateRef) => {
    setLocateTarget({ ...ref });
    if (demo) navigate('materials', 'original'); else changeInput('text');
  };
  const transferNarrative = (text: string) => {
    const combined = userContext.incidentDescription.trim() ? `${userContext.incidentDescription}\n${text}` : text;
    if (combined.length > 500) {
      setTransferNotice('合并后超过口述的 500 字上限，尚未转入。两份原稿都已保留，请缩短本次文字，或返回原口述。');
      return;
    }
    setTransferNotice('');
    setUserContext(previous => ({ ...previous, incidentDescription: combined }));
    navigate('story', 'input');
  };
  const recoveryLabel = pendingReview === 'payment' ? '返回实付核对'
    : (editingQuick || checkingFile) ? '返回截图 / PDF 手填'
    : pendingReview === 'material' ? '返回材料编辑' : editingField ? '返回正在填写的信息' : '前往信息核对';
  const recoverReview = () => {
    if (pendingReview === 'payment') navigate('fields', 'payment');
    else if (editingQuick || checkingFile) changeInput('file');
    else if (editingField) { setFullReviewOpen(true); navigate('materials', 'manual'); }
    else if (pendingReview === 'material') changeInput('text');
    else navigate('fields', 'text-review');
  };
  const guidanceAction = (action: GuidanceAction) => {
    if (action === 'memory') openManual('merchantName', true);
    else if (action === 'payment') navigate('fields', paymentReview.target ? 'payment' : 'heading');
    else if (action === 'refund') navigate('fields', 'refund');
    else if (action === 'result') navigate('result', 'communication');
    else changeInput(action);
  };
  const resolveTask = (task: ResultTask) => {
    if (task.action === 'recover') recoverReview();
    else if (task.action === 'payment') navigate('fields', 'payment');
    else if (task.action === 'file' && task.key !== 'editing') {
      if (task.key === 'amount') openManual('amount');
      else {
        setFileRequest(previous => ({ key: task.key as ExtractionFieldKey, revision: (previous?.revision ?? 0) + 1 }));
        setInputKind('file'); navigate('materials', 'file-field');
      }
    }
    else if (task.action === 'text' && task.key !== 'editing') {
      const targetMaterial = liveMaterials.find(material => canUseTextMaterial(paymentReview, material) &&
        textFieldSuggestions(material.text).some(suggestion => suggestion.key === task.key));
      if (targetMaterial) {
        setTextRequest(previous => ({ key: task.key as ExtractionFieldKey, materialId: targetMaterial.id, revision: (previous?.revision ?? 0) + 1 }));
        navigate('fields', 'target-text');
      } else {
        setFieldRecovery(task.key);
        setInputKind('text'); navigate('materials', 'field-recovery');
      }
    }
    else openManual(task.key === 'editing' ? 'merchantName' : task.key, true);
  };
  const reset = () => { if (hasProgress) setResetOpen(true); else onReset(); };
  const cancelReset = useCallback(() => setResetOpen(false), []);
  const heading = service === 'story' ? '你遇到了什么问题？' : service === 'materials' ? (demo ? '回查合成原文' : '把手边材料放在这里')
    : service === 'fields' ? '核对有把握的信息' : '带走一份能用的结果';
  return <div hidden={!active} className={`pz-workspace${active ? ' pz-active-workspace' : ''}`} ref={workspaceRef}
    onInputCapture={() => { localWork.current = true; }} onChangeCapture={() => { localWork.current = true; }}>
    {!demo && <div hidden={!home} className="pz-home-container"><HomeDesigns design={design} story={userContext.incidentDescription}
      onStoryChange={value => setUserContext(previous => ({...previous, incidentDescription: value}))}
      hasProgress={hasProgress} lastService={service} visitKey={homeVisit}
      onService={enterService} onPaste={() => { onEnter(); changeInput('text'); }}
      onFile={() => { onEnter(); changeInput('file'); }} onHelp={() => helpFromHome()}
      onScenario={helpFromHome} onResume={() => enterService(service)} onReset={reset} onDemo={onDemo} /></div>}
    <main className="pz-stage" hidden={home}>
      {demo && <div className="pz-demo-label" role="status"><span>合成示例 · 店名预置确认</span>
        <button type="button" className="pz-text-link" onClick={onReturnOwn}>整理我的材料</button></div>}
      <div data-service-origin aria-hidden="true" />
      <nav className="pz-service-nav" aria-label="常用服务">
        {SERVICES.map(item => <button type="button" key={item.key} aria-current={service === item.key ? 'page' : undefined}
          onClick={() => directService(item.key)}><ServiceIcon service={item.key} /><span>{item.label}</span></button>)}
      </nav>
      <h1 data-pz-heading tabIndex={-1} className="pz-heading">{heading}</h1>
      <div data-pz-panel="story" hidden={service !== 'story'}>
        {demo ? <div className="pz-info"><p>这是合成示例，体验材料和实付核对；本人输入仍保留在另一侧。</p>
          <button type="button" className="pz-text-link" onClick={() => navigate('fields', 'payment')}>查看示例冲突</button></div> : <>
          <p className="pz-intro">理清消费纠纷，找到下一步和沟通方式。</p>
          <NarrativeIntake value={userContext.incidentDescription} onContinue={() => changeInput('text')}
            request={intakeRequest}
            onChange={value => setUserContext(previous => ({ ...previous, incidentDescription: value }))}
            onAction={guidanceAction} onScenarioChange={setScenario}
            paymentContext={{materials: liveMaterials.length, hasConflict: comparison.conflict,
              hasPaymentTarget: !!paymentReview.target, blockingGaps: comparison.blockingGaps}} />
          {(hasMaterials || hasConfirmed) && <div className="pz-continue"><span>本笔材料与已确认内容仍保留</span>
            <button type="button" className="pz-text-link" onClick={() => navigate('fields', comparison.conflict ? 'payment' : 'text-review')}>继续核对</button></div>}
        </>}
      </div>
      <div data-pz-panel="materials" hidden={service !== 'materials'}>
        {demo ? <section className="mt-4" data-demo-original-focus tabIndex={-1} aria-label="合成材料完整原文">
          {paymentReview.materials.filter(m => !locateTarget || m.id === locateTarget.materialId).map(m =>
            <div key={m.id}><h2>材料 {m.number} · {m.title} · 版本 {m.version}</h2><pre className="pz-original">{m.text}</pre></div>)}
          <button type="button" className="pz-text-link" onClick={() => navigate('fields', 'payment')}>返回实付核对</button>
        </section> : <>
          <p className="pz-hint">先加一份就好。可以粘贴原文、识别截图文字，或对照 PDF 手填。</p>
          {recoveryField && <section data-field-recovery tabIndex={-1} className="pz-info">
            <h2>补充{FIELD_LABELS[recoveryField]}</h2>
            <p>{recoveryField === 'amount'
              ? '现有文字还不能确认这次支付。请补含平台、完整订单号与支付时间、流水和币种的记录，再核对实付。'
              : `现有可用原文没有明确的${FIELD_LABELS[recoveryField]}候选。可以补一份含该信息的材料，也可单独记录本人回忆。`}</p>
            <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>粘贴含此信息的原文</button>
            {recoveryField !== 'amount' && <button type="button" className="pz-text-link ml-4" onClick={() => openManual(recoveryField, true)}>记录这项本人回忆</button>}
            <button type="button" className="pz-text-link ml-4" onClick={() => navigate('result')}>暂不补，返回结果</button>
          </section>}
          {hasMaterials && <div className="pz-continue"><span>已保留 {liveMaterials.length} 份文字{material ? '和一份本地凭证' : ''}</span>
            <button type="button" className="pz-text-link" onClick={() => navigate('fields', comparison.conflict ? 'payment' : 'text-review')}>继续核对</button></div>}
          <div className="pz-input-tabs pz-material-tabs" role="tablist" aria-label="材料方式" onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            const next = event.key === 'Home' ? 'text' : event.key === 'End' ? 'file' : inputKind === 'text' ? 'file' : 'text';
            event.preventDefault(); setInputKind(next);
            requestAnimationFrame(() => workspaceRef.current?.querySelector<HTMLButtonElement>(`[data-input-kind="${next}"]`)?.focus());
          }}>
            {([['text', '粘贴原文'], ['file', '截图 / PDF']] as const).map(([kind, label]) =>
              <button type="button" role="tab" key={kind} data-input-kind={kind} aria-selected={inputKind === kind}
                tabIndex={inputKind === kind ? 0 : -1} onClick={() => setInputKind(kind)}>{label}</button>)}
          </div>
          <div hidden={inputKind !== 'text'}>
            <TextMaterials state={paymentReview} onAction={onPaymentAction} locateTarget={locateTarget}
              onDraftChange={setTextDraft}
              onEditingChange={setEditingMaterial} editingField={editingField || editingTextFact || editingQuick}
              onAdded={() => { setFieldRecovery(null); navigate('fields', liveMaterials.length ? 'association' : 'text-review'); }} onNarrative={transferNarrative} />
            {transferNotice && <div className="pz-warning" role="status"><p>{transferNotice}</p>
              <button type="button" className="pz-text-link" onClick={() => navigate('story', 'input')}>返回原口述（原文不变）</button></div>}
          </div>
          <div hidden={inputKind !== 'file'} data-evidence-focus tabIndex={-1}>
            <EvidencePreview onMaterialChange={onMaterialChange} onCheckingChange={setCheckingFile}
              visible={active && !home && service === 'materials' && inputKind === 'file'} transcript={transcript}
              editing={editingField || editingTextFact || editingQuick || editingMaterial || editingPayment}
              onAddTranscript={(imageId, text, corrected) => {
                if (checkingFile || pendingReview || material?.id !== imageId || transcript) return;
                onPaymentAction({ type: 'add-material', id: crypto.randomUUID(), title: '图片转写', text,
                  transcript: { imageId, corrected } });
                setFieldRecovery(null);
                navigate('fields', liveMaterials.length ? 'association' : 'text-review');
              }} />
            <FileFieldReview material={material} fields={fields} version={transaction.evidenceVersion} onFields={reviewedFields} onEditingChange={setEditingQuick} focusField={fileRequest} />
            {material && <button type="button" className={`${PRIMARY} mt-4`} onClick={() => navigate('result')}>查看当前结果</button>}
          </div>
          <div className="pz-manual-entry"><div><h2>没有原文，也能先记一项</h2><p className="pz-hint">手填需选择依据；本人回忆会单独列出。</p></div>
            <button type="button" className={BUTTON} onClick={() => openManual('merchantName', true)}>记录本人回忆</button></div>
          <details data-manual-focus tabIndex={-1} className="pz-details" open={fullReviewOpen || editingField || undefined}
            onToggle={event => setFullReviewOpen(event.currentTarget.open)}>
            <summary>对照手填、修改或撤销确认</summary>
            <ExtractionReview fields={fields} onFieldsChange={setFields} mode="own" material={material}
              onDraftChange={setManualDraft}
              amountManaged={!!paymentReview.target} onEditingChange={setEditingField} orderReviewKeys={transaction.orderReviewKeys}
              orderIdConflict={hasOrderIdConflict(transaction)} onReviewOrderField={key => setTransaction(previous => confirmOrderField(previous, key))}
              editRequest={manualRequest} />
          </details>
          {(hasConfirmed || pendingReview) && <button type="button" className="pz-text-link" onClick={() => navigate('result')}>返回当前结果</button>}
        </>}
      </div>
      <div data-pz-panel="fields" hidden={service !== 'fields'}>
        {!hasMaterials && <section className="pz-empty-guide"><h2>先选你现在方便的方式</h2>
          <p>可以只获取建议或一条通用询问，不必把信息补齐。</p>
          <div className="pz-review-actions"><button type="button" className={PRIMARY} onClick={() => navigate('result')}>获取沟通参考</button>
            <button type="button" className="pz-text-link" onClick={() => openManual('merchantName', true)}>记录本人回忆</button>
            <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>添加材料</button></div>
        </section>}
        <MaterialAssociation state={paymentReview} disabled={!!pendingReview} onAction={onPaymentAction} onJoined={() => navigate('fields', 'payment')} />
        {liveMaterials.length > 0 && <TextFieldReview state={paymentReview} fields={fields} onAction={onPaymentAction} onFields={reviewedFields}
          onEditingChange={setEditingTextFact} disabled={editingField || editingMaterial || editingQuick}
          focusField={textRequest} onReturnResult={() => navigate('result')} />}
        {canPreview && (!comparison.conflict || comparison.blockingGaps.length > 0) && <div className="pz-review-actions"><button type="button" className={PRIMARY} onClick={() => navigate('result')}>查看当前结果</button></div>}
        {pendingReview && <div role="status" className="pz-warning"><p>{REVIEW_HOLDS[pendingReview]}</p><button type="button" className="pz-text-link" onClick={recoverReview}>{recoveryLabel}</button></div>}
        {fields.some(f => f.basis && f.basis.kind !== 'memory' && f.basis.status !== 'current') &&
          <p role="status" className="pz-warning">有依据已撤回或变更，旧值仅作草稿。请对照当前材料重新确认。</p>}
        {paymentReview.target ? <PaymentReview state={paymentReview} onAction={onPaymentAction} onLocate={locate}
          onEditingChange={setEditingPayment} onDefer={() => navigate('result')} onConfirmed={() => navigate('result')} />
          : liveMaterials.some(m => m.candidates.length > 0) && <section className="pz-payment-entry"><h2>核对实付记录</h2>
            <p className="pz-hint">先确认平台和完整单号；同单后仍需核对同次支付与币种。</p>
            {liveMaterials.map(m => <div key={m.id} className="mt-3">
              <button type="button" className={BUTTON} disabled={!!pendingReview || !m.identity.platform || !m.identity.orderId?.complete || !!m.identityIssues.length}
                onClick={() => { onPaymentAction({ type: 'establish-target', materialId: m.id }); navigate('fields', 'payment'); }}>按材料 {m.number} 核对实付</button>
            </div>)}
            {!liveMaterials.some(m => m.identity.platform && m.identity.orderId?.complete) && <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>补一份有完整单号的材料</button>}
          </section>}
        {(refundRecords.length > 0 || scenario === 'refund') && <div data-refund-focus tabIndex={-1} className="pz-refund-region">
          {refundRecords.length ? <RefundReview state={paymentReview} /> : <section className="pz-info"><h2>先查退款详情与时间</h2>
            <p>目前材料中还没有可展示的退款阶段记录。可以补退款详情，或先带走一条中性询问。</p>
            <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>补退款详情原文</button>
            <button type="button" className="pz-text-link ml-4" onClick={() => navigate('result')}>先获取沟通参考</button></section>}
        </div>}
        {hasMaterials && !demo && <div className="pz-review-actions">{transcript &&
          <button type="button" className="pz-text-link" onClick={() => changeInput('file')}>再补一张截图</button>}
          <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>再补一份材料</button>
          <button type="button" className="pz-text-link" onClick={() => openManual()}>对照手填或修改</button></div>}
      </div>
      <div data-pz-panel="result" hidden={service !== 'result'}>
        <section className="pz-result-overview" aria-label="当前结果与补充待办">
          <h2>已确认什么</h2>
          {pendingReview ? <div className="pz-warning" role="status"><p>{REVIEW_HOLDS[pendingReview]}</p>
            <button type="button" className="pz-text-link" onClick={recoverReview}>{recoveryLabel}</button></div>
            : <>
              {overview.facts.length ? <ul className="pz-confirmed-list">{overview.facts.map(row => <li key={row.key}><span>{row.label}</span><strong>{row.value}</strong></li>)}</ul>
                : <p className="pz-hint">还没有对照材料确认的事实。现在也能获取一条不带事实断言的询问。</p>}
              {overview.memories.length > 0 && <div className="pz-memory-note"><h3>本人回忆 · 尚未对照材料</h3><ul>{overview.memories.map(row => <li key={row.key}>{row.label}：{row.value}</li>)}</ul></div>}
            </>}
          {overview.tasks.length > 0 && <details className="pz-details pz-result-tasks" open={pendingReview ? true : undefined}>
            <summary>{pendingReview ? '先处理当前修改' : `还可补充 ${overview.tasks.length} 项 · 不必全部完成`}</summary>
            <ul>{overview.tasks.map(task => <li key={task.key}><span>{task.label}</span><button type="button" className="pz-text-link" onClick={() => resolveTask(task)}>{task.action === 'recover' ? '返回修改' : '去补充'}</button></li>)}</ul>
          </details>}
          {!hasMaterials && !hasConfirmed && !demo && <div className="pz-review-actions">
            <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>有材料，先核对一份</button>
            <button type="button" className="pz-text-link" onClick={() => navigate('story', 'input')}>返回说明情况</button></div>}
        </section>
        <CommunicationAssistant facts={buildFactSheet(transaction).facts} active={active && !home && service === 'result'} demo={demo}
          blockedReason={pendingReview ? REVIEW_HOLDS[pendingReview] : null} revisionKey={revisionKey} initialIntent={SCENARIO_INTENTS[scenario]} />
        {(hasConfirmed || pendingReview || demo) && <section className="pz-save-section"><h2>保存已核对的事实</h2>
          {active && !home && service === 'result' && <FactSheetExport transaction={transaction} pending={pendingReview} onReview={recoverReview} recoveryLabel={recoveryLabel} />}
        </section>}
        <details className="pz-details mt-5"><summary>查看核对记录、原文与历史</summary><PaymentReviewResult state={paymentReview} onReview={() => navigate('fields', 'payment')} onLocate={locate} /></details>
        {!demo && <details className="pz-details mt-5"><summary>补充经过与材料清单（选填）</summary>
          <UserCaseContextSection context={userContext} onContextChange={setUserContext} />
          <FactTimeline fields={fields} userContext={userContext} /><MaterialChecklist userContext={userContext} />
        </details>}
        {!demo && <details className="pz-details mt-5"><summary>用 AI 整理已确认内容（可选）</summary>
          <AISummarySection fields={pendingReview ? fields.map(f => ({ ...f, confirmed: false })) : fields}
            summaryFacts={pendingReview ? [] : buildFactSheet(transaction).facts}
            active={active && !home && service === 'result'} blockedReason={pendingReview ? REVIEW_HOLDS[pendingReview] : null} userContext={userContext}
            evidenceVersion={revisionKey} onActivity={() => { localWork.current = true; }} />
        </details>}
      </div>
      <div className="pz-stage-foot"><p>仅本机暂存，刷新会清空。</p>
        <details className="pz-details"><summary>更多</summary><div className="pz-foot-actions">
          <button type="button" className="pz-text-link" onClick={() => changeInput('text')}>管理材料与版本</button>
          <button type="button" className="pz-text-link" onClick={() => { setFullReviewOpen(true); navigate('materials', 'manual'); }}>管理已填信息</button>
          {!demo && <button type="button" className="pz-text-link" onClick={reset}>新建交易</button>}
        </div></details>
      </div>
    </main>
    <footer className="pz-footer">
      <details onToggle={(event) => {
        const details = event.currentTarget;
        if (!details.open) return;
        window.requestAnimationFrame(() => {
          if (!details.open || !details.getClientRects().length) return;
          const bounds = details.getBoundingClientRect();
          const revealBottom = Math.min(bounds.bottom, bounds.top + window.innerHeight - 24);
          const overflow = revealBottom - (window.innerHeight - 12);
          if (overflow > 0) window.scrollBy({ top: Math.ceil(overflow), behavior: 'auto' });
        });
      }}><summary><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6Z" /><path d="m8 12 3 3 5-6" /></svg>仅本页暂存，刷新会清空 · 材料不自动上传</summary>
        <p>图片在本机预览，点识别后才读取文字；PDF 仅预览。AI 仅在你查看发送范围并明确确认后发送少量文字；单据不含沟通稿、原文、单号、流水、个人陈述或 AI 摘要。分享前请检查个人信息，保留原始凭证。输出仅供参考，不替代专业法律意见。</p></details>
    </footer>
    {active && resetOpen && <TransactionReplaceDialog mode="own" onConfirm={onReset} onCancel={cancelReset} />}
  </div>;
}
