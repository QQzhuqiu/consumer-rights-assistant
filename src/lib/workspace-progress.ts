import { hasTransactionContent, type TransactionState } from '@/lib/transaction-state';

/** Navigation and appearance are not buyer work. Unsaved editors report content separately. */
export function hasBuyerProgress(transaction: TransactionState, drafts: readonly boolean[]): boolean {
  return transaction.mode === 'own' && (hasTransactionContent(transaction) || drafts.some(Boolean));
}
