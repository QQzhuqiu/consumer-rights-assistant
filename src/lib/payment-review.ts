import type { ExtractedField } from '@/types/extraction';
import {
  IDENTITY_LABELS,
  type AssignmentAssessment,
  type CandidateRef,
  type ComparedCandidate,
  type IdentityKey,
  type IdentityIssue,
  type IdentityValue,
  type PaymentAction,
  type PaymentCandidate,
  type PaymentComparison,
  type PaymentIdentity,
  type PaymentReviewState,
  type TextMaterial,
  type TextMaterialVersion,
  type TextRange,
} from '@/types/payment-review';

const identityKeys: IdentityKey[] = ['platform', 'orderId', 'paymentId', 'paidAt', 'currency'];
const comparisonIdentityKeys: IdentityKey[] = ['paymentId', 'paidAt', 'currency'];

export function createPaymentReviewState(): PaymentReviewState {
  return { materials: [], target: null, decision: null, deferred: false, decisionRevision: 0, notice: '' };
}

/** 十进制文本按分精确解析，不经过浮点金额乘法。 */
export function parseCents(value: string): number | null {
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (match === null) return null;
  const cents = BigInt(match[1].replace(/,/g, '')) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0');
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) return '';
  const absolute = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

function ruleValue(text: string, pattern: RegExp, complete?: boolean): IdentityValue | undefined {
  const match = pattern.exec(text);
  if (match === null) return undefined;
  const captured = match[1].trim();
  const captureOffset = match[0].lastIndexOf(match[1]);
  const leadingSpace = match[1].length - match[1].trimStart().length;
  return {
    value: captured,
    origin: 'rule',
    range: { start: match.index + captureOffset + leadingSpace, end: match.index + captureOffset + leadingSpace + captured.length },
    ...(complete === undefined ? {} : { complete }),
  };
}

function currencyValue(text: string): IdentityValue | undefined {
  const entry = ruleValue(text, /(?:^|[\n\r｜|；;])\s*(?:币种\s*[:：]?\s*)?(人民币|美元|港币|欧元|日元|CNY|RMB|USD|HKD|EUR|JPY)\s*(?=$|[\n\r｜|；;])/i);
  return entry ? { ...entry, value: normalizeCurrency(entry.value) } : undefined;
}

function normalizeCurrency(value: string): string {
  const upper = value.trim().toUpperCase();
  const names: Record<string, string> = {
    人民币: 'CNY', RMB: 'CNY', CNY: 'CNY', 美元: 'USD', USD: 'USD',
    港币: 'HKD', HKD: 'HKD', 欧元: 'EUR', EUR: 'EUR', 日元: 'JPY', JPY: 'JPY',
  };
  return names[upper] ?? upper;
}

/** 无平台标签时仅接受带明确平台词尾的首栏，不能把普通店名当成交易平台。 */
function firstColumnPlatform(text: string): IdentityValue | undefined {
  return ruleValue(text, /^[ \t]*([^\s｜|:：，,;；]+(?:集市|商城|平台))[ \t]*[｜|]/);
}

function extractIdentity(text: string): PaymentIdentity {
  const identity: PaymentIdentity = {};
  identity.platform = ruleValue(text, /(?:^|[\n\r｜|])\s*(?:交易平台|平台)(?:\s*[:：]\s*|\s+)([^\n\r｜|，,;；]+)/)
    ?? firstColumnPlatform(text);
  const order = ruleValue(text, /(?:订单号|订单编号)\s*[:：]?\s*([A-Za-z0-9*][A-Za-z0-9*_-]{3,})/, true);
  if (order && /\*/.test(order.value)) order.complete = false;
  const tail = ruleValue(text, /(?:订单(?:号)?尾号|尾号)\s*[:：]?\s*([A-Za-z0-9*_-]+)/, false);
  identity.orderId = order ?? tail;
  identity.paymentId = ruleValue(text, /(?:支付流水(?:号)?|支付单号|交易流水(?:号)?)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,})/);
  identity.paidAt = ruleValue(text, /(?:支付完成(?:时间)?|支付时间|付款时间)\s*[:：]?\s*(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)/);
  identity.currency = currencyValue(text);
  return Object.fromEntries(Object.entries(identity).filter(([, value]) => value !== undefined));
}

