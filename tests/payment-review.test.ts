import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assessMaterialAssignment,
  comparePaymentReview,
  createPaymentReviewState,
  effectivePaymentField,
  formatCents,
  parseCents,
  parseTextMaterial,
  paymentReducer,
  projectionRevisionKey,
} from '@/lib/payment-review';
import { buildAISummaryInput } from '@/lib/ai-summary-input';
import { buildFactSheet } from '@/lib/fact-sheet';
import { createTransaction } from '@/lib/transaction-state';
import { buildUserPrompt, validateAISummaryInput } from '@/lib/ai-summary-prompt';
import { createSummaryRequestState, runGuardedSummaryRequest } from '@/lib/summary-request-state';
import type { CandidateRef, PaymentReviewState } from '@/types/payment-review';
import { EMPTY_USER_CASE_CONTEXT } from '@/types/user-case';

const identity = (order = 'QA0521-9048', payment = 'PY0521-8612', platform = '独立测试集市') =>
  `${platform}｜订单号 ${order}｜支付流水 ${payment}\n支付完成 2026-05-21 20:11:00｜人民币`;
const orderText = (amount = '377.00', order?: string, payment?: string) =>
  `${identity(order, payment)}\n商品总额 477.00 元｜店铺券抵扣 100.00 元\n整单实付总额 ${amount} 元`;
const receiptText = (amount = '367.00') => `${identity()}\n整单实付总额 ${amount} 元`;
function add(state: PaymentReviewState, id: string, text: string): PaymentReviewState {
  return paymentReducer(state, { type: 'add-material', id, title: `合成材料 ${id}`, text });
}
function firstOrder(text = orderText()): PaymentReviewState {
  return paymentReducer(add(createPaymentReviewState(), 'order', text), { type: 'establish-target', materialId: 'order' });
}
function ref(state: PaymentReviewState, id: string): CandidateRef {
  const material = state.materials.find((entry) => entry.id === id)!;
  const candidate = material.candidates.find((entry) => entry.meaning === 'paid-total')!;
  return { materialId: id, version: material.version, candidateId: candidate.id };
}
function confirm(state: PaymentReviewState, id = 'order', reason = ''): PaymentReviewState {
  return paymentReducer(paymentReducer(state, { type: 'select-amount', candidateRef: ref(state, id), reason }), { type: 'confirm-amount' });
}

test('规则解析独立数字，整单/商品/优惠/渠道/申请/到账严格分开且定位重复数字', () => {
  const text = `${identity()}\n商品总额 477 元｜店铺券抵扣 100 元\n整单实付总额 377.00 元｜微信支付 277.00 元｜平台余额支付 100.00 元\n退款申请 100 元｜退款到账 90 元`;
  const material = parseTextMaterial('independent', 1, '重复数字', text);
  assert.equal(material.identity.platform?.value, '独立测试集市');
  assert.equal(material.identity.orderId?.complete, true);
  assert.deepEqual(material.candidates.map((candidate) => candidate.meaning), [
    'goods-total', 'discount', 'paid-total', 'channel', 'channel', 'refund-request', 'refund-received',
  ]);
  for (const candidate of material.candidates) {
    assert.ok(candidate.range);
    const amountText = text.slice(candidate.range!.start, candidate.range!.end);
    assert.equal(parseCents(amountText), candidate.cents);
    assert.ok(text.slice(candidate.sentenceRange!.start, candidate.sentenceRange!.end).includes(candidate.label));
  }
  const hundreds = material.candidates.filter((candidate) => candidate.cents === 10000);
  assert.equal(new Set(hundreds.map((candidate) => candidate.range!.start)).size, 3);
  assert.deepEqual(material.candidates.find((candidate) => candidate.meaning === 'channel')?.origin, 'rule');
});

test('299和299.00等价，按整数分处理且拒绝超过两位小数、负数和不安全整数', () => {
  assert.equal(parseCents('299'), 29900);
  assert.equal(parseCents('299.00'), 29900);
  assert.equal(parseCents('0.01'), 1);
  assert.equal(parseCents('1,299.50'), 129950);
  assert.equal(parseCents('299.001'), null);
  assert.equal(parseCents('-299'), null);
  assert.equal(parseCents('9007199254740992.00'), null);
  assert.equal(formatCents(29900), '299.00');
});

