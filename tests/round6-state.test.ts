import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFactSheet, buildFactSheetPreview } from '@/lib/fact-sheet';
import { buildAISummaryInput } from '@/lib/ai-summary-input';
import { assessMaterialPair, comparePaymentReview } from '@/lib/payment-review';
import {
  confirmReviewedFields, createDemoTransaction, createTransaction, transactionFields,
  updateTransactionFields, updateTransactionPayment as act, type TransactionState,
} from '@/lib/transaction-state';
import { canUseTextMaterial, makeTextField, textFieldSuggestions } from '@/lib/text-field-review';
import type { PaymentAction } from '@/types/payment-review';

const first = [
  '平台：云岭集市', '店铺：栀子灯具店', '商品：阅读台灯，米白色，1件',
  '订单号 YL1218-3705｜支付流水 LK1218-5624',
  '支付完成 2026-12-18 17:30:00｜人民币', '整单实付总额 168.00 元',
].join('\n');
const second = first.replace('168.00', '158.00');
const confirmed = (state: TransactionState) => transactionFields(state).filter(field => field.confirmed && field.value);
const add = (state: TransactionState, text = first, id = 'a') =>
  act(state, { type: 'add-material', id, title: '', text });
const one = () => add(createTransaction('own', 1));
const pair = (state = one(), text = second) => add(state, text, 'b');
const join: PaymentAction = { type: 'join-materials', baseMaterialId: 'a', materialId: 'b' };

function confirmMerchant(state: TransactionState, id = 'a') {
  const material = state.paymentReview.materials.find(material => material.id === id)!;
  const suggestion = textFieldSuggestions(material.text).find(suggestion => suggestion.key === 'merchantName')!;
  return confirmReviewedFields(state, makeTextField(state.fields, material, suggestion));
}

function choose168(state: TransactionState) {
  const candidate = comparePaymentReview(state.paymentReview).totals.find(candidate => candidate.cents === 16800)!;
  return act(act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '订单页写的' }), { type: 'confirm-amount' });
}

test('首次单份原文明确确认固定其范围，新增只保留待分配，不扩大第一份证据资格', () => {
  const before = one();
  assert.equal(before.paymentReview.standaloneMaterialId, undefined);
  let state = confirmMerchant(before);
  assert.equal(state.paymentReview.standaloneMaterialId, 'a');
  const originalSheet = buildFactSheet(state);
  state = pair(state);
  assert.deepEqual(buildFactSheet(state), originalSheet);
  assert.equal(state.paymentReview.target, null);
  assert.equal(confirmed(state).find(field => field.key === 'merchantName')?.value, '栀子灯具店');
  assert.equal(canUseTextMaterial(state.paymentReview, state.paymentReview.materials[0]), true);
  assert.equal(canUseTextMaterial(state.paymentReview, state.paymentReview.materials[1]), false);
  assert.equal(state.paymentReview.materials.some(material => material.assigned), false);
  assert.equal(buildFactSheet(confirmMerchant(state, 'b')).facts.length, 0);
});

test('未确认和无关/伪造原句不能固定范围，多份缺号仍要明确选一份', () => {
  const state = one();
  const material = state.paymentReview.materials[0];
  const suggestion = textFieldSuggestions(material.text).find(suggestion => suggestion.key === 'merchantName')!;
  const proposed = makeTextField(state.fields, material, suggestion);
  const draft = confirmReviewedFields(state, proposed.map(field => ({ ...field, confirmed: false })));
  assert.equal(draft.paymentReview.standaloneMaterialId, undefined);
  const forged = confirmReviewedFields(state, proposed.map(field => field.key === 'merchantName'
    ? { ...field, value: '无关店铺' } : field));
  assert.equal(forged.paymentReview.standaloneMaterialId, undefined);
  assert.equal(buildFactSheet(forged).canExport, false);
  let missing = add(createTransaction('own', 2), '商家：第一家店');
  missing = add(missing, '商家：第二家店', 'b');
  const refused = confirmMerchant(missing);
  assert.equal(refused.paymentReview.standaloneMaterialId, undefined);
  assert.equal(buildFactSheet(refused).canExport, false);
  const selected = act(refused, { type: 'select-standalone', materialId: 'a' });
  assert.equal(buildFactSheet(confirmMerchant(selected)).facts[0].value, '第一家店');
});