function allRuleValues(text: string, pattern: RegExp, complete?: boolean): IdentityValue[] {
  const values: IdentityValue[] = [];
  for (const match of text.matchAll(pattern)) {
    const captured = match[1].trim();
    const offset = match[0].lastIndexOf(match[1]);
    const leadingSpace = match[1].length - match[1].trimStart().length;
    const start = match.index + offset + leadingSpace;
    values.push({
      value: captured, origin: 'rule', range: { start, end: start + captured.length },
      ...(complete === undefined ? {} : { complete: complete && !captured.includes('*') }),
    });
  }
  return values;
}

function extractIdentityIssues(text: string, identity: PaymentIdentity): IdentityIssue[] {
  const platforms = allRuleValues(
    text, /(?:^|[\n\r｜|])\s*(?:交易平台|平台)(?:\s*[:：]\s*|\s+)([^\n\r｜|，,;；]+)/g,
  );
  const firstPlatform = firstColumnPlatform(text);
  if (firstPlatform) platforms.push(firstPlatform);
  // 只把明确币种栏/独立分段当作身份；自由说明中出现“美元”等不构成身份矛盾。
  const currencyValues = allRuleValues(text,
    /(?:^|[\n\r｜|；;])\s*(?:币种\s*[:：]?\s*)?(人民币|美元|港币|欧元|日元|CNY|RMB|USD|HKD|EUR|JPY)\s*(?=$|[\n\r｜|；;])/gi,
  ).map((entry) => ({ ...entry, value: normalizeCurrency(entry.value) }));
  const values: Record<IdentityKey, IdentityValue[]> = {
    platform: platforms,
    orderId: allRuleValues(text, /(?:订单号|订单编号)\s*[:：]?\s*([A-Za-z0-9*][A-Za-z0-9*_-]{3,})/g, true),
    paymentId: allRuleValues(text, /(?:支付流水(?:号)?|支付单号|交易流水(?:号)?)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,})/g),
    paidAt: allRuleValues(text, /(?:支付完成(?:时间)?|支付时间|付款时间)\s*[:：]?\s*(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)/g),
    currency: currencyValues,
  };
  return identityKeys.flatMap((key) => {
    const entries = values[key];
    const unique = new Set(entries.map((entry) => canonical(key, entry.value)));
    if (unique.size <= 1) return [];
    // 第一候选仅供用户看见；issue 未解决时所有消费入口都会阻断。
    if (!identity[key] && entries[0]) identity[key] = entries[0];
    return [{
      key, message: `同一材料出现多个不同的${IDENTITY_LABELS[key]}，需人工明确修正。`,
      values: entries,
    }];
  });
}

function sentenceRange(text: string, index: number, end: number): TextRange {
  const separators = /[\n\r｜|；;。]/;
  let start = index;
  while (start > 0 && !separators.test(text[start - 1])) start--;
  let finish = end;
  while (finish < text.length && !separators.test(text[finish])) finish++;
  while (start < finish && /\s/.test(text[start])) start++;
  while (finish > start && /\s/.test(text[finish - 1])) finish--;
  return { start, end: finish };
}

function extractCandidates(text: string, identity: PaymentIdentity): PaymentCandidate[] {
  const candidates: PaymentCandidate[] = [];
  // 使用每一次 match 的 index，不用 indexOf(金额) 找第一个重复数字。
  // 完整读取数字串后由 parseCents 校验；不把 2?6、1,29 或多余小数点截成一个有效前缀。
  const pattern = /(整单实付总额|整单实付|订单实付(?:总额|金额)?|实付总额|实付金额|(?<![\p{L}\p{N}])(?:本单)?实付|实际支付(?:金额)?|商品总额|商品金额|商品合计|店铺券抵扣|优惠券抵扣|优惠抵扣|优惠金额|(?:微信|支付宝|平台余额|余额|银行卡|信用卡|储蓄卡)支付|平台余额|退款申请(?:金额)?|申请退款(?:金额)?|退款到账(?:金额)?|已退款(?:金额)?|到账退款(?:金额)?)\s*[:：]?\s*[¥￥$]?\s*([\d,.]+)(?:[ \t]*(元|人民币|CNY|RMB|美元|USD|港币|HKD|欧元|EUR|日元|JPY))?(?=$|[\n\r｜|；;，。()（）]|[ \t]+(?![ \t\d.?,*？×…]))/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const cents = parseCents(match[2]);
    if (cents === null) continue;
    const label = match[1];
    // 单独的账户余额不是支付金额，只有明确的支付记录才采纳这个简写。
    if (label === '平台余额' && !/支付记录[：:]\s*$/.test(text.slice(0, match.index))) continue;
    const meaning = /退款申请|申请退款/.test(label) ? 'refund-request'
      : /退款到账|已退款|到账退款/.test(label) ? 'refund-received'
      : /商品/.test(label) ? 'goods-total'
      : /抵扣|优惠/.test(label) ? 'discount'
      : label === '平台余额' || /^(微信|支付宝|平台余额|余额|银行卡|信用卡|储蓄卡)支付$/.test(label) ? 'channel'
      : 'paid-total';
    const amountOffset = match[0].indexOf(match[2], label.length);
    const start = match.index + amountOffset;
    const end = start + match[2].length;
    const unit = match[3];
    const currency = unit && unit !== '元' ? normalizeCurrency(unit)
      : identity.currency?.value ?? (unit === '元' ? 'CNY' : null);
    candidates.push({
      id: `amount-${candidates.length + 1}`,
      meaning,
      cents,
      currency,
      origin: 'rule',
      range: { start, end },
      sentenceRange: sentenceRange(text, match.index, match.index + match[0].length),
      label,
    });
  }
  return candidates;
}

