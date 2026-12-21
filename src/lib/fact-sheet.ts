import { canConfirmField } from '@/lib/field-provenance';
import { formatCents, parseCents } from '@/lib/payment-review';
import { transactionFields, type TransactionState } from '@/lib/transaction-state';
import { FIELD_LABELS, type ExtractedField, type ExtractionFieldKey } from '@/types/extraction';

/** 预览和文件共用这份最小数据。不要把交易对象、原始依据或 AI 摘要传给文件模板。 */
export type SheetRow = {
  key: ExtractionFieldKey;
  label: string;
  value: string;
  basis: string;
};

export type FactSheet = {
  facts: SheetRow[];
  memories: SheetRow[];
  gaps: string[];
  canExport: boolean;
  blockedReason: string | null;
};

// 订单号只用于本地匹配。逐项列出可展示字段，新增字段时必须重新判断是否可导出。
const supplements = {
  merchantName: '请对照订单页核对商家名称。',
  itemName: '请对照订单明细核对商品或服务名称。',
  transactionDate: '请对照交易记录核对交易日期。',
  amount: '金额待核对。请对照付款记录核对金额和币种。',
};
type SheetKey = keyof typeof supplements;

/** 仅接受整行金额。未标币种的手填数字不自行补上币种，也不推断其为整单实付。 */
function manualAmount(value: string): string | null {
  const match = /^(?:(CNY|RMB|人民币|¥|￥)\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s*(元)?$/i.exec(value);
  if (!match) return null;
  const cents = parseCents(match[2]);
  if (cents === null) return null;
  return [match[1], formatCents(cents), match[3]].filter(Boolean).join(' ');
}

function sheetRow(transaction: TransactionState, field: ExtractedField): SheetRow | null {
  const { key, basis, source } = field;
  const value = field.value?.trim();
  if (!field.confirmed || !value || !canConfirmField(field) || !basis) return null;

  if (basis.kind === 'text-field') {
    const material = transaction.paymentReview.materials.find(entry => entry.id === basis.materialId);
    return { key, label: FIELD_LABELS[key], value,
      basis: `${material?.transcript ? '图片转写' : '文本材料'} ${basis.materialNumber} · 版本 ${basis.materialVersion} · ${basis.method === 'rule' ? '由文本提取后本人确认' : '对照文本手填'}` };
  }
  if (basis.kind === 'text') {
    // transactionFields 已完成同订单、支付、币种及冲突校验。这里仅核实展示的引用与数值吻合。
    const { paymentReview } = transaction;
    const { decision } = paymentReview;
    if (key !== 'amount' || !paymentReview.target || paymentReview.deferred ||
        decision?.status !== 'confirmed') return null;
    const material = paymentReview.materials.find((entry) => entry.id === basis.materialId);
    if (!material?.assigned || material.removed || material.version !== basis.materialVersion) return null;
    const candidate = material.candidates.find((entry) => entry.id === basis.candidateId);
    if (!candidate || candidate.cents !== decision.cents || candidate.currency !== decision.currency ||
        !['CNY', 'USD', 'HKD', 'EUR', 'JPY'].includes(decision.currency)) return null;
    const method = basis.method === 'rule' ? '本地规则提取'
      : basis.range ? '人工核对录入' : '人工补充，未标注原句';
    return {
      key, label: '整单实付', value: `${value} ${decision.currency}`,
      basis: `${material.transcript ? '图片转写' : '文本材料'} ${material.number} · 版本 ${material.version} · ${method}`,
    };
  }

  if (source !== 'user') return null;
  const displayValue = key === 'amount' ? manualAmount(value) : value;
  if (!displayValue) return null;
  const row = { key, label: FIELD_LABELS[key], value: displayValue };
  if (basis.kind === 'memory') return { ...row, basis: '凭记忆填写，未关联凭证' };
  if (transaction.material?.id !== basis.materialId) return null;
  return { ...row, basis: `本地凭证 · 版本 ${transaction.evidenceVersion} · 对照${basis.fileKind === 'pdf' ? 'PDF' : '截图'}手填` };
}

function collectFactSheet(transaction: TransactionState): FactSheet {
  const facts: SheetRow[] = [];
  const memories: SheetRow[] = [];
  const gaps: string[] = [];

  const fields = transactionFields(transaction);
  for (const key of Object.keys(supplements) as SheetKey[]) {
    const field = fields.find((entry) => entry.key === key);
    const row = field && sheetRow(transaction, field);
    if (row && field?.basis?.kind !== 'memory') {
      facts.push(row);
      continue;
    }
    if (row) memories.push(row);
    if (key === 'amount' && transaction.paymentReview.target) {
      gaps.push('实付金额待核对。请核对同一笔支付的整单实付并确认。');
    } else if (key === 'amount' && row) {
      gaps.push('请补充付款记录，核对凭记忆填写的金额和币种。');
    } else {
      gaps.push(supplements[key]);
    }
  }

  const canExport = facts.length + memories.length > 0;
  return {
    facts, memories, gaps, canExport,
    blockedReason: canExport ? null : '请先核对并确认商家、商品或服务、交易日期、金额中的至少一项。先对照一份材料确认一项信息，或单独确认一项本人回忆。',
  };
}

/** 正式文件入口始终拒绝示例，不返回可误用于导出的示例行。 */
export function buildFactSheet(transaction: TransactionState): FactSheet {
  if (transaction.mode !== 'own') {
    return { facts: [], memories: [], gaps: [], canExport: false, blockedReason: '示例仅供体验。请新建本人交易后再导出。' };
  }
  return collectFactSheet(transaction);
}

/** 示例只读预览与本人单据使用同一投影；示例即使有行也不能正式导出。 */
export function buildFactSheetPreview(transaction: TransactionState): FactSheet {
  const sheet = collectFactSheet(transaction);
  return transaction.mode === 'own' ? sheet : {
    ...sheet, canExport: false, blockedReason: '合成示例仅供体验，不能下载、打印或发送。',
  };
}