test('无目标时一次同单确认原子建立两份归属，店名保持有效而金额无默认选择', () => {
  const before = pair(confirmMerchant(one()));
  assert.equal(assessMaterialPair(before.paymentReview, 'a', 'b').status, 'match');
  const joined = act(before, join);
  assert.equal(joined.paymentReview.target?.identity.orderId?.value, 'YL1218-3705');
  assert.deepEqual(joined.paymentReview.materials.map(material => material.assigned), [true, true]);
  assert.equal(joined.paymentReview.decision, null);
  assert.equal(joined.paymentReview.standaloneMaterialId, null);
  assert.equal(confirmed(joined).find(field => field.key === 'merchantName')?.value, '栀子灯具店');
  assert.equal(confirmed(joined).some(field => field.key === 'amount'), false);
  assert.equal(comparePaymentReview(joined.paymentReview).differenceCents, 1000);
  assert.equal(before.paymentReview.target, null);
  assert.equal(before.paymentReview.materials.some(material => material.assigned), false);
});

test('拒绝缺号、跨单、跨平台和身份矛盾，不留下半提交目标或归属', () => {
  const variants = [
    second.replace('YL1218-3705', '***3705'),
    second.replace('YL1218-3705', 'OTHER-3705'),
    second.replace('云岭集市', '另一个集市'),
    second.replace('LK1218-5624', 'OTHER-PAY'),
    `${second}\n平台：另一个集市`,
  ];
  for (const text of variants) {
    const before = pair(confirmMerchant(one()), text);
    const after = act(before, join);
    assert.notEqual(assessMaterialPair(before.paymentReview, 'a', 'b').status, 'match', text);
    assert.equal(after.paymentReview.target, null, text);
    assert.deepEqual(after.paymentReview.materials.map(material => material.assigned), [false, false], text);
    assert.equal(after.paymentReview.standaloneMaterialId, 'a');
    assert.deepEqual(buildFactSheet(after), buildFactSheet(before));
  }
  const badBase = pair(add(createTransaction('own', 1), first.replace('订单号 YL1218-3705', '订单尾号 3705')));
  assert.equal(act(badBase, join).paymentReview.target, null);
});

test('已有当前订单只增加归属，不重新指定目标或丢失已有其他材料', () => {
  let state = pair(confirmMerchant(one()));
  state = act(state, join);
  state = add(state, first.replace('168.00', '168.00'), 'c');
  const target = state.paymentReview.target;
  const next = act(state, { type: 'join-materials', baseMaterialId: 'a', materialId: 'c' });
  assert.equal(next.paymentReview.target, target);
  assert.deepEqual(next.paymentReview.materials.map(material => material.assigned), [true, true, true]);
  assert.equal(confirmed(next).some(field => field.key === 'merchantName'), true);
  const withdrawn = act(next, { type: 'unassign-material', id: 'a' });
  const refused = act(withdrawn, { type: 'join-materials', baseMaterialId: 'a', materialId: 'c' });
  assert.equal(refused.paymentReview.target, target);
  assert.equal(refused.paymentReview.materials[0].assigned, false);
  assert.match(refused.paymentReview.notice, /第一份材料未支持当前订单/);
});

test('明确单份范围不能借同单按钮静默切换到另一份基准', () => {
  const before = pair(confirmMerchant(one()));
  const after = act(before, { type: 'join-materials', baseMaterialId: 'b', materialId: 'a' });
  assert.equal(after.paymentReview.target, null);
  assert.equal(after.paymentReview.standaloneMaterialId, 'a');
  assert.match(after.paymentReview.notice, /当前单独整理/);
  assert.deepEqual(buildFactSheet(after), buildFactSheet(before));
});