test('订单简写提取实付并保留原文位置，不用店名或下单日期补全支付身份', () => {
  for (const [text, amount] of [
    ['云杉厨具｜订单号 YC0715-6640｜下单 2025-07-15｜实付 246.00 元（截图清晰）', '246.00'],
    ['订单：山川数码｜订单号 SC0407-8812｜实付 620.00 元', '620.00'],
    ['订单详情导出页（同订单号 SC0407-8812）：本单实付 530.00 元', '530.00'],
  ] as const) {
    const state = firstOrder(text);
    const material = state.materials[0];
    assert.deepEqual(Object.keys(material.identity), ['orderId']);
    assert.equal(state.target, null);
    assert.equal(material.candidates.length, 1);
    const candidate = material.candidates[0];
    assert.equal(candidate.meaning, 'paid-total');
    assert.equal(formatCents(candidate.cents), amount);
    assert.equal(text.slice(candidate.range!.start, candidate.range!.end), amount);
  }
});

test('支付记录中的简写平台余额为渠道分项，普通账户余额、泛称支付和分项实付不作整单金额', () => {
  const text = '支付记录：平台余额 270.00（2025-04-07）｜附言含 SC0407-8812';
  const material = parseTextMaterial('balance', 1, '', text);
  assert.deepEqual(material.candidates.map((entry) => [entry.meaning, entry.cents, entry.currency]), [
    ['channel', 27000, null],
  ]);
  assert.deepEqual(material.identity, {});
  for (const raw of ['平台余额 270.00 元', '支付 158.00', '分项实付 86.50 元']) {
    assert.deepEqual(parseTextMaterial('other', 1, '', raw).candidates, []);
  }
});

test('模糊、截断或错误分组的金额不取数字前缀，后续完整金额仍可定位', () => {
  for (const fragment of ['2?6.00', '2？6.00', '2 ?6.00', '2*6.00', '1,29.00', '299.001', '5.30.1', '2O6', '2.']) {
    assert.equal(parseCents(fragment), null);
    const raw = `整单实付 ${fragment} 元｜实付 1,299.50 元`;
    const { candidates } = parseTextMaterial('unclear', 1, '', raw);
    assert.deepEqual(candidates.map((item) => item.cents), [129950], fragment);
    assert.equal(candidates[0].range?.start, raw.indexOf('1,299.50'));
  }
});

test('建立当前订单仅确认归属；缺标签、仅尾号、遮掩编号均不能建立订单', () => {
  const state = firstOrder();
  assert.equal(state.materials[0].assigned, true);
  assert.equal(state.decision, null);
  assert.equal(effectivePaymentField(state).confirmed, false);
  for (const text of [
    '独立测试集市｜尾号 9048\n整单实付总额 377 元',
    '独立测试集市｜订单号 ****9048\n整单实付总额 377 元',
    '独立测试集市｜QA0521-9048\n整单实付总额 377 元',
  ]) {
    const unknown = firstOrder(text);
    assert.equal(unknown.target, null);
    assert.match(unknown.notice, /完整订单号/);
  }
});

test('同平台完整订单匹配需用户归入，不同订单/平台/流水/时间/币种拒绝合并', () => {
  let state = confirm(firstOrder());
  state = add(state, 'matching', receiptText());
  assert.equal(assessMaterialAssignment(state, 'matching').status, 'match');
  assert.equal(state.materials[1].assigned, false);
  assert.equal(effectivePaymentField(state).confirmed, true);
  assert.equal(assessMaterialAssignment(state, 'matching').totalDifferenceCents, 1000);
  for (const [id, text, expected] of [
    ['other-order', orderText('377', 'OTHER-9048'), 'different-order'],
    ['other-platform', receiptText().replace('独立测试集市', '另一平台'), 'contradiction'],
    ['other-payment', receiptText().replace('PY0521-8612', 'PY0521-9999'), 'contradiction'],
    ['other-time', receiptText().replace('20:11:00', '20:12:00'), 'contradiction'],
    ['other-currency', receiptText().replace('人民币', '美元'), 'contradiction'],
  ] as const) {
    const changed = add(state, id, text);
    assert.equal(assessMaterialAssignment(changed, id).status, expected);
    const rejected = paymentReducer(changed, { type: 'assign-material', materialId: id });
    assert.equal(rejected.materials.find((entry) => entry.id === id)!.assigned, false);
    assert.equal(effectivePaymentField(rejected).value, '377.00');
  }
});

