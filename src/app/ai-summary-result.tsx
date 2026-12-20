'use client';

/**
 * 「AI 事实整理摘要」区块（阶段 7）。
 *
 * ============================================================================
 * 本文件同时承担两件事（说明在此，避免文件名引起误解）
 * ============================================================================
 *   1. 这一区块的**外壳与状态**：标题、说明、触发按钮、确认对话框的开合、
 *      请求状态，以及结果的只读展示（文件名 `-result` 指的是它主要负责的部分）；
 *   2. 从页面已有的 `fields` / `userContext` **派生**发送内容，不复制页面状态。
 *
 * 之所以把外壳放在这里而不是 `page.tsx`，是为了让页面只需要多一行接入，
 * 不把 AI 相关的状态与请求逻辑塞进首页。
 *
 * ============================================================================
 * 数据流向（每一步都必须是用户主动触发的）
 * ============================================================================
 *   用户点击「查看发送内容并生成」
 *     → 打开确认对话框，逐条列出将要发送的文本（此时**尚未发送任何数据**）
 *     → 用户勾选要发送的陈述栏，点击「确认发送」
 *     → 请求同源服务端接口 `/api/summarize`（密钥与模型只在服务端）
 *     → 结果只写入本组件 state，**只读展示**
 *
 * 严格边界：
 *   · 页面加载、字段变更、勾选变更都**不会**发起请求；
 *   · 结果**不写回** `fields` 或 `userContext`，不替用户确认任何字段；
 *   · 不持久化——刷新页面后结果清空；
 *   · 不显示准确率、耗时或费用承诺；
 *   · 不把结果称为「法律分析」或「权益分析」。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import {
  AI_SUMMARY_FALLBACK_MESSAGE,
  buildLocalSummary,
} from '@/lib/ai-summary-local';
import { buildAISummaryInput, summarySnapshotKey } from '@/lib/ai-summary-input';
import type { SheetRow } from '@/lib/fact-sheet';
import {
  createSummaryRequestState,
  runGuardedSummaryRequest,
  type SummaryRequestState,
  type SummaryRequestToken,
} from '@/lib/summary-request-state';
import { AI_SUMMARY_SOURCE_LABELS } from '@/types/ai-summary';
import type {
  AISummaryResult,
  AISummaryUserContextKey,
} from '@/types/ai-summary';
import type { ExtractedField } from '@/types/extraction';
import type { UserCaseContext } from '@/types/user-case';

import AISummaryConfirmDialog from './ai-summary-confirm-dialog';

type AISummarySectionProps = {
  /** 页面上的凭证字段（只读取，绝不写回）。 */
  fields: ExtractedField[];
  /** 正式事实单投影，只用于保留已确认实付的含义和币种；依据不进入请求。 */
  summaryFacts?: readonly SheetRow[];
  /** 页面上的用户陈述（只读取，绝不写回）。 */
  userContext: UserCaseContext;
  /** 仅供本机判断凭证是否已更换或移除，绝不进入请求。 */
  evidenceVersion: string;
  /** 生成摘要或开始请求也属于本交易的工作，供替换确认使用。 */
  onActivity?: () => void;
  blockedReason?: string | null;
  active?: boolean;
};

/** 窄范围判断：非 null、非数组的对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只接受字符串数组；含非字符串项即视为不可信。 */
function toStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    result.push(item);
  }
  return result;
}

/**
 * 校验服务端返回的结果结构。
 *
 * 服务端返回值同样按**不可信输入**处理：结构不符就退回本地整理结果，
 * 绝不把未校验的内容直接渲染。
 */
function readResult(value: unknown): AISummaryResult | null {
  if (!isRecord(value)) return null;

  const source = value.source;
  if (source !== 'ai' && source !== 'local') return null;

  const summary = value.summary;
  if (typeof summary !== 'string' || summary.trim() === '') return null;

  const knownInfo = toStringArray(value.knownInfo);
  const unknownInfo = toStringArray(value.unknownInfo);
  const suggestions = toStringArray(value.suggestions);
  if (knownInfo === null || unknownInfo === null || suggestions === null) {
    return null;
  }

  const result: AISummaryResult = {
    summary,
    knownInfo,
    unknownInfo,
    suggestions,
    source,
  };

  if (typeof value.model === 'string') result.model = value.model;
  if (typeof value.generatedAt === 'string') result.generatedAt = value.generatedAt;
  if (typeof value.message === 'string') result.message = value.message;

  return result;
}

