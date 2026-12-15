'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { TransactionMode } from '@/lib/transaction-state';

type Props = {
  mode: TransactionMode;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 只有用户确认替换工作时才重建交易，取消完全保留当前状态。 */
export default function TransactionReplaceDialog({ mode, onConfirm, onCancel }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLButtonElement>('button')?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
      if (event.key !== 'Tab' || dialog === null) return;
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [onCancel]);

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-ocean-deep/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="replace-work-heading"
        aria-describedby="replace-work-description"
        className="w-full max-w-lg rounded-2xl border border-ocean-border bg-ocean-pearl p-5 shadow-xl sm:p-6"
      >
        <h2 id="replace-work-heading" className="text-lg font-semibold text-ocean-deep">
          替换当前工作
        </h2>
        <p id="replace-work-description" className="mt-3 text-sm leading-relaxed text-slate-700">
          {mode === 'demo' ? '试用示例' : '新建本人交易'}将替换当前交易的凭证预览、字段与草稿、
          事实陈述、材料勾选、发送选择和整理摘要。尚未完成的旧请求也不会写入新交易。
          当前内容仅保存在本页内存中，替换后无法恢复。
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="field-action-button rounded-md border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="field-action-button rounded-md bg-ocean-primary px-4 py-2 text-sm font-semibold text-white hover:bg-ocean-primary-hover"
          >
            确认替换
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