test('渠道合计只作算术核对，不把渠道分项或退款申请当整单冲突', () => {
  let state = firstOrder();
  state = add(state, 'channels', `${identity()}\n微信支付 277.00 元｜平台余额支付 100.00 元`);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'channels' });
  state = add(state, 'refund', `${identity()}\n退款申请 367.00 元｜处理中`);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'refund' });
  const comparison = comparePaymentReview(state);
  assert.equal(comparison.totals.length, 1);
  assert.equal(comparison.conflict, false);
  assert.equal(comparison.channelTotalCents, 37700);
  assert.equal(comparison.channelMatchesTotal, true);
  assert.equal(comparison.otherAmounts.filter((candidate) => candidate.meaning === 'refund-request').length, 1);
  assert.equal(comparison.otherAmounts.some((candidate) => candidate.meaning === 'refund-received'), false);
});

test('两份可能重复的渠道明细独立核算，不跨材料相加成双倍实付', () => {
  let state = firstOrder();
  const channels = `${identity()}\n微信支付 277.00 元｜平台余额支付 100.00 元`;
  for (const id of ['channels-A', 'channels-B']) {
    state = add(state, id, channels);
    state = paymentReducer(state, { type: 'assign-material', materialId: id });
  }
  const comparison = comparePaymentReview(state);
  assert.equal(comparison.conflict, false);
  assert.equal(comparison.channelTotalCents, null);
  assert.equal(comparison.channelMatchesTotal, null);
  assert.deepEqual(comparison.channelGroups.map((group) => group.totalCents), [37700, 37700]);
  assert.match(comparison.gaps.join(' '), /不跨材料累加/);
  assert.equal(confirm(state).decision?.status, 'confirmed');
});

test('归入实付材料有缺口撤销旧确认且阻止新确认，退款无关缺口不阻挡', () => {
  let state = confirm(firstOrder());
  state = add(state, 'missing-flow', receiptText().replace('｜支付流水 PY0521-8612', ''));
  assert.equal(assessMaterialAssignment(state, 'missing-flow').status, 'match');
  state = paymentReducer(state, { type: 'assign-material', materialId: 'missing-flow' });
  assert.equal(state.decision?.status, 'invalidated');
  assert.equal(effectivePaymentField(state).confirmed, false);
  assert.ok(comparePaymentReview(state).blockingGaps.length > 0);
  assert.equal(confirm(state).decision?.status, 'invalidated');
  state = paymentReducer(state, { type: 'unassign-material', id: 'missing-flow' });
  state = confirm(state);
  assert.equal(state.decision?.status, 'confirmed');
  state = add(state, 'refund-unknown-flow', `${identity().replace('｜支付流水 PY0521-8612', '')}\n退款申请 367 元`);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'refund-unknown-flow' });
  assert.equal(comparePaymentReview(state).blockingGaps.length, 0);
  assert.equal(effectivePaymentField(state).confirmed, true);
});

test('真冲突归入撤销旧事实，搁置不选，两次明确操作才确认唯一金额并保留落选原文', () => {
  let state = confirm(firstOrder());
  const oldKey = projectionRevisionKey(state);
  state = add(state, 'receipt', receiptText());
  assert.equal(projectionRevisionKey(state), oldKey);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'receipt' });
  const comparison = comparePaymentReview(state);
  assert.equal(comparison.conflict, true);
  assert.equal(comparison.differenceCents, 1000);
  assert.equal(state.decision?.status, 'invalidated');
  assert.equal(effectivePaymentField(state).confirmed, false);
  assert.equal(effectivePaymentField(state).value, '377.00');
  assert.notEqual(projectionRevisionKey(state), oldKey);
  state = paymentReducer(state, { type: 'defer-conflict' });
  assert.equal(state.deferred, true);
  assert.equal(effectivePaymentField(state).confirmed, false);
  const noReason = paymentReducer(state, { type: 'select-amount', candidateRef: ref(state, 'order'), reason: '' });
  assert.notEqual(noReason.decision?.status, 'selected');
  state = paymentReducer(state, { type: 'select-amount', candidateRef: ref(state, 'order'), reason: '核对订单及两个渠道分项，保留另一回执等待核实。' });
  assert.equal(state.decision?.status, 'selected');
  assert.equal(effectivePaymentField(state).confirmed, false);
  state = paymentReducer(state, { type: 'confirm-amount' });
  assert.equal(state.decision?.status, 'confirmed');
  assert.equal(effectivePaymentField(state).confirmed, true);
  assert.equal(comparePaymentReview(state).totals.length, 2);
  assert.equal(state.materials.find((entry) => entry.id === 'receipt')!.text, receiptText());
});

