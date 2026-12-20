'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SheetRow } from '@/lib/fact-sheet';
import { COMMUNICATION_INTENTS, type CommunicationInput, type CommunicationIntent } from '@/types/communication';
import {
  buildCommunicationInput,
  buildLocalCommunication,
  communicationFingerprint,
  renderModelCommunication,
  validateCommunicationSelection,
} from '@/lib/communication';
import './communication-assistant.css';

type Props = {
  facts: SheetRow[];
  active: boolean;
  demo: boolean;
  blockedReason: string | null;
  /** All locally relevant source/transaction revisions; never sent to the API. */
  revisionKey: string;
  initialIntent?: CommunicationIntent;
};

type Reference = {
  key: string;
  text: string;
  source: 'local' | 'model';
  note?: string;
};

const SOURCE_LABELS = {
  'rule-text': '对照文字确认',
  'material-manual': '对照材料手填',
  model: '对照提取内容确认',
} as const;

function intentLabel(intent: CommunicationIntent): string {
  return COMMUNICATION_INTENTS.find(option => option.value === intent)?.label ?? '一般沟通';
}

/** A plain copy action: no message is sent to a merchant or persisted. */
async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Local HTTP/browser policy can deny the Clipboard API. Keep a manual path.
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  document.body.appendChild(area);
  const previous = document.activeElement;
  try {
    area.focus();
    area.select();
    if (!document.execCommand('copy')) throw new Error('copy-unavailable');
  } finally {
    area.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  }
}

function SendDialog({ input, onConfirm, onCancel }: {
  input: CommunicationInput;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancelLatest = useRef(onCancel);
  cancelLatest.current = onCancel;

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelLatest.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
      );
      const list = nodes ? [...nodes].filter(element => element.getClientRects().length > 0) : [];
      const first = list[0];
      const last = list.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = oldOverflow;
      if (previous instanceof HTMLElement && previous.isConnected && previous.getClientRects().length) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return createPortal(<div className="communication-dialog-backdrop">
    <div className="communication-dialog" ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><h2 id={titleId}>AI 沟通辅助：发送前确认</h2>
        <p>确认后，以下内容将发送到官方 DeepSeek 接口。取消不发送。</p></header>
      <div className="communication-dialog-scroll" data-testid="communication-send-preview">
        <h3>本次实际发送范围</h3>
        <p>沟通目的：{intentLabel(input.intent)}</p>
        <h3>有材料依据的已确认信息</h3>
        {input.confirmedFields.length ? <ul>{input.confirmedFields.map(field => <li key={field.key}>
          <strong>{field.label}：</strong>{field.value}
          <span className="communication-source"> · {SOURCE_LABELS[field.sourceKind]}</span>
        </li>)}</ul> : <p>无；只发送所选沟通目的，不断言交易事实。</p>}
        <p className="communication-privacy">不发送本人回忆、自述、未确认金额、原文、订单号、文件名、历史或选择理由。上方手填内容仍可能含个人信息，请检查后决定。</p>
        <p>模型只选择语气、沟通要点和追问；最终参考由本机填入上述事实，不直接展示模型自由生成的数字或结论。</p>
      </div>
      <footer>
        <button type="button" className="communication-primary" onClick={onConfirm}>确认发送</button>
        <button type="button" className="communication-secondary" ref={cancelRef} onClick={onCancel}>取消</button>
      </footer>
    </div>
  </div>, document.body);
}