test('同单缺支付线索只能确认归属，不能冒充同次支付比较或选择实付', () => {
  const noPayment = second.replace(/支付流水 LK1218-5624/, '支付线索缺失');
  const state = act(pair(confirmMerchant(one()), noPayment), join);
  assert.ok(state.paymentReview.target);
  assert.equal(state.paymentReview.materials[1].assigned, true);
  const comparison = comparePaymentReview(state.paymentReview);
  assert.ok(comparison.blockingGaps.some(gap => /支付流水/.test(gap)));
  assert.equal(comparison.conflict, false);
  const attempted = act(state, {
    type: 'select-amount', candidateRef: {
      materialId: 'a', version: 1, candidateId: state.paymentReview.materials[0].candidates[0].id,
    }, reason: '先用第一份',
  });
  assert.equal(attempted.paymentReview.decision, null);
  assert.equal(buildFactSheet(attempted).facts.length, 1);
});

test('搁置与选定只改变实付投影，文件和AI事实不夹原文、理由和另一候选', () => {
  const joined = act(pair(confirmMerchant(one())), join);
  const deferred = act(joined, { type: 'defer-conflict' });
  assert.equal(buildFactSheet(deferred).facts.length, 1);
  assert.match(buildFactSheet(deferred).gaps.join(''), /实付金额待核对/);
  const selected = choose168(joined);
  assert.deepEqual(buildFactSheet(selected).facts.map(row => row.value), ['栀子灯具店', '168.00 CNY']);
  const ai = buildAISummaryInput(transactionFields(selected), selected.userContext, {}, buildFactSheet(selected).facts);
  assert.deepEqual(ai.confirmedFields.map(field => field.value), ['栀子灯具店', '168.00 CNY']);
  assert.doesNotMatch(JSON.stringify([buildFactSheet(selected), ai]), /158|10\.00|YL1218|LK1218|订单页写的|整单实付总额/);
});

test('撤回再归入、同值换版均不复活店名或金额，旧快照不变', () => {
  const confirmedState = choose168(act(pair(confirmMerchant(one())), join));
  const saved = JSON.stringify(buildFactSheet(confirmedState));
  for (const action of [
    { type: 'unassign-material', id: 'a' },
    { type: 'replace-material', id: 'a', title: '', text: first },
  ] as const) {
    const changed = act(confirmedState, action);
    assert.equal(buildFactSheet(changed).canExport, false);
    assert.equal(confirmed(changed).length, 0);
    const rejoined = act(changed, { type: 'assign-material', materialId: 'a' });
    assert.equal(confirmed(rejoined).length, 0);
    assert.equal(buildFactSheet(rejoined).canExport, false);
    assert.equal(JSON.stringify(buildFactSheet(confirmedState)), saved);
  }
});

test('新的合成示例使用真实材料和冲突投影，可交互预览但正式导出继续拒绝', () => {
  const own = confirmMerchant(one());
  const ownSnapshot = JSON.stringify(own);
  let demo = createDemoTransaction(3);
  assert.equal(demo.mode, 'demo');
  assert.equal(comparePaymentReview(demo.paymentReview).conflict, true);
  assert.equal(demo.paymentReview.decision, null);
  assert.deepEqual(buildFactSheetPreview(demo).facts.map(row => row.value), ['栀子灯具店']);
  assert.ok(demo.fields.every(field => field.source !== 'fixture' && field.source !== 'mock'));
  demo = choose168(demo);
  assert.deepEqual(buildFactSheetPreview(demo).facts.map(row => row.value), ['栀子灯具店', '168.00 CNY']);
  assert.equal(buildFactSheetPreview(demo).canExport, false);
  assert.equal(buildFactSheet(demo).canExport, false);
  assert.deepEqual(buildFactSheet(demo).facts, []);
  demo = act(demo, { type: 'defer-conflict' });
  assert.deepEqual(buildFactSheetPreview(demo).facts.map(row => row.value), ['栀子灯具店']);
  assert.equal(JSON.stringify(own), ownSnapshot);
  assert.equal(updateTransactionFields(createTransaction('own', 4), createTransaction('demo', 5).fields).fields.every(field => field.value === null), true);
});