test('缺少同支付所需流水、时间或币种时保留gap且不能确认候选', () => {
  for (const text of [
    orderText().replace('｜支付流水 PY0521-8612', ''),
    orderText().replace('支付完成 2026-05-21 20:11:00｜', ''),
    orderText().replace('人民币', ''),
  ]) {
    const state = firstOrder(text);
    assert.ok(state.target);
    assert.ok(comparePaymentReview(state).gaps.length > 0);
    assert.deepEqual(comparePaymentReview(state).totals, []);
    assert.equal(confirm(state).decision, null);
  }
});

test('选中材料撤回/移除/替换保留旧金额草稿，不自动采信唯一剩余金额', () => {
  for (const type of ['unassign-material', 'remove-material', 'replace-material'] as const) {
    let state = firstOrder();
    state = add(state, 'receipt', receiptText());
    state = paymentReducer(state, { type: 'assign-material', materialId: 'receipt' });
    state = confirm(state, 'order', '用户明确采信订单');
    const before = projectionRevisionKey(state);
    state = type === 'replace-material'
      ? paymentReducer(state, { type, id: 'order', title: '替换版本', text: orderText('377') })
      : paymentReducer(state, { type, id: 'order' });
    assert.equal(state.decision?.status, 'invalidated');
    assert.equal(effectivePaymentField(state).value, '377.00');
    assert.equal(effectivePaymentField(state).confirmed, false);
    assert.notEqual(projectionRevisionKey(state), before);
    assert.equal(comparePaymentReview(state).totals.length, 1);
    assert.equal(comparePaymentReview(state).totals[0].cents, 36700);
    assert.equal(paymentReducer(state, { type: 'confirm-amount' }).decision?.status, 'invalidated');
  }
});

test('同值换所选依据及替换同值新版本均改变投影；无关pending新增不影响决定', () => {
  let state = confirm(firstOrder());
  const initial = projectionRevisionKey(state);
  state = add(state, 'unrelated', orderText('377', 'OTHER-9048'));
  assert.equal(projectionRevisionKey(state), initial);
  state = add(state, 'same-value', receiptText('377'));
  assert.equal(projectionRevisionKey(state), initial);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'same-value' });
  assert.equal(projectionRevisionKey(state), initial);
  state = confirm(state, 'same-value');
  const changedBasis = projectionRevisionKey(state);
  assert.notEqual(changedBasis, initial);
  state = paymentReducer(state, { type: 'replace-material', id: 'same-value', title: '相同金额新版本', text: receiptText('377') });
  assert.notEqual(projectionRevisionKey(state), changedBasis);
  assert.equal(state.materials.find((entry) => entry.id === 'same-value')!.history.length, 1);
  assert.equal(state.decision?.candidateRef.version, 1);
  assert.equal(effectivePaymentField(state).confirmed, false);
});

test('身份及金额候选原样保存不改来源、版本、确认或投影', () => {
  const state = confirm(firstOrder());
  const material = state.materials[0];
  const candidate = material.candidates.find((entry) => entry.meaning === 'paid-total')!;
  const identitySaved = paymentReducer(state, {
    type: 'correct-identity', id: material.id, key: 'orderId',
    value: material.identity.orderId!.value, complete: true,
  });
  const candidateSaved = paymentReducer(state, {
    type: 'correct-candidate', id: material.id, candidateId: candidate.id,
    cents: candidate.cents, currency: candidate.currency, meaning: candidate.meaning,
  });
  assert.equal(identitySaved, state);
  assert.equal(candidateSaved, state);
  assert.equal(effectivePaymentField(candidateSaved).confirmed, true);
  assert.equal(projectionRevisionKey(candidateSaved), projectionRevisionKey(state));
});