export function parseTextMaterial(
  id: string, number: number, title: string, text: string, version = 1,
): TextMaterial {
  const identity = extractIdentity(text);
  const identityIssues = extractIdentityIssues(text, identity);
  return {
    id, number, title: title.trim() || `文本材料 ${number}`, text, version,
    identity, identityIssues, candidates: extractCandidates(text, identity),
    assigned: false, removed: false, history: [],
  };
}

function value(identity: PaymentIdentity, key: IdentityKey): string | null {
  const entry = identity[key];
  return entry?.value.trim() || null;
}

function canonical(key: IdentityKey, entry: string): string {
  if (key === 'currency') return normalizeCurrency(entry);
  if (key === 'paidAt') {
    const normalized = entry.replace(/[年/月]/g, '-').replace(/日/g, '').replace('T', ' ').replace(/\s+/g, ' ').trim();
    const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(normalized);
    if (!parts) return normalized;
    return `${parts[1]}-${parts[2].padStart(2, '0')}-${parts[3].padStart(2, '0')}${
      parts[4] === undefined ? '' : ` ${parts[4].padStart(2, '0')}:${parts[5]}:${parts[6] ?? '00'}`
    }`;
  }
  return entry.trim();
}

function currentMaterial(state: PaymentReviewState, id: string): TextMaterial | undefined {
  return state.materials.find((material) => material.id === id && !material.removed);
}

export function assessMaterialAssignment(state: PaymentReviewState, id: string): AssignmentAssessment {
  const material = currentMaterial(state, id);
  if (!material || !state.target) {
    return { status: 'unknown', reasons: [], gaps: ['请先指定当前订单，并核对待归入材料。'] };
  }
  const target = state.target.identity;
  const reasons: string[] = [];
  const gaps: string[] = [];
  if (material.identityIssues.length > 0) {
    return { status: 'contradiction', reasons: material.identityIssues.map((issue) => issue.message), gaps };
  }
  for (const identity of [target, material.identity]) {
    if (!value(identity, 'platform')) gaps.push('需要核对平台。');
    if (!value(identity, 'orderId') || identity.orderId?.complete !== true) gaps.push('需要带标签的完整订单号，尾号不足以确认归属。');
  }
  const targetOrder = value(target, 'orderId');
  const materialOrder = value(material.identity, 'orderId');
  if (targetOrder && materialOrder && target.orderId?.complete && material.identity.orderId?.complete && targetOrder !== materialOrder) {
    return { status: 'different-order', reasons: ['完整订单号不同，不能因同店、同款或同金额归入。'], gaps };
  }
  for (const key of identityKeys) {
    const left = value(target, key);
    const right = value(material.identity, key);
    if (left && right && canonical(key, left) !== canonical(key, right)) {
      return { status: 'contradiction', reasons: [`${IDENTITY_LABELS[key]}存在矛盾，需要先核对。`], gaps };
    }
  }
  if (gaps.length > 0) return { status: 'unknown', reasons, gaps: [...new Set(gaps)] };
  reasons.push('平台一致，带标签的完整订单号完全一致。');
  for (const key of comparisonIdentityKeys) {
    const left = value(target, key);
    const right = value(material.identity, key);
    if (left && right) reasons.push(`${IDENTITY_LABELS[key]}一致。`);
    else gaps.push(`归入只确认订单归属；比较实付前仍需核对${IDENTITY_LABELS[key]}。`);
  }
  const oldTotals = comparePaymentReview(state).totals;
  const pendingTotals = material.candidates.filter((candidate) => candidate.meaning === 'paid-total');
  const difference = oldTotals.length && pendingTotals.length
    ? Math.abs(oldTotals[0].cents - pendingTotals[0].cents)
    : 0;
  return {
    status: 'match', reasons, gaps,
    ...(difference > 0 ? { totalDifferenceCents: difference } : {}),
  };
}

