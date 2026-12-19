/** 只根据用户自述推荐一份材料；绝不产生交易事实。 */
export function buyerGuidance(narrative: string): { suggestion: string; reason: string } | null {
  if (!narrative.trim()) return null;
  if (/退款|退钱|退\s*\d|(?:款|钱).*到账/.test(narrative)) return {
    suggestion: '先看退款详情页，核对处理状态和时间。',
    reason: '你提到了退款进展；承诺、申请和实际到账需要分别对照，口述金额尚未核对。',
  };
  if (/快递|物流|包裹|发货|收货|没收到货/.test(narrative)) return {
    suggestion: '先看这笔订单的物流详情，核对最新状态和时间。',
    reason: '你提到了收货或物流情况；没有把未收货解释为退款未到账。',
  };
  if (/质量|损坏|坏了|无法|不能用/.test(narrative)) return {
    suggestion: '先留一份能看清商品问题的照片。',
    reason: '你提到了使用或质量问题，先记录可见情况，再按需要补订单。',
  };
  return {
    suggestion: '先补一份与你这次消费有关的订单详情，确认店名或商品即可。',
    reason: '目前只有你的陈述，先对照一项信息，无需一次准备全部材料。',
  };
}