test('身份与候选允许人工补全，注明manual，无原文定位时不假造位置', () => {
  let state = add(createPaymentReviewState(), 'manual', '这段文本无规范标签，我需要自己核对。');
  const values = {
    platform: '手工平台', orderId: 'MANUAL-12345', paymentId: 'PAY-12345',
    paidAt: '2026-06-02 12:00:00', currency: '人民币',
  } as const;
  for (const [key, value] of Object.entries(values)) {
    state = paymentReducer(state, { type: 'correct-identity', id: 'manual', key: key as keyof typeof values, value, complete: true });
  }
  assert.ok(Object.values(state.materials[0].identity).every((entry) => entry.origin === 'manual' && entry.range === undefined));
  state = paymentReducer(state, { type: 'add-candidate', id: 'manual', cents: 12345, currency: 'CNY', meaning: 'paid-total' });
  assert.equal(state.materials[0].candidates[0].origin, 'manual');
  assert.equal(state.materials[0].candidates[0].range, undefined);
  state = paymentReducer(state, { type: 'establish-target', materialId: 'manual' });
  state = confirm(state, 'manual');
  const field = effectivePaymentField(state);
  assert.equal(field.value, '123.45');
  assert.equal(field.source, 'user');
  assert.equal(field.basis?.kind, 'text');
  const corrected = paymentReducer(state, {
    type: 'correct-candidate', id: 'manual', candidateId: state.materials[0].candidates[0].id,
    cents: 12000, currency: 'CNY', meaning: 'paid-total',
  });
  assert.equal(corrected.decision?.status, 'invalidated');
  assert.equal(corrected.materials[0].text, state.materials[0].text);
});

test('当前唯一确认金额进入builder/校验/prompt，原文编号与选择理由不发送', () => {
  const reason = '只保留在本地的选择理由秘密';
  const state = confirm(firstOrder(), 'order', reason);
  const facts = buildFactSheet({ ...createTransaction('own', 1), paymentReview: state }).facts;
  const input = buildAISummaryInput([effectivePaymentField(state)], EMPTY_USER_CASE_CONTEXT, {}, facts);
  assert.deepEqual(input.confirmedFields.map((field) => [field.value, field.sourceKind]), [['377.00 CNY', 'rule-text']]);
  const validated = validateAISummaryInput(input);
  assert.equal(validated.ok, true);
  if (!validated.ok) throw new Error('Expected valid input');
  const prompt = buildUserPrompt(validated.input);
  for (const secret of [reason, 'QA0521-9048', 'PY0521-8612', state.materials[0].text, state.materials[0].title]) {
    assert.ok(!prompt.includes(secret));
  }
  assert.match(prompt, /规则提取文本/);
});

test('多凭证结论投影变化让迟到摘要成功/失败都无法写回', async () => {
  for (const fail of [false, true]) {
    let state = confirm(firstOrder());
    const guard = createSummaryRequestState(projectionRevisionKey(state));
    let resolve!: (value: string) => void;
    let reject!: (error: Error) => void;
    const response = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    let writes = 0;
    const pending = runGuardedSummaryRequest({
      state: guard, token: guard.begin(), transport: () => response, fallback: () => '旧回退',
      commit: () => writes++, settled: () => writes++,
    });
    state = paymentReducer(state, { type: 'unassign-material', id: 'order' });
    guard.replaceInput(projectionRevisionKey(state));
    if (fail) reject(new Error('模拟失败')); else resolve('旧成功');
    await pending;
    assert.equal(writes, 0);
  }
});

