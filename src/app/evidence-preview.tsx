'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createEvidenceFileLoader,
  EVIDENCE_ACCEPT,
  type LoadedEvidence,
} from '@/lib/evidence-file';
import type { LocalMaterial } from '@/types/extraction';

/**
 * 凭证选择与本地预览组件（阶段四）。
 *
 * 严格边界：
 *   · 单文件；仅接受 JPEG / PNG / WebP / PDF，最大 10 MiB；
 *   · 文件只存在于浏览器内存，通过 URL.createObjectURL 生成预览地址；
 *   · **不发起任何网络请求**，不上传、不写入 localStorage/sessionStorage；
 *   · 不做 OCR、不做 AI 分析、不做数据库读写。
 *
 * evidence-file loader 在图片解码或 PDF 标识检查完成后才替换当前预览；
 * 新选择、移除和卸载使旧检查失效并回收对象 URL，失败保留原材料。
 */

/** 把字节数格式化为易读形式 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;

  const kilobytes = bytes / 1024;
  if (kilobytes < 1024) {
    return `${kilobytes.toFixed(kilobytes < 10 ? 1 : 0)} KB`;
  }

  const megabytes = kilobytes / 1024;
  return `${megabytes.toFixed(megabytes < 10 ? 1 : 2)} MB`;
}

export default function EvidencePreview({
  onMaterialChange,
  onCheckingChange,
  demoMode = false,
}: {
  onMaterialChange: (material: LocalMaterial | null) => void;
  onCheckingChange: (checking: boolean) => void;
  demoMode?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const loaderRef = useRef<ReturnType<typeof createEvidenceFileLoader> | null>(null);

  const [selected, setSelected] = useState<LoadedEvidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { onCheckingChange(checking); }, [checking, onCheckingChange]);
  /** PDF 内嵌预览失败时置为 true，改用文本占位 */
  const [pdfEmbedFailed, setPdfEmbedFailed] = useState(false);

  /** 每次挂载创建独立 loader；旧交易的迟到检查不能发布到新交易。 */
  useEffect(() => {
    const loader = createEvidenceFileLoader();
    loaderRef.current = loader;
    return () => {
      loader.dispose();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const handleCancel = () => {
      loaderRef.current?.cancelPending();
      setChecking(false);
      setNotice('已取消选择，现有凭证与核对内容保持原样。');
    };
    input.addEventListener('cancel', handleCancel);
    return () => input.removeEventListener('cancel', handleCancel);
  }, []);

  /** 清空原生 input 的值，使再次选择同一个文件也能触发 change 事件 */
  const resetInputValue = useCallback(() => {
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  }, []);

  const handleFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      if (demoMode) return;
      const file = event.target.files?.[0] ?? null;
      const loader = loaderRef.current;
      if (!loader) return;
      resetInputValue();

      if (file === null) {
        loader.cancelPending();
        setChecking(false);
        setNotice('已取消选择，现有凭证与核对内容保持原样。');
        return;
      }

      const replacing = loader.getCurrent() !== null;
      setChecking(true);
      setError(null);
      setNotice(null);
      const outcome = await loader.select(file);
      if (loaderRef.current !== loader || !loader.isLatest(outcome.generation)) return;
      setChecking(false);
      if (outcome.status === 'cancelled') return;
      if (outcome.status === 'error') {
        setError(`${outcome.message} 现有凭证、字段确认与摘要已保留。`);
        setNotice(null);
        return;
      }
      setError(null);
      setNotice(
        replacing
          ? '凭证已替换。依赖原凭证的字段保留为待核对草稿，请重新核对依据。'
          : '凭证已在本地打开。请对照填写字段，并为每个字段选择填写依据。',
      );
      setPdfEmbedFailed(false);
      setSelected(outcome.evidence);
      onMaterialChange(outcome.evidence.material);
    },
    [demoMode, onMaterialChange, resetInputValue],
  );

  const handleRemove = useCallback(() => {
    loaderRef.current?.clear();
    setChecking(false);
    setSelected(null);
    setError(null);
    setNotice('凭证已移除。依赖它的字段保留为待核对草稿。');
    setPdfEmbedFailed(false);
    resetInputValue();
    onMaterialChange(null);
  }, [onMaterialChange, resetInputValue]);

  /**
   * 替换：清空 input 值后重新打开文件选择框。
   * 无论用户是否最终选中文件，现有预览都保持不变；选中新文件时走 handleFileChange
   * 的验证路径；验证成功前保留现有材料。
   */
  const handleReplace = useCallback(() => {
    resetInputValue();
    inputRef.current?.click();
  }, [resetInputValue]);

  const hasError = error !== null;

  return (
    <section
      aria-labelledby="evidence-heading"
      aria-busy={checking}
      className="mt-8 rounded-lg border border-slate-200 bg-white p-4 sm:p-5"
    >
      <h2
        id="evidence-heading"
        className="text-base font-semibold text-slate-900 sm:text-lg"
      >
        凭证本地预览
      </h2>

      <p id="evidence-hint" className="mt-2 text-sm leading-relaxed text-slate-600">
        支持 JPEG、PNG、WebP 图片与 PDF 文件，单个文件不超过 10 MiB。
        <br />
        <strong className="font-semibold text-slate-800">
          文件仅在浏览器本地预览，不会上传服务器。
        </strong>
      </p>
      {demoMode && (
        <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          当前正在试用合成示例。请切换到「整理本人交易」后选择自己的凭证。
        </p>
      )}

      {/* ---------- 原生文件选择控件 ---------- */}
      <div className="mt-4">
        <label
          htmlFor="evidence-file-input"
          className="block text-xs font-medium text-slate-700"
        >
          选择凭证文件
        </label>
        <input
          ref={inputRef}
          id="evidence-file-input"
          type="file"
          data-testid="evidence-file-input"
          disabled={demoMode}
          accept={EVIDENCE_ACCEPT}
          onClick={() => {
            loaderRef.current?.cancelPending();
            setChecking(false);
          }}
          onChange={handleFileChange}
          aria-describedby={hasError ? 'evidence-hint evidence-error' : 'evidence-hint'}
          aria-invalid={hasError || undefined}
          className="mt-1.5 block w-full max-w-full cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        />
      </div>

      {/* ---------- 错误提示（关联到文件选择区域） ---------- */}
      {hasError && (
        <p
          id="evidence-error"
          role="alert"
          className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm leading-relaxed text-red-800"
        >
          {error}
        </p>
      )}
      {checking && (
        <p role="status" data-testid="evidence-checking" className="mt-3 text-sm leading-relaxed text-slate-600">
          正在本地检查文件，原有凭证与核对内容暂时保留。你可以选择另一份文件。
        </p>
      )}
      {notice && (
        <p role="status" data-testid="evidence-notice" className="mt-3 text-sm leading-relaxed text-slate-600">
          {notice}
        </p>
      )}

      {/* ---------- 未选择文件时的空状态 ---------- */}
      {selected === null && (
        <p className="mt-4 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
          {demoMode ? '示例字段使用合成数据，不关联你的文件' : '选择图片或 PDF 凭证进行预览'}
        </p>
      )}

      {/* ---------- 已选择文件：预览 + 文件信息 ---------- */}
      {selected !== null && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* 预览区 */}
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            {selected.kind === 'image' ? (
              /* eslint-disable-next-line @next/next/no-img-element --
                 本地对象 URL 由浏览器直接提供给 <img>，无法用 next/image 优化 */
              <img
                src={selected.objectUrl}
                alt={`本地预览：${selected.file.name}`}
                className="mx-auto block max-h-[420px] w-auto max-w-full rounded object-contain"
              />
            ) : pdfEmbedFailed ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center rounded border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
                <p className="text-sm font-medium text-slate-700">
                  当前浏览器无法内嵌预览该 PDF
                </p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-500">
                  无法内嵌预览不等于文件损坏。本页只检查了 PDF 文件标识，
                  尚未解析文档内容；请用本地 PDF 阅读器核对是否能够完整打开。
                </p>
              </div>
            ) : (
              <iframe
                src={selected.objectUrl}
                title={`PDF 本地预览：${selected.file.name}`}
                className="h-[420px] w-full rounded border border-slate-200 bg-white"
                onError={() => setPdfEmbedFailed(true)}
              />
            )}

            {selected.kind === 'pdf' && !pdfEmbedFailed && (
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                部分浏览器不提供内嵌 PDF 查看器。若上方区域为空白，请改用本地 PDF
                阅读器打开该文件；页面仅检查 PDF 标识，并未验证文档是否完整。
              </p>
            )}
          </div>

          {/* 文件信息 */}
          <div className="flex flex-col rounded-md border border-slate-200 p-3">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-xs font-medium text-slate-500">文件名</dt>
                <dd className="mt-0.5 break-all text-slate-800">
                  {selected.file.name}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">类型</dt>
                <dd className="mt-0.5 text-slate-800">{selected.typeLabel}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">大小</dt>
                <dd className="mt-0.5 text-slate-800">
                  {formatFileSize(selected.file.size)}
                </dd>
              </div>
            </dl>

            <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-500">
              文件目前只保存在本页面的浏览器内存中。刷新或关闭页面后需要重新选择。
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="evidence-replace"
                onClick={handleReplace}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                替换文件
              </button>
              <button
                type="button"
                data-testid="evidence-remove"
                onClick={handleRemove}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                移除文件
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