/**
 * 就地同单确认的只读预评估。无目标时只在临时状态建立第一份；
 * 失败不能留下半个当前订单，有目标时不能借此替换目标或其他归属。
 */
export function assessMaterialPair(
  state: PaymentReviewState, baseMaterialId: string, materialId: string,
): AssignmentAssessment {
  const base = currentMaterial(state, baseMaterialId);
  const material = currentMaterial(state, materialId);
  if (!base || !material || base.id === material.id) {
    return { status: 'unknown', reasons: [], gaps: ['请明确选择两份仍保留的不同材料。'] };
  }
  if (base.identityIssues.length > 0) {
    return { status: 'contradiction', reasons: base.identityIssues.map(issue => issue.message), gaps: [] };
  }
  if (state.target) {
    if (!base.assigned || !comparableOrder(state.target.identity, base.identity)) {
      return { status: 'unknown', reasons: [], gaps: ['第一份材料未支持当前订单，请先核对它的归属。'] };
    }
    return assessMaterialAssignment(state, materialId);
  }
  if (state.standaloneMaterialId && state.standaloneMaterialId !== base.id) {
    return { status: 'unknown', reasons: [], gaps: ['请以当前单独整理的那份材料为准；切换范围需另行明确操作。'] };
  }
  const preview = paymentReducer(state, { type: 'establish-target', materialId: base.id });
  if (!preview.target) {
    return { status: 'unknown', reasons: [], gaps: [preview.notice || '请先核对第一份材料的平台和完整订单号。'] };
  }
  return assessMaterialAssignment(preview, materialId);
}

function comparableOrder(target: PaymentIdentity, material: PaymentIdentity): boolean {
  return !!value(target, 'platform') && !!value(target, 'orderId') &&
    target.orderId?.complete === true && material.orderId?.complete === true &&
    identityKeys.every(key => {
      const left = value(target, key);
      const right = value(material, key);
      // 订单身份必须完整；支付线索的缺口不冒充同次支付，
      // 仍由 comparableMaterial 阻止实付比较。
      if (key === 'platform' || key === 'orderId') return !!left && !!right && canonical(key, left) === canonical(key, right);
      return !left || !right || canonical(key, left) === canonical(key, right);
    });
}

function comparableMaterial(state: PaymentReviewState, material: TextMaterial): { eligible: boolean; gaps: string[] } {
  if (!state.target || !material.assigned || material.removed) return { eligible: false, gaps: [] };
  const gaps: string[] = [];
  const target = state.target.identity;
  gaps.push(...material.identityIssues.map((issue) => `材料 ${material.number}：${issue.message}`));
  for (const key of identityKeys) {
    const left = value(target, key);
    const right = value(material.identity, key);
    if (!left || !right) gaps.push(`材料 ${material.number}：需要核对${IDENTITY_LABELS[key]}。`);
    else if (canonical(key, left) !== canonical(key, right)) gaps.push(`材料 ${material.number}：${IDENTITY_LABELS[key]}与当前订单矛盾。`);
  }
  if (target.orderId?.complete !== true || material.identity.orderId?.complete !== true) {
    gaps.push(`材料 ${material.number}：订单号尚不完整。`);
  }
  return { eligible: gaps.length === 0, gaps };
}