export default function CommunicationAssistant({
  facts, active, demo, blockedReason, revisionKey, initialIntent = 'general',
}: Props) {
  const [intent, setIntent] = useState<CommunicationIntent>(initialIntent);
  const [reference, setReference] = useState<Reference | null>(null);
  const [dialog, setDialog] = useState<{ key: string; input: CommunicationInput } | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; text: string } | null>(null);
  const [invalidated, setInvalidated] = useState(false);
  const selectId = useId();
  const resultRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const requestToken = useRef(0);
  const hadOutput = useRef(false);
  const input = buildCommunicationInput(facts, intent);
  const key = JSON.stringify([revisionKey, communicationFingerprint(input), blockedReason, active, demo]);
  const allowed = active && !demo && !blockedReason;
  const latest = useRef({ key, input, allowed });
  latest.current = { key, input, allowed };
  const visible = allowed && reference?.key === key ? reference : null;
  const pending = allowed && pendingKey === key;
  const currentDialog = allowed && dialog?.key === key ? dialog : null;

  // Scene changes never silently reuse the previous purpose or its reference.
  useLayoutEffect(() => { setIntent(initialIntent); }, [initialIntent]);

  // Invalidate before paint; handlers also read the render-time latest guard.
  useLayoutEffect(() => {
    requestToken.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    setDialog(null);
    setPendingKey(null);
    setReference(null);
    setCopyFeedback(null);
    if (hadOutput.current) setInvalidated(true);
    return () => {
      requestToken.current += 1;
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [key]);

  const commitReference = (next: Reference) => {
    if (!latest.current.allowed || latest.current.key !== next.key) return;
    hadOutput.current = true;
    setReference(next);
    setInvalidated(false);
    setCopyFeedback(null);
    requestAnimationFrame(() => {
      if (latest.current.allowed && latest.current.key === next.key) {
        resultRef.current?.focus({ preventScroll: true });
        resultRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    });
  };

  const localReference = () => {
    const current = latest.current;
    if (!current.allowed || pendingKey === current.key || requestRef.current) return;
    commitReference({ key: current.key, source: 'local', text: buildLocalCommunication(current.input) });
  };

  const cancelRequest = () => {
    requestToken.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    setPendingKey(null);
    if (latest.current.allowed) setCopyFeedback({
      key: latest.current.key,
      text: '已取消本次 AI 请求，未采用返回内容；可以继续生成本机参考。',
    });
  };

  const confirmSend = async () => {
    const current = latest.current;
    if (!current.allowed || !dialog || dialog.key !== current.key || pendingKey === current.key || requestRef.current) return;
    // The exact preview object is also the request object.
    const snapshot = dialog;
    const token = ++requestToken.current;
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
    requestRef.current = controller;
    setDialog(null);
    setPendingKey(snapshot.key);
    setReference(null);
    setCopyFeedback(null);
    const stillCurrent = () => token === requestToken.current && !controller.signal.aborted &&
      latest.current.allowed && latest.current.key === snapshot.key;
    const fallback = (note: string) => {
      if (!stillCurrent()) return;
      commitReference({ key: snapshot.key, source: 'local', text: buildLocalCommunication(snapshot.input), note });
    };
    try {
      const response = await fetch('/api/communication', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot.input), signal: controller.signal,
      });
      if (!stillCurrent()) return;
      if (!response.ok) {
        fallback('AI 暂不可用，已提供本机参考；未使用模型文案。');
        return;
      }
      const raw: unknown = await response.json();
      if (!stillCurrent()) return;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        fallback('返回格式不符合要求，已改用本机参考。');
        return;
      }
      const result = raw as Record<string, unknown>;
      const knownKeys = ['success', 'source', 'selection', 'message'];
      if (Object.keys(result).some(item => !knownKeys.includes(item)) || result.success !== true) {
        fallback('返回格式不符合要求，已改用本机参考。');
        return;
      }
      if (result.source === 'local') {
        fallback('本次未使用模型，已提供本机参考。');
        return;
      }
      if (result.source !== 'model') {
        fallback('返回格式不符合要求，已改用本机参考。');
        return;
      }
      const selection = validateCommunicationSelection(result.selection, snapshot.input.intent);
      if (!selection.ok) {
        fallback('模型返回超出可用范围，已改用本机参考。');
        return;
      }
      const text = renderModelCommunication(snapshot.input, selection.selection);
      if (stillCurrent()) commitReference({ key: snapshot.key, source: 'model', text });
    } catch {
      if (timedOut && token === requestToken.current && latest.current.allowed && latest.current.key === snapshot.key) {
        commitReference({
          key: snapshot.key, source: 'local', text: buildLocalCommunication(snapshot.input),
          note: 'AI 等待超时，已提供本机参考；可直接使用或稍后重试。',
        });
      } else if (stillCurrent()) fallback('AI 连接未完成，已提供本机参考；可直接使用或稍后重试。');
    } finally {
      window.clearTimeout(timeout);
      if (token === requestToken.current) {
        requestRef.current = null;
        setPendingKey(null);
      }
    }
  };

  const copyReference = async () => {
    const current = latest.current;
    if (!current.allowed || !reference || reference.key !== current.key) return;
    try {
      await copyText(reference.text);
      if (latest.current.allowed && latest.current.key === current.key) {
        setCopyFeedback({ key: current.key, text: '已复制，请核对后自行发送给客服。' });
      }
    } catch {
      if (latest.current.allowed && latest.current.key === current.key) {
        setCopyFeedback({ key: current.key, text: '复制未完成，可选中文案手动复制。' });
      }
    }
  };

  return <section className="communication-assistant" aria-label="客服沟通参考" data-communication-focus tabIndex={-1}>
    <div className="communication-heading"><span aria-hidden="true">↗</span>
      <h2>怎么和客服说</h2><span className="communication-optional">选用</span></div>
    {demo ? <p className="communication-muted">这里是合成示例。请回到“整理我的材料”，再生成和复制本人的沟通参考。</p> : <>
      <p>先选目的，获得一段参考；复制后可修改，不会自动发给商家。</p>
      <label className="communication-label" htmlFor={selectId}>这次想和客服沟通什么？</label>
      <select id={selectId} value={intent} onChange={event => setIntent(event.target.value as CommunicationIntent)}>
        {COMMUNICATION_INTENTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {blockedReason ? <p className="communication-warning" role="status">{blockedReason}完成或取消修改后，再生成沟通参考。</p>
        : !input.confirmedFields.length ? <p className="communication-muted">目前没有可引用的已确认材料信息，会提供不带交易事实断言的询问。</p>
          : <p className="communication-muted">仅引用有材料依据的已确认信息；本人回忆与未核对内容不带入。</p>}
      <button type="button" className="communication-primary communication-main" disabled={!allowed || pending}
        onClick={localReference}>生成本机沟通参考</button>
      {invalidated && !visible && !pending && !blockedReason && <p className="communication-muted" role="status">内容或目的已变化，请重新生成参考。</p>}
      {visible && <div ref={resultRef} tabIndex={-1} className="communication-result" data-testid="communication-result">
        <p className="communication-result-label">{visible.source === 'model' ? 'AI 辅助 · 本机填入已确认信息' : '本机参考 · 本机规则整理'}</p>
        {visible.note && <p className="communication-muted" role="status">{visible.note}</p>}
        <p className="communication-draft" data-testid="communication-draft">{visible.text}</p>
        <button type="button" className="communication-secondary" onClick={copyReference}>复制沟通参考</button>
        <p className="communication-muted">仅供沟通参考，不判断责任、到账结果或处理保证；发送前请自行核对。</p>
      </div>}
      {copyFeedback?.key === key && <p className="communication-copy-feedback" role="status">{copyFeedback.text}</p>}
      <details className="communication-ai">
        <summary>用 AI 调整语气与要点（可选）</summary>
        <p className="communication-muted">模型只做受限选择，事实由本机填入。可以先查看发送范围，取消不会发送；不可用时仍有本机参考。</p>
        <button type="button" className="communication-secondary" disabled={!allowed || pending}
          onClick={() => {
            const current = latest.current;
            if (current.allowed) setDialog({ key: current.key, input: current.input });
          }}>查看 AI 发送范围</button>
      </details>
      {pending && <div className="communication-pending" role="status"><p>正在请 AI 选择语气与沟通要点…</p>
        <button type="button" className="communication-secondary" onClick={cancelRequest}>取消本次请求</button></div>}
      {currentDialog && <SendDialog input={currentDialog.input} onConfirm={confirmSend} onCancel={() => setDialog(null)} />}
    </>}
  </section>;
}