test('单材料多个明确订单/流水/时间/币种及首行平台冲突阻断建立和归属', () => {
  const snippets = [
    ['orderId', '订单号 OTHER-0001'],
    ['paymentId', '支付流水 PAY-OTHER-0001'],
    ['paidAt', '支付完成 2026-05-21 20:12:00'],
    ['currency', '币种：美元'],
    ['platform', '平台：另一平台'],
  ] as const;
  for (const [key, extra] of snippets) {
    const text = `${orderText()}\n${extra}`;
    const material = parseTextMaterial('contradiction', 1, '内部矛盾', text);
    const issue = material.identityIssues.find((entry) => entry.key === key);
    assert.ok(issue, key);
    assert.ok(issue!.values.length >= 2);
    for (const item of issue!.values) {
      assert.ok(item.range);
      assert.ok(text.slice(item.range!.start, item.range!.end).trim() !== '');
    }
    assert.equal(firstOrder(text).target, null);
    const state = add(firstOrder(), 'contradiction', text);
    assert.equal(assessMaterialAssignment(state, 'contradiction').status, 'contradiction');
    assert.equal(paymentReducer(state, { type: 'assign-material', materialId: 'contradiction' })
      .materials.find((entry) => entry.id === 'contradiction')!.assigned, false);
  }
});

test('规范后相同币种/日期/完整编号不误报矛盾，编号内USD子串不是币种', () => {
  const text = `${orderText()}\n订单号 QA0521-9048｜支付流水 PY0521-8612\n平台：独立测试集市｜币种 CNY｜RMB\n支付时间 2026年5月21日 20:11`;
  assert.deepEqual(parseTextMaterial('same', 1, '等价身份', text).identityIssues, []);
  const embedded = orderText().replace('QA0521-9048', 'USDORDER-9048');
  assert.deepEqual(parseTextMaterial('substring', 1, '编号不是币种', embedded).identityIssues, []);
  const prose = `${orderText()}\n备注：客服说“美元是另一笔账的币种”，此处仍需核对。`;
  assert.deepEqual(parseTextMaterial('prose', 1, '自由说明不是身份', prose).identityIssues, []);
});

test('按字段明确人工修正可解决同值首候选，其他矛盾仍阻断且原文历史保留', () => {
  const text = `${orderText()}\n订单号 OTHER-0001｜支付流水 PAY-OTHER-0001`;
  let state = add(createPaymentReviewState(), 'mixed', text);
  const originalOrder = state.materials[0].identity.orderId!.value;
  state = paymentReducer(state, { type: 'correct-identity', id: 'mixed', key: 'orderId', value: originalOrder, complete: true });
  assert.equal(state.materials[0].identity.orderId!.origin, 'manual');
  assert.equal(state.materials[0].identityIssues.some((issue) => issue.key === 'orderId'), false);
  assert.equal(state.materials[0].identityIssues.some((issue) => issue.key === 'paymentId'), true);
  assert.equal(paymentReducer(state, { type: 'establish-target', materialId: 'mixed' }).target, null);
  state = paymentReducer(state, { type: 'correct-identity', id: 'mixed', key: 'paymentId', value: 'PY0521-8612' });
  assert.deepEqual(state.materials[0].identityIssues, []);
  assert.equal(state.materials[0].text, text);
  assert.ok(state.materials[0].history[0].identityIssues.length >= 2);
  state = paymentReducer(state, { type: 'establish-target', materialId: 'mixed' });
  assert.ok(state.target);
  state = confirm(state, 'mixed');
  assert.equal(effectivePaymentField(state).confirmed, true);
  state = paymentReducer(state, { type: 'replace-material', id: 'mixed', title: '重新混贴', text });
  assert.ok(state.materials[0].identityIssues.length >= 2);
  assert.equal(state.decision?.status, 'invalidated');
  assert.equal(effectivePaymentField(state).confirmed, false);
});

test('防御已归入但内部身份矛盾的材料：不能绕过归属入口进入确认事实', () => {
  const good = confirm(firstOrder());
  const mixed = parseTextMaterial('mixed', 2, '矛盾材料', `${receiptText()}\n订单号 OTHER-0001`);
  const tampered = { ...good, materials: [...good.materials, { ...mixed, assigned: true }] };
  const comparison = comparePaymentReview(tampered);
  assert.ok(comparison.blockingGaps.some((gap) => gap.includes('多个不同的')));
  assert.equal(effectivePaymentField(tampered).confirmed, false);
  assert.equal(comparePaymentReview(tampered).totals.some((entry) => entry.ref.materialId === 'mixed'), false);
});