export function comparePaymentReview(state: PaymentReviewState): PaymentComparison {
  const totals: ComparedCandidate[] = [];
  const channels: ComparedCandidate[] = [];
  const otherAmounts: ComparedCandidate[] = [];
  const gaps: string[] = [];
  const blockingGaps: string[] = [];
  for (const material of state.materials) {
    if (!material.assigned || material.removed) continue;
    const comparison = comparableMaterial(state, material);
    gaps.push(...comparison.gaps);
    if (material.candidates.some((candidate) => candidate.meaning === 'paid-total' || candidate.meaning === 'unknown')) {
      blockingGaps.push(...comparison.gaps);
    }
    for (const candidate of material.candidates) {
      const item: ComparedCandidate = {
        ...candidate,
        ref: { materialId: material.id, version: material.version, candidateId: candidate.id },
        materialNumber: material.number, materialTitle: material.title, text: material.text,
      };
      if (candidate.meaning === 'unknown') {
        const gap = `材料 ${material.number}：金额含义尚未核对。`;
        gaps.push(gap);
        blockingGaps.push(gap);
      }
      if (candidate.meaning !== 'paid-total' && candidate.meaning !== 'channel') {
        otherAmounts.push(item);
        continue;
      }
      if (!comparison.eligible) continue;
      const targetCurrency = value(state.target!.identity, 'currency');
      if (!candidate.currency || normalizeCurrency(candidate.currency) !== normalizeCurrency(targetCurrency ?? '')) {
        const gap = `材料 ${material.number}：候选金额币种缺失或矛盾。`;
        gaps.push(gap);
        if (candidate.meaning === 'paid-total') blockingGaps.push(gap);
        continue;
      }
      if (candidate.meaning === 'paid-total') totals.push(item);
      else channels.push(item);
    }
  }
  const distinct = [...new Set(totals.map((candidate) => candidate.cents))];
  const grouped = new Map<string, { materialId: string; materialNumber: number; totalCents: number }>();
  const overflowedChannelMaterials = new Set<string>();
  for (const candidate of channels) {
    if (overflowedChannelMaterials.has(candidate.ref.materialId)) continue;
    const group = grouped.get(candidate.ref.materialId) ?? {
      materialId: candidate.ref.materialId, materialNumber: candidate.materialNumber, totalCents: 0,
    };
    const sum = BigInt(group.totalCents) + BigInt(candidate.cents);
    if (sum > BigInt(Number.MAX_SAFE_INTEGER)) {
      gaps.push(`材料 ${candidate.materialNumber}：渠道分项合计超出精确金额范围，需要人工核对。`);
      grouped.delete(candidate.ref.materialId);
      overflowedChannelMaterials.add(candidate.ref.materialId);
      continue;
    }
    group.totalCents = Number(sum);
    grouped.set(candidate.ref.materialId, group);
  }
  const channelGroups = [...grouped.values()].map((group) => ({
    ...group, matchesTotal: distinct.length === 0 ? null : distinct.includes(group.totalCents),
  }));
  // 不把两份可能重复的支付明细累计成另一笔支付；每份材料单独保留算术结果。
  const channelTotalCents = channelGroups.length === 1 ? channelGroups[0].totalCents : null;
  if (channelGroups.length > 1) gaps.push('多份材料中的渠道分项可能重复，按每份明细独立核对，不跨材料累加。');
  return {
    totals, channels, otherAmounts,
    conflict: distinct.length > 1,
    differenceCents: distinct.length > 1 ? Math.max(...distinct) - Math.min(...distinct) : null,
    gaps: [...new Set(gaps)],
    blockingGaps: [...new Set(blockingGaps)],
    channelGroups,
    channelTotalCents,
    channelMatchesTotal: channelTotalCents === null || distinct.length === 0
      ? null : distinct.includes(channelTotalCents),
  };
}

function sameRef(left: CandidateRef, right: CandidateRef): boolean {
  return left.materialId === right.materialId && left.version === right.version && left.candidateId === right.candidateId;
}

function invalidateDecision(state: PaymentReviewState, reason: string): PaymentReviewState {
  if (!state.decision || state.decision.status === 'invalidated') return state;
  return {
    ...state, decisionRevision: state.decisionRevision + 1,
    decision: { ...state.decision, status: 'invalidated', invalidatedReason: reason },
  };
}

function revisionSnapshot(material: TextMaterial): TextMaterialVersion {
  return {
    ...(material.transcript && { transcript: material.transcript }),
    version: material.version, title: material.title, text: material.text,
    identity: structuredClone(material.identity), identityIssues: structuredClone(material.identityIssues),
    candidates: structuredClone(material.candidates),
  };
}