export default function AISummarySection({
  fields,
  summaryFacts,
  userContext,
  evidenceVersion,
  onActivity,
  blockedReason = null,
  active = true,
}: AISummarySectionProps) {
  /** 确认对话框是否打开。 */
  const [dialogOpen, setDialogOpen] = useState(false);
  /** Portal 只在客户端挂载后启用，避免服务端与客户端首帧不一致。 */
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);
  const [dialogMode, setDialogMode] = useState<'remote' | 'local'>('remote');
  const [pending, setPending] = useState<SummaryRequestToken | null>(null);
  /** 结果绑定生成时的输入快照；旧摘要不参与当前结果展示。 */
  const [savedResult, setSavedResult] = useState<{
    inputKey: string;
    value: AISummaryResult;
  } | null>(null);
  const [expired, setExpired] = useState(false);
  /** 用户勾选要发送的陈述栏（默认全不勾选）。 */
  const [selectedKeys, setSelectedKeys] = useState<
    Partial<Record<AISummaryUserContextKey, boolean>>
  >({});

  const input = useMemo(
    () => buildAISummaryInput(fields, userContext, selectedKeys, summaryFacts),
    [fields, userContext, selectedKeys, summaryFacts],
  );
  const inputKey = summarySnapshotKey(input, `${evidenceVersion}:${blockedReason ?? 'ready'}`);
  const requestStateRef = useRef<SummaryRequestState | null>(null);
  if (requestStateRef.current === null) {
    requestStateRef.current = createSummaryRequestState(inputKey);
  }
  const requestState = requestStateRef.current;
  const result = savedResult?.inputKey === inputKey ? savedResult.value : null;
  const loading = pending !== null && pending.inputKey === inputKey;

  useLayoutEffect(() => {
    requestState.mount();
    return () => requestState.unmount();
  }, [requestState]);

  // 在提交后的布局阶段失效，晚到的 Promise 回包不能抢在普通 effect 前写回。
  useLayoutEffect(() => {
    if (!requestState.replaceInput(inputKey)) return;
    setPending(null);
    if (savedResult !== null || pending !== null) {
      setSavedResult(null);
      setExpired(true);
    }
  }, [inputKey, pending, requestState, savedResult]);

  useLayoutEffect(() => {
    if (active) return;
    requestState.cancel();
    setPending(null);
    setDialogOpen(false);
  }, [active, requestState]);

  const toggleKey = useCallback((key: AISummaryUserContextKey) => {
    setSelectedKeys((previous) => ({
      ...previous,
      [key]: previous[key] !== true,
    }));
  }, []);

  /** 本地与外发模式都先展示相同的派生预览，再由用户主动确认。 */
  const openDialog = (mode: 'remote' | 'local') => {
    if (blockedReason || !active) return;
    // 重新打开预览视为一次新的选择，原请求不能干预新对话框。
    requestState.cancel();
    setPending(null);
    setDialogMode(mode);
    setDialogOpen(true);
  };

  /** 只接受仍属于当前输入与当前组件的结果，包括失败后的本地回退。 */
  const handleConfirm = useCallback(async () => {
    if (blockedReason || !active) return;
    onActivity?.();
    requestState.replaceInput(inputKey);
    if (dialogMode === 'local') {
      requestState.cancel();
      setPending(null);
      setSavedResult({
        inputKey,
        value: buildLocalSummary(
          input,
          '仅在本机按已确认字段和本次勾选的陈述整理，未发送任何请求。',
        ),
      });
      setExpired(false);
      setDialogOpen(false);
      return;
    }
    const token = requestState.begin();
    setPending(token);
    setDialogOpen(false);
    await runGuardedSummaryRequest({
      state: requestState,
      token,
      transport: async () => {
        const response = await fetch('/api/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const body: unknown = await response.json();
        if (!response.ok || !isRecord(body) || body.success !== true) {
          throw new Error('SUMMARY_UNAVAILABLE');
        }
        const parsed = readResult(body.result);
        if (parsed === null) throw new Error('INVALID_SUMMARY');
        return parsed;
      },
      fallback: () => buildLocalSummary(input, AI_SUMMARY_FALLBACK_MESSAGE),
      commit: (value) => {
        setSavedResult({ inputKey, value });
        setExpired(false);
      },
      settled: () => setPending(null),
    });
  }, [active, blockedReason, dialogMode, input, inputKey, onActivity, requestState]);

  const handleCancel = useCallback(() => {
    requestState.cancel();
    setPending(null);
    setDialogOpen(false);
  }, [requestState]);

  const sourceLabel = result === null ? null : AI_SUMMARY_SOURCE_LABELS[result.source];

  return (
    <section
      aria-labelledby="ai-summary-heading"
      className="mt-8 rounded-lg border border-slate-200 bg-white p-4 sm:p-5"
    >
      <h2
        id="ai-summary-heading"
        className="text-base font-semibold text-slate-900 sm:text-lg"
      >
        AI 事实整理摘要
      </h2>
      {blockedReason && <p role="status" data-testid="summary-blocked" className="mt-3 text-sm text-amber-900">{blockedReason}</p>}

      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        可以先在本机整理已确认字段和本次勾选的陈述，也可确认发送后交给
        官方 DeepSeek 文本接口生成摘要。
      </p>
      <p className="mt-1 text-sm leading-relaxed text-slate-600">
        这是<strong className="font-semibold">信息整理</strong>，不是法律分析，
        也不判断谁对谁错。结果只在本页面展示，
        <strong className="font-semibold">不会修改你填写的任何内容</strong>。
      </p>

      {expired ? (
        <p
          role="status"
          data-testid="summary-expired"
          className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          整理依据或本次选用的内容已变化，旧摘要已作废。请重新核对预览后生成。
        </p>
      ) : null}

      {loading ? (
        <p
          role="status"
          data-testid="summary-loading"
          className="mt-3 text-sm text-ocean-deep"
        >
          正在整理。你可以继续核对或新建交易；输入或凭证变化后，原请求的结果将不会采用。
        </p>
      ) : null}

      {/* ---------- 未生成时的说明与触发按钮 ---------- */}
      {result === null ? (
        <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3">
          <p className="text-sm leading-relaxed text-slate-700">
            当前还没有生成摘要。点击下面的按钮后，会先弹出一个确认界面，
            逐条列出将要发送的内容；只有你确认后才会真正发送。
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            默认只发送已确认的商家名称、商品或服务名称、金额、交易日期；
            不发送结构化订单号字段；用户陈述需要你自己勾选并按原文处理，未确认字段不会发送。
          </p>
          {/*
            主操作按钮：使用 primary 作为「主要操作」的唯一强调色，
            与当前步骤导航、确认发送按钮共用同一套强调语义；
            其余字段级按钮仍沿用既有的 bg-slate-800 中性主按钮配方，以示层级差异。
            这里只做了三件事：加深底色、加大点击区域（px-4 py-2.5）、提高字重（font-semibold）。
            「重新生成」使用完全相同的配方，保证两个主操作视觉一致。
          */}
          <button
            type="button"
            data-testid="summary-open-remote"
            disabled={!!blockedReason}
            onClick={() => openDialog('remote')}
            className="field-action-button mt-3 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 disabled:hover:bg-slate-300"
          >
            查看发送内容并生成
          </button>
          <button
            type="button"
            data-testid="summary-open-local"
            disabled={!!blockedReason}
            onClick={() => openDialog('local')}
            className="field-action-button ml-2 mt-3 rounded-md border border-ocean-border bg-white px-4 py-2.5 text-sm font-semibold text-ocean-deep hover:bg-ocean-soft disabled:opacity-60"
          >
            仅本地整理
          </button>
        </div>
      ) : null}

      {/* ---------- 结果 ---------- */}
      {result !== null ? (
        <div data-testid="summary-result" className="mt-4 min-w-0">
          {/* 来源必须显示文字，不能只靠颜色 */}
          {/*
            flex 子项默认 min-width: auto，遇到不可断的长字符串时无法收缩，
            会把容器撑宽并溢出到父级之外；这里显式 min-w-0 允许收缩，
            再配合下面的 break-all 让模型标识在必要时断行。
          */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={`rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${
                result.source === 'ai'
                  ? 'bg-sky-50 text-sky-700 ring-sky-200'
                  : 'bg-slate-100 text-slate-700 ring-slate-200'
              }`}
            >
              {sourceLabel}
            </span>
            {result.source === 'ai' && result.model !== undefined ? (
              <span className="min-w-0 break-all text-xs text-slate-500">
                模型：{result.model}
              </span>
            ) : null}
            {result.source === 'ai' && result.generatedAt !== undefined ? (
              <span className="min-w-0 text-xs text-slate-500">
                生成时间：{new Date(result.generatedAt).toLocaleString('zh-CN')}
              </span>
            ) : null}
          </div>

          {/* 说明 / 失败原因 */}
          {result.message !== undefined ? (
            <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">
              {result.message}
            </p>
          ) : null}

          {/* 摘要正文 */}
          <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-900">摘要</p>
            <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700">
              {result.summary}
            </p>
          </div>

          {/* 已知信息 */}
          <div className="mt-3 rounded-md border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-900">
              已整理的信息（含来源）
            </p>
            {result.knownInfo.length === 0 ? (
              <p className="mt-1.5 text-sm text-slate-600">（暂无）</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {result.knownInfo.map((item, index) => (
                  <li
                    key={`known-${index}`}
                    className="text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 未知信息 */}
          <div className="mt-3 rounded-md border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-900">
              尚未提供或未确认的信息
            </p>
            {result.unknownInfo.length === 0 ? (
              <p className="mt-1.5 text-sm text-slate-600">（暂无）</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {result.unknownInfo.map((item, index) => (
                  <li
                    key={`unknown-${index}`}
                    className="text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 补充信息提示 */}
          <div className="mt-3 rounded-md border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-900">
              可以补充的信息（仅限事实层面）
            </p>
            {result.suggestions.length === 0 ? (
              <p className="mt-1.5 text-sm text-slate-600">（暂无）</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {result.suggestions.map((item, index) => (
                  <li
                    key={`suggestion-${index}`}
                    className="text-sm leading-relaxed break-words whitespace-pre-wrap text-slate-700"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            type="button"
            data-testid="summary-open-remote"
            disabled={!!blockedReason}
            onClick={() => openDialog('remote')}
            className="field-action-button mt-3 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 disabled:hover:bg-slate-300"
          >
            重新生成
          </button>
          <button
            type="button"
            data-testid="summary-open-local"
            disabled={!!blockedReason}
            onClick={() => openDialog('local')}
            className="field-action-button ml-2 mt-3 rounded-md border border-ocean-border bg-white px-4 py-2.5 text-sm font-semibold text-ocean-deep hover:bg-ocean-soft disabled:opacity-60"
          >
            仅本地整理
          </button>
          <p className="mt-1 text-xs text-slate-500">
            每次生成都需要重新确认发送内容。
          </p>
        </div>
      ) : null}

      {/* ---------- 边界说明 ---------- */}
      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        结果仅供信息整理参考，<strong className="font-semibold">不构成法律意见</strong>，
        也不代表事实已被核实、权益已经成立。刷新页面后结果清空，不保存任何内容。
      </p>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        本页不做自动个人信息识别或脱敏；是否需要发送某段自由文本，由你在确认界面自行决定。
      </p>

      {/* ---------- 确认对话框 ---------- */}
      {dialogOpen && !blockedReason && portalReady && typeof document !== 'undefined'
        ? createPortal(
            <AISummaryConfirmDialog
              input={input}
              mode={dialogMode}
              userContext={userContext}
              selectedKeys={selectedKeys}
              onToggleKey={toggleKey}
              onCancel={handleCancel}
              onConfirm={handleConfirm}
              loading={loading}
            />,
            document.body,
          )
        : null}
    </section>
  );
}
