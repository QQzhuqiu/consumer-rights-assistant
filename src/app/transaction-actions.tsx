'use client';

import type { TransactionMode } from '@/lib/transaction-state';

type Props = {
  mode: TransactionMode;
  onNewTransaction: () => void;
  onTryDemo: () => void;
};

export default function TransactionActions({ mode, onNewTransaction, onTryDemo }: Props) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-ocean-border bg-ocean-pearl px-3 py-3 text-sm">
      <p data-testid="transaction-mode" className="mr-auto font-semibold text-ocean-deep">
        {mode === 'demo' ? '示例交易 · 合成数据，仅供试用' : '本人交易 · 本地整理'}
      </p>
      <button
        type="button"
        data-testid="new-transaction"
        onClick={onNewTransaction}
        className="field-action-button rounded-md border border-ocean-border bg-white px-3 py-2 text-sm font-medium text-ocean-deep hover:bg-ocean-soft"
      >
        新建交易
      </button>
      <button
        type="button"
        data-testid="try-demo"
        onClick={onTryDemo}
        className="field-action-button rounded-md border border-ocean-border bg-white px-3 py-2 text-sm font-medium text-ocean-deep hover:bg-ocean-soft"
      >
        试用示例
      </button>
    </div>
  );
}