function updateMaterial(
  state: PaymentReviewState,
  id: string,
  update: (material: TextMaterial) => TextMaterial,
  notice: string,
): PaymentReviewState {
  const existing = currentMaterial(state, id);
  if (!existing) return state;
  const next = update(existing);
  let changed: PaymentReviewState = {
    ...state, materials: state.materials.map((material) => material.id === id ? next : material),
    deferred: false, notice,
  };
  if (state.decision?.candidateRef.materialId === id) {
    changed = invalidateDecision(changed, '所选材料已修改、替换、移除或撤回，保留旧金额草稿，须重新选择并确认。');
  }
  // 任何已归入依据的修改都必须重新核对，不能自动恢复一个旧冲突决定。
  if (existing.assigned) changed = invalidateDecision(changed, '已归入材料发生变化，请重新核对当前实付。');
  return changed;
}

export function paymentReducer(state: PaymentReviewState, action: PaymentAction): PaymentReviewState {
  switch (action.type) {
    case 'join-materials': {
      const assessment = assessMaterialPair(state, action.baseMaterialId, action.materialId);
      if (assessment.status !== 'match') {
        return { ...state, notice: [...assessment.reasons, ...assessment.gaps].join(' ') };
      }
      const base = state.target ? state
        : paymentReducer(state, { type: 'establish-target', materialId: action.baseMaterialId });
      return paymentReducer(base, { type: 'assign-material', materialId: action.materialId });
    }
    case 'select-standalone': {
      const material = currentMaterial(state, action.materialId);
      if (!material || material.identityIssues.length) return { ...state, notice: '请先解决这份材料内部的身份矛盾。' };
      return { ...state, target: null, standaloneMaterialId: material.id,
        materials: state.materials.map(m => ({ ...m, assigned: false })),
        decision: state.decision ? { ...state.decision, status: 'invalidated', invalidatedReason: '已切换为单份材料整理，原实付不支持当前记录。' } : null,
        decisionRevision: state.decisionRevision + 1, deferred: false,
        notice: `已单独整理材料 ${material.number} 的非金额信息。其他材料保留但不混入；实付仍待核对。` };
    }
    case 'add-material': {
      if (state.materials.some((material) => material.id === action.id) || action.text.trim() === '') return state;
      const number = Math.max(0, ...state.materials.map((material) => material.number)) + 1;
      const next = parseTextMaterial(action.id, number, action.title, action.text);
      if (action.transcript) next.transcript = { ...action.transcript };
      return {
        ...state,
        materials: [...state.materials, next],
        notice: '新材料已保留在本机，尚未归入当前订单，不改变已确认金额。',
      };
    }
    case 'replace-material':
      if (action.text.trim() === '') return state;
      return updateMaterial(state, action.id, (material) => ({
        ...parseTextMaterial(material.id, material.number,
          material.transcript && action.title === material.title ? '' : action.title, action.text, material.version + 1),
        history: [...material.history, revisionSnapshot(material)],
      }), '原文已替换为新版本，归属及相关确认需重新核对；旧版本保留在本机。');
    case 'remove-material': {
      const confirmedBefore = effectivePaymentField(state).confirmed;
      const next = updateMaterial(state, action.id, (material) => ({ ...material, assigned: false, removed: true }), '材料已移除，旧记录保留。');
      if (next === state || !confirmedBefore) return next;
      return {
        ...next,
        notice: effectivePaymentField(next).confirmed
          ? '材料已移除；当前已确认实付不变，旧记录保留。'
          : '材料已移除，已确认实付已失效，请重新核对；旧记录保留。',
      };
    }
    case 'unassign-material':
      return updateMaterial(state, action.id, (material) => ({ ...material, assigned: false }), '已撤回归属；不会自动采信另一金额。');
    case 'correct-identity': {
      const previous = currentMaterial(state, action.id)?.identity[action.key];
      const hasIssue = currentMaterial(state, action.id)?.identityIssues.some((issue) => issue.key === action.key);
      const correctedValue = action.key === 'currency'
        ? normalizeCurrency(action.value) : action.value.trim();
      if (!hasIssue && (previous?.value ?? '') === correctedValue &&
        (action.key !== 'orderId' || previous?.complete === (action.complete === true))) return state;
      return updateMaterial(state, action.id, (material) => {
        const corrected = action.value.trim();
        const identity = { ...material.identity };
        if (corrected === '') delete identity[action.key];
        else identity[action.key] = {
          value: action.key === 'currency' ? normalizeCurrency(corrected) : corrected,
          origin: 'manual',
          ...(action.key === 'orderId' ? { complete: action.complete === true } : {}),
        };
        return {
          ...material, version: material.version + 1, identity, assigned: false,
          identityIssues: material.identityIssues.filter((issue) => issue.key !== action.key),
          history: [...material.history, revisionSnapshot(material)],
        };
      }, '身份信息已由你修正，原文保留，需重新确认归属。');
    }
    case 'correct-candidate': {
      if (!Number.isSafeInteger(action.cents) || action.cents < 0) return { ...state, notice: '金额必须是非负整数分，未修改候选。' };
      const previous = currentMaterial(state, action.id)?.candidates.find((candidate) => candidate.id === action.candidateId);
      if (!previous) return state;
      const correctedCurrency = action.currency === undefined ? previous.currency
        : action.currency === null ? null : normalizeCurrency(action.currency);
      if (previous.cents === action.cents && previous.meaning === action.meaning &&
        previous.currency === correctedCurrency) return state;
      return updateMaterial(state, action.id, (material) => ({
        ...material, version: material.version + 1,
        candidates: material.candidates.map((candidate) => candidate.id === action.candidateId
          ? { ...candidate, cents: action.cents, meaning: action.meaning,
              currency: action.currency === undefined ? candidate.currency
                : action.currency === null ? null : normalizeCurrency(action.currency),
              origin: 'manual', label: '人工修正（原文保留）' }
          : candidate),
        history: [...material.history, revisionSnapshot(material)],
      }), '候选由你人工修正，原文仍可查看；相关金额须重新选择并确认。');
    }
    case 'add-candidate':
      if (!Number.isSafeInteger(action.cents) || action.cents < 0) return { ...state, notice: '金额必须是非负整数分，未新增候选。' };
      return updateMaterial(state, action.id, (material) => {
        const range = action.range &&
          Number.isSafeInteger(action.range.start) && Number.isSafeInteger(action.range.end) &&
          action.range.start >= 0 && action.range.end > action.range.start &&
          action.range.end <= material.text.length ? action.range : undefined;
        return {
          ...material, version: material.version + 1,
          candidates: [...material.candidates, {
            id: `manual-${material.version + 1}-${material.candidates.length + 1}`,
            meaning: action.meaning, cents: action.cents,
            currency: action.currency === undefined
              ? material.identity.currency?.value ?? null
              : action.currency === null ? null : normalizeCurrency(action.currency),
            origin: 'manual',
            label: action.label?.trim() || '人工补充（未自动提取）',
            ...(range ? { range, sentenceRange: sentenceRange(material.text, range.start, range.end) } : {}),
          }],
          history: [...material.history, revisionSnapshot(material)],
        };
      }, '金额由你人工补充；无原文定位时会注明，尚需选择确认。');
    case 'establish-target': {
      const material = currentMaterial(state, action.materialId);
      if (!material) return state;
      if (material.identityIssues.length > 0) {
        return { ...state, notice: material.identityIssues.map((issue) => issue.message).join(' ') };
      }
      if (!value(material.identity, 'platform') || !value(material.identity, 'orderId') || material.identity.orderId?.complete !== true) {
        return { ...state, notice: '需要先核对平台和完整订单号，不能用尾号建立当前订单。' };
      }
      return {
        ...state,
        target: { identity: structuredClone(material.identity), establishedFrom: { materialId: material.id, version: material.version } },
        standaloneMaterialId: null,
        materials: state.materials.map((entry) => ({ ...entry, assigned: entry.id === material.id && !entry.removed })),
        decision: state.decision ? { ...state.decision, status: 'invalidated', invalidatedReason: '当前订单已重新指定，须重新选择确认。' } : null,
        decisionRevision: state.decisionRevision + 1, deferred: false,
        notice: '已指定当前订单并归入该材料；归属不代表已确认实付金额。',
      };
    }
    case 'assign-material': {
      const assessment = assessMaterialAssignment(state, action.materialId);
      if (assessment.status !== 'match') return { ...state, notice: [...assessment.reasons, ...assessment.gaps].join(' ') };
      const material = currentMaterial(state, action.materialId)!;
      if (material.assigned) return state;
      let next = {
        ...state,
        materials: state.materials.map((entry) => entry.id === material.id ? { ...entry, assigned: true } : entry),
        notice: '你已确认材料归属；金额仍需单独核对确认。',
      };
      const comparison = comparePaymentReview(next);
      if (comparison.conflict || comparison.blockingGaps.length > 0) next = invalidateDecision(next,
        comparison.conflict ? '新归入材料出现同支付实付冲突，旧金额退回待核对。'
          : '已归入材料的实付比较仍有缺口，旧金额退回待核对；不能把未知当作没有冲突。');
      return next;
    }
    case 'select-amount': {
      const comparison = comparePaymentReview(state);
      if (comparison.blockingGaps.length > 0) return { ...state, notice: comparison.blockingGaps.join(' ') };
      const candidate = comparison.totals.find((item) => sameRef(item.ref, action.candidateRef));
      if (!candidate) return { ...state, notice: '该候选尚未完成同订单、同支付、币种和含义核对，不能选择为事实。' };
      if (comparison.conflict && action.reason.trim() === '') return { ...state, notice: '冲突需要填写选择理由，另一条原文会继续保留。' };
      return {
        ...state,
        decision: {
          candidateRef: candidate.ref, cents: candidate.cents, currency: candidate.currency!,
          reason: action.reason.trim(), status: 'selected',
        },
        decisionRevision: state.decisionRevision + 1, deferred: false,
        notice: '已选金额仍待你明确确认，尚未进入已确认事实。',
      };
    }
    case 'confirm-amount': {
      if (!state.decision || state.decision.status !== 'selected') return { ...state, notice: '请先选择当前有效金额，再明确确认。' };
      const comparison = comparePaymentReview(state);
      if (comparison.blockingGaps.length > 0) return invalidateDecision(state, '实付比较仍有缺口，需要核对后再确认。');
      const candidate = comparison.totals.find((item) => sameRef(item.ref, state.decision!.candidateRef));
      if (!candidate || (comparison.conflict && state.decision.reason === '')) return invalidateDecision(state, '候选依据已变化，须重新选择。');
      return {
        ...state, decision: { ...state.decision, status: 'confirmed' },
        decisionRevision: state.decisionRevision + 1, deferred: false,
        notice: '实付金额由你核对并确认；此结论不代表系统独立验证。',
      };
    }
    case 'defer-conflict':
      return {
        ...invalidateDecision(state, '你已搁置实付核对，两条金额均不作为已确认事实。'),
        deferred: true, notice: '已暂不处理，原文及候选保留；未自动选定任何金额。',
      };
  }
}

