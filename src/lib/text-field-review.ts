import type { ExtractedField, ExtractionFieldKey, FieldBasis } from '@/types/extraction';
import type { PaymentReviewState, TextMaterial } from '@/types/payment-review';

export type TextFactKey = 'merchantName' | 'itemName' | 'transactionDate';
export type TextSuggestion = { key: TextFactKey; value: string; start: number; end: number; quote: string };
const labels: Record<TextFactKey, RegExp> = {
  merchantName: /^(?:商家名称|商家|店铺名称|店铺|店名|卖家)\s*[:：]\s*(.+)$/,
  itemName: /^(?:商品名称|商品\/服务名称|商品|服务|品名)\s*[:：]\s*(.+)$/,
  transactionDate: /^(?:交易日期|下单时间|下单日期|支付完成(?:时间)?|支付时间|付款时间)\s*[:：]?\s*(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)(?:[ T].*)?$/,
};
/** 只给出有语义边界的候选。不从叙述或不相关原句任意挂靠。 */
export function textFieldSuggestions(text: string): TextSuggestion[] {
  const result: TextSuggestion[] = [];
  const firstLine = text.split(/\r?\n/)[0];
  const cells = firstLine.split(/[｜|]/).map(s => s.trim());
  for (const match of text.matchAll(/[^｜|\n\r；;]+/g)) {
    let quote = match[0].trim();
    // 同一行相邻标签是字段边界。保留商品颜色、容量、型号、件数等规格，
    // 但不把后面的订单、付款、地址等栏位当作店名或商品的一部分。
    const nextLabel = /[\s，,]+(?=(?:商家(?:名称)?|店铺(?:名称)?|店名|商品(?:名称)?|服务|品名|交易日期|下单(?:时间|日期)|支付(?:完成(?:时间)?|时间|流水(?:号)?|单号)|付款时间|订单(?:号|编号)|整单实付(?:总额)?|实付(?:金额|总额)?|实际支付|金额|退款(?:申请|到账)?|申请退款|平台|币种|收货地址|收件人|姓名|手机号|电话)\s*[:：]?\s*)/.exec(quote);
    if (nextLabel) quote = quote.slice(0, nextLabel.index).trim();
    const start = match.index + match[0].indexOf(quote);
    for (const key of Object.keys(labels) as TextFactKey[]) {
      const explicit = labels[key].exec(quote);
      let value = explicit?.[1]?.trim();
      // 无标签仅支持首行明确店铺词尾，以及其后单独的商品栏。
      if (!value && key === 'merchantName' && cells.length >= 2 && quote === cells[1] &&
        /(?:旗舰店|专营店|官方店|书局|商店|店铺|商行|门店)$/.test(quote)) value = quote;
      if (!value && key === 'itemName' && cells.length === 3 && quote === cells[2] &&
        /(?:旗舰店|专营店|官方店|书局|商店|店铺|商行|门店)$/.test(cells[1]) &&
        !/订单|支付|退款|实付|流水/.test(quote)) value = quote;
      if (value && !(key === 'merchantName' && /订单|流水|实付|退款|\d(?:\.\d+)?\s*元/.test(value))) {
        result.push({ key, value, start, end: start + quote.length, quote });
      }
    }
  }
  return result;
}

export function canUseTextMaterial(state: PaymentReviewState, material: TextMaterial): boolean {
  if (material.removed || material.identityIssues.length > 0) return false;
  return state.target ? material.assigned : state.standaloneMaterialId
    ? state.standaloneMaterialId === material.id : state.materials.filter(m => !m.removed).length === 1;
}

export function textBasisValid(field: ExtractedField, state: PaymentReviewState): boolean {
  const b = field.basis;
  if (b?.kind !== 'text-field') return true;
  const material = state.materials.find(m => m.id === b.materialId);
  if (!material || b.status !== 'current' || b.materialVersion !== material.version || !canUseTextMaterial(state, material)) return false;
  if (b.range.start < 0 || b.range.end > material.text.length || b.range.end <= b.range.start ||
    material.text.slice(b.range.start, b.range.end) !== b.quote) return false;
  return textFieldSuggestions(material.text).some(s =>
    s.key === field.key && s.start === b.range.start && s.end === b.range.end &&
    (s.value === field.value || (b.method === 'manual' && !!field.value?.trim() && s.value.includes(field.value.trim()))));
}

export function makeTextField(
  fields: ExtractedField[], material: TextMaterial, suggestion: TextSuggestion,
  value = suggestion.value, method: 'rule' | 'manual' = 'rule',
): ExtractedField[] {
  const basis: FieldBasis = {
    kind: 'text-field', materialId: material.id, materialNumber: material.number,
    ...(material.transcript && { fromTranscript: true }),
    materialVersion: material.version, range: { start: suggestion.start, end: suggestion.end },
    quote: suggestion.quote, method, status: 'current',
  };
  return fields.map(f => f.key === suggestion.key
    ? { ...f, value: value.trim(), source: method === 'rule' ? 'rule' : 'user', basis, confirmed: true, confidence: 'unknown' }
    : f);
}

export function validTextFactKey(key: ExtractionFieldKey): key is TextFactKey {
  return ['merchantName', 'itemName', 'transactionDate'].includes(key);
}
