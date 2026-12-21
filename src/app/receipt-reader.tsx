'use client';

import { useEffect, useRef, useState } from 'react';
import { formatCents, parseTextMaterial } from '@/lib/payment-review';
import { textFieldSuggestions } from '@/lib/text-field-review';
import { BUTTON, PRIMARY } from './quick-intake';

type Draft = { text: string; original: string };

/** 候选来自当前可见的校对稿；这里只提示，不写入交易或确认任何字段。 */
function candidateHint(text: string) {
  if (!text.trim() || text.length > 20000) return '';
  const { identity, candidates } = parseTextMaterial('preview', 1, '', text);
  const merchant = textFieldSuggestions(text).find(item => item.key === 'merchantName');
  const totals = candidates.filter(c => c.meaning === 'paid-total');
  return [
    merchant && `店名：${merchant.value}`,
    identity.platform && `平台：${identity.platform.value}`,
    identity.orderId && `单号：${identity.orderId.value}`,
    totals.length > 0 && `实付：${totals.map(c => `${formatCents(c.cents)} ${c.currency ?? '币种待核对'}`).join('、')}`,
    !totals.length && /实付|实际支付/.test(text) && '未读清实付，请对照原图核对金额和币种。',
    ((!merchant && /^(?:店铺|商家|店名)/m.test(text)) ||
      (!identity.platform && /^(?:交易)?平台(?!余额)/m.test(text))) &&
      '如有遗漏，可在店铺或平台名称前补上冒号。',
  ].filter(Boolean).join('　');
}

/** 组件按本地文件 ID 挂载。成功的结果只是一份草稿，不会自动加入材料。 */
export default function ReceiptReader({ file, visible, blocked, onAdd }: {
  file: File;
  visible: boolean;
  blocked: boolean;
  onAdd: (text: string, corrected: boolean) => void;
}) {
  const task = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState('');
  const stop = () => {
    task.current?.abort();
    task.current = null;
    setProgress(null);
  };
  useEffect(() => {
    if (!visible && task.current) stop();
    return () => { task.current?.abort(); };
  }, [visible]);

  const start = async () => {
    if (task.current || !visible) return;
    const controller = new AbortController();
    task.current = controller;
    const { signal } = controller;
    setMessage('');
    setProgress(0);
    try {
      const { recognizeReceipt } = await import('@/lib/local-ocr');
      if (signal.aborted) return;
      const text = (await recognizeReceipt(file, signal, fraction => {
        if (!signal.aborted) setProgress(Math.max(0, Math.min(100, Math.round(100 * fraction))));
      })).trim();
      if (signal.aborted) return;
      if (!/[\p{L}\p{N}]/u.test(text)) {
        setMessage('没有读到清晰文字。可换一张清晰截图，或在下方对照手填。');
      } else {
        setDraft({ text, original: text });
      }
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof Error &&
        /^(没有读到文字|图片尺寸过大|识别超时|本机识别未完成|图片无法读取|此浏览器暂不能识别图片|图片处理失败)/.test(error.message)
        ? error.message : '识别工具加载失败，请重新加载后再试，也可以直接手填。');
    } finally {
      if (task.current === controller) stop();
    }
  };

  const hint = draft && candidateHint(draft.text);
  return <div className="min-w-0" aria-label="图片文字识别">
    {draft ? <>
      <label htmlFor="ocr-text" className="block font-semibold text-ocean-deep">对照图片，改一改读错的字</label>
      <p className="pz-hint mt-1">重点核对店名、平台、单号、小数点和币种。可删掉无关的个人信息。</p>
      <textarea id="ocr-text" data-testid="ocr-text" className="pz-narrative mt-2" rows={7}
        spellCheck={false} autoComplete="off" value={draft.text}
        onChange={event => setDraft({ ...draft, text: event.target.value })} />
      {draft.text.length > 20000
        ? <p role="alert" className="pz-warning">超过 20,000 字，请删减后再加入。</p>
        : <p data-testid="ocr-hint" className="pz-hint mt-2">{hint
          ? `待核对　${hint}` : '暂未读到明确的店名、订单号或实付。可以修正文字或对照手填。'}</p>}
      {blocked && <p role="status" className="pz-warning">请先保存或取消正在编辑的内容。</p>}
      <button type="button" className={`${PRIMARY} pz-main-action`} data-testid="ocr-add"
        disabled={!visible || blocked || !draft.text.trim() || draft.text.length > 20000}
        onClick={() => onAdd(draft.text, draft.text !== draft.original)}>加入材料，去核对</button>
      <p className="pz-hint mt-2">只加入校对后的文字，不会确认金额或自动归单。</p>
      <button type="button" className="pz-text-link" onClick={() => setDraft(null)}>舍弃这次转写</button>
    </> : progress !== null ? <>
      <p role="status" className="font-semibold text-ocean-deep">{progress ? `正在本机识别 ${progress}%` : '正在准备本机识别…'}</p>
      <progress aria-label="图片文字识别进度" max={100} value={progress || undefined} className="mt-3 block w-full accent-ocean-primary" />
      <button type="button" className={BUTTON + ' mt-3'} data-testid="ocr-cancel" onClick={stop}>取消识别</button>
    </> : <>
      <button type="button" className={`${PRIMARY} w-full`} data-testid="ocr-start" disabled={!visible} onClick={start}>
        {message ? '重新识别图片文字' : '识别图片文字'}
      </button>
      {message && <p role="status" data-testid="ocr-notice" className="pz-warning mt-2">{message}</p>}
      <p className="pz-hint mt-2">首次需加载识别工具，图片留在本机。识别后可修改文字，也可以直接手填。</p>
    </>}
  </div>;
}