export function effectivePaymentField(state: PaymentReviewState): ExtractedField {
  const decision = state.decision;
  const ref = decision?.candidateRef;
  const material = ref ? state.materials.find((entry) => entry.id === ref.materialId) : undefined;
  const original = material && ref ? (material.version === ref.version
    ? material : material.history.find((entry) => entry.version === ref.version)) : undefined;
  const candidate = original?.candidates.find((entry) => entry.id === ref?.candidateId);
  const comparison = comparePaymentReview(state);
  const current = !!decision &&
    decision.status === 'confirmed' &&
    comparison.blockingGaps.length === 0 &&
    comparison.totals.some((entry) => sameRef(entry.ref, decision.candidateRef));
  const supported = !!ref && !!material && !material.removed &&
    material.assigned && material.version === ref.version &&
    comparison.totals.some((entry) => sameRef(entry.ref, ref));
  const basis = decision && ref ? {
    kind: 'text' as const, materialId: ref.materialId, materialVersion: ref.version,
    ...(original?.transcript && { fromTranscript: true }),
    candidateId: ref.candidateId, range: candidate?.range, method: candidate?.origin ?? 'manual',
    status: supported ? 'current' as const
      : material?.removed ? 'removed' as const
      : material?.version !== ref.version ? 'replaced' as const : 'withdrawn' as const,
  } : undefined;
  return {
    key: 'amount', label: '金额',
    value: decision ? formatCents(decision.cents) : null,
    confirmed: current, confidence: 'unknown',
    source: candidate?.origin === 'rule' ? 'rule' : 'user',
    ...(basis ? { basis } : {}),
    ...(!current && decision ? { note: decision.invalidatedReason ?? '实付金额尚待确认。' } : {}),
  };
}

/** 只随当前结论/所选依据变化；新增待分配材料不会无故作废摘要。 */
export function projectionRevisionKey(state: PaymentReviewState): string {
  if (!state.target) return 'no-current-order';
  return JSON.stringify({
    target: identityKeys.map((key) => state.target!.identity[key]?.value ?? null),
    decisionRevision: state.decisionRevision,
    decision: state.decision,
    deferred: state.deferred,
  });
}
