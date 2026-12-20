export type BuyerScenario = 'refund' | 'delivery' | 'quality' | 'payment' | 'general';
export type GuidanceAction = 'text' | 'file' | 'memory' | 'payment' | 'refund' | 'result';
export type GuidancePaymentContext = {
  /** 实际保留的文字材料数量；不代表这些材料已核验或属于同一单。 */
  materials: number;
  hasConflict: boolean;
  hasPaymentTarget: boolean;
  blockingGaps: string[];
};
export const BUYER_SCENARIOS: { key: BuyerScenario; label: string }[] = [
  { key: 'refund', label: '退款未到账' },
  { key: 'delivery', label: '还没收到货' },
  { key: 'quality', label: '商品有问题' },
  { key: 'payment', label: '金额不一致' },
  { key: 'general', label: '其他问题' },
];

/** 仅寻找可能相关的方向。多项均保留，不以第一项替用户认定唯一问题。 */
export function detectBuyerScenarios(narrative: string): BuyerScenario[] {
  const matches: BuyerScenario[] = [];
  if (/退款|退钱|退\s*\d|(?:款|钱).{0,12}(?:到|入)账/.test(narrative)) matches.push('refund');
  if (/快递|物流|包裹|发货|收货|(?:没|未|还没)收到货/.test(narrative)) matches.push('delivery');
  if (/质量|损坏|坏了|破损|瑕疵|故障|无法使用|不能用|不能开机|不工作/.test(narrative)) matches.push('quality');
  if (/(?:实付|付款|支付|扣款|金额|价钱|价格).{0,20}(?:不一致|不同|不对|不符|多扣|重复|少扣|差|两笔)|(?:不一致|不同|多扣|重复扣).{0,12}(?:实付|付款|支付|扣款|金额)|金额不一致/.test(narrative)) matches.push('payment');
  return matches.length ? matches : ['general'];
}

export type BuyerScenarioGuidance = {
  scenario: BuyerScenario;
  suggestion: string;
  reason: string;
  preparation: string;
  primary: { label: string; action: GuidanceAction };
  contextNote?: string;
};

/** 所有文案来自固定本机词表，不把口述数字、文件名或推测写为交易事实。 */
export function scenarioGuidance(
  scenario: BuyerScenario,
  context?: GuidancePaymentContext,
): BuyerScenarioGuidance {
  if (scenario === 'refund') return {
    scenario,
    suggestion: '先看退款详情页，核对处理状态和时间。',
    reason: '客服承诺、退款申请和账户入账是不同阶段，可以分别向客服询问。',
    preparation: '找一下退款详情中的申请时间、当前状态和预计处理时间；若显示已退，再对照账户记录。暂时没有材料也能先记回忆。',
    primary: { label: context?.materials ? '查看退款记录与原文' : '粘贴退款详情原文', action: context?.materials ? 'refund' : 'text' },
    contextNote: context?.materials ? `本页已保留 ${context.materials} 份文字材料；是否包含退款详情、是否属于同一单，仍需对照。` : undefined,
  };
  if (scenario === 'delivery') return {
    scenario,
    suggestion: '先看这笔订单的物流详情，核对最新状态和时间。',
    reason: '未收到货和退款未到账是不同问题。先确认发货、运输或签收显示，再询问下一步。',
    preparation: '保留订单的约定发货信息和物流最新一条记录；显示签收但没拿到时，可向客服询问签收位置和核查方式。',
    primary: { label: '粘贴订单或物流原文', action: 'text' },
  };
  if (scenario === 'quality') return {
    scenario,
    suggestion: '先留一份能看清商品问题的照片。',
    reason: '记录具体哪里有问题、何时发现，再向客服说明希望检查或处理什么。',
    preparation: '选一张商品问题截图或照片作对照，也可贴商品与售后说明。图片仅在本机预览，需要你手填核对，不会自动识图。',
    primary: { label: '选问题照片作对照', action: 'file' },
  };
  if (scenario === 'payment') {
    const materialCount = Math.max(0, context?.materials ?? 0);
    const canOpen = !!context?.hasPaymentTarget;
    const hasGap = !!context?.blockingGaps.length;
    return {
      scenario,
      suggestion: context?.hasConflict ? '把两份实付记录放在一起，分别对照原句。' : '对照订单实付和支付记录，先确认是不是同一笔付款。',
      reason: '商品总额、优惠、分渠道扣款和整单实付含义不同；出现差异不等于多扣款。',
      preparation: '需要订单详情与对应支付记录。核对平台、完整订单号、支付时间、流水和币种后，再决定材料是否同单；归入后仍要另行确认实付。',
      primary: {
        label: canOpen ? (hasGap ? '查看金额记录与缺口' : '去核对实付记录') : (materialCount ? '补一份对应支付记录' : '粘贴订单或支付原文'),
        action: canOpen ? 'payment' : 'text',
      },
      contextNote: materialCount
        ? `已保留 ${materialCount} 份文字材料，尚不代表都已核验。${hasGap ? '支付比较仍有缺口，当前不能选择金额。' : context?.hasConflict ? '当前有实付冲突，可先不选金额。' : '还需逐项对照订单和支付依据。'}`
        : '还没有保留的文字材料，可以先加订单详情，再补对应支付记录。',
    };
  }
  return {
    scenario: 'general',
    suggestion: '先确定你最想请客服解决的一个问题。',
    reason: '可以只获取建议，也可以对照一份订单，先确认店名或商品，无需一次准备齐所有材料。',
    preparation: '若暂时不确定，先问客服需要哪些信息；愿意继续时，可以贴原文、选图片对照，或单独记录本人回忆。',
    primary: { label: '粘贴一份订单原文', action: 'text' },
  };
}

/** 保留旧调用契约；这只是建议，不会修改交易事实或用户原话。 */
export function buyerGuidance(narrative: string): { suggestion: string; reason: string } | null {
  if (!narrative.trim()) return null;
  const guidance = scenarioGuidance(detectBuyerScenarios(narrative)[0]);
  return { suggestion: guidance.suggestion, reason: guidance.reason };
}
