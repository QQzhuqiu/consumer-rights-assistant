import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerGuidance } from '@/lib/buyer-guidance';
import { createTransaction, updateTransactionPayment as act, confirmReviewedFields, transactionFields, type TransactionState } from '@/lib/transaction-state';
import { makeTextField, textFieldSuggestions, textBasisValid, canUseTextMaterial } from '@/lib/text-field-review';
import { buildRefundReview } from '@/lib/refund-review';
import { buildFactSheet } from '@/lib/fact-sheet';
import { buildAISummaryInput } from '@/lib/ai-summary-input';
import { comparePaymentReview, assessMaterialAssignment } from '@/lib/payment-review';

const raw = `青源平台｜风铃书局旗舰店｜线装书\n订单号 FL0829-2267｜支付流水 PS0829-4490\n支付完成 2026-08-29 14:05:00｜人民币\n整单实付总额 129.00 元`;
function add(state = createTransaction('own', 1), text = raw, id = 'a') {
  return act(state, { type: 'add-material', id, title: '合成订单', text });
}
function confirm(state: TransactionState, id = 'a', key = 'merchantName') {
  const m = state.paymentReview.materials.find(m => m.id === id)!;
  const suggestion = textFieldSuggestions(m.text).find(s => s.key === key)!;
  return confirmReviewedFields(state, makeTextField(state.fields, m, suggestion));
}
const confirmed = (state: TransactionState) => transactionFields(state).filter(f => f.confirmed && f.value);

test('口述退款与物流分别建议，口述不产生正式文件', () => {
  assert.match(buyerGuidance('客服说耳机退299，我还没收到')!.suggestion, /退款详情/);
  assert.match(buyerGuidance('快递还没收到')!.suggestion, /物流/);
  assert.doesNotMatch(buyerGuidance('杯子坏了')!.suggestion, /退款/);
  const state = createTransaction('own', 1);
  state.userContext.incidentDescription = '承诺退299没有到账';
  assert.equal(buildFactSheet(state).canExport, false);
  assert.equal(buildAISummaryInput(state.fields, state.userContext, {}).userContext.incidentDescription, undefined);
});

test('文字商家商品日期均有准确原句和版本，无单号单材料也可保存', () => {
  let state = add(undefined, '商家：林间茶具店\n商品：白瓷盖碗\n交易日期：2026-12-10');
  for (const key of ['merchantName', 'itemName', 'transactionDate']) state = confirm(state, 'a', key);
  assert.equal(confirmed(state).length, 3);
  assert.equal(buildFactSheet(state).facts.length, 3);
  for (const f of confirmed(state)) {
    assert.ok(textBasisValid(f, state.paymentReview));
    assert.equal(f.basis?.kind, 'text-field');
  }
  assert.equal(state.paymentReview.target, null);
  assert.equal(transactionFields(state).find(f => f.key === 'amount')?.confirmed, false);
});

test('不存在的店名或不相关原句不能挂靠成事实，手填子串与提取来源可区别', () => {
  let state = add();
  state = confirm(state);
  const forged = state.fields.map(f => f.key === 'merchantName' ? { ...f, value: '完全无关商行' } : f);
  assert.equal(confirmReviewedFields(state, forged).fields.find(f => f.key === 'merchantName')?.confirmed, false);
  const m = state.paymentReview.materials[0], s = textFieldSuggestions(m.text)[0];
  state = confirmReviewedFields(state, makeTextField(state.fields, m, s, '风铃书局', 'manual'));
  assert.equal(buildFactSheet(state).facts[0].basis.includes('对照文本手填'), true);
});

test('单行相邻订单金额标签不夹进店名或商品，真实商品规格保留', () => {
  for (const raw of ['商家：青禾书店 订单号：QH123456 实付：289元',
    '商家：青禾书店，订单号：QH123456，实付：289元']) {
    const state = confirm(add(undefined, raw));
    assert.equal(buildFactSheet(state).facts[0].value, '青禾书店');
    const ai = buildAISummaryInput(transactionFields(state), state.userContext, {});
    assert.doesNotMatch(JSON.stringify(ai.confirmedFields), /289|QH123456|实付|订单号/);
  }
  const suggestions = textFieldSuggestions('商品：保温杯，蓝色，500ml，2件，订单号：QH123456，实付：289元');
  assert.equal(suggestions[0].value, '保温杯，蓝色，500ml，2件');
  assert.doesNotMatch(suggestions[0].quote, /289|QH123456/);
});

test('文字归属撤回、换版、移除均撤销关联确认，重新归入不复活', () => {
  for (const action of [
    { type: 'unassign-material' as const, id: 'a' },
    { type: 'replace-material' as const, id: 'a', title: '新版', text: raw },
    { type: 'remove-material' as const, id: 'a' },
  ]) {
    let state = act(add(), { type: 'establish-target', materialId: 'a' }); state = confirm(state);
    const changed = act(state, action);
    assert.equal(confirmed(changed).length, 0);
    assert.equal(buildFactSheet(changed).canExport, false);
    if (action.type === 'unassign-material') {
      const assigned = act(changed, { type: 'assign-material', materialId: 'a' });
      assert.equal(confirmed(assigned).length, 0);
      assert.equal(confirmed(confirm(assigned)).length, 1);
    }
  }
});

test('多份缺号材料明确选一份，另一份保留但不混入，切换撤销旧确认', () => {
  let state = add(undefined, '商家：林间茶具店');
  state = add(state, '商家：江岸花店', 'b');
  assert.equal(canUseTextMaterial(state.paymentReview, state.paymentReview.materials[0]), false);
  state = act(state, { type: 'select-standalone', materialId: 'a' });
  state = confirm(state);
  assert.equal(buildFactSheet(state).facts[0].value, '林间茶具店');
  state = act(state, { type: 'select-standalone', materialId: 'b' });
  assert.equal(confirmed(state).length, 0);
  state = confirm(state, 'b');
  assert.equal(buildFactSheet(state).facts[0].value, '江岸花店');
  assert.equal(state.paymentReview.materials.length, 2);
  assert.ok(state.paymentReview.materials.every(m => !m.assigned));
});

test('同屏已建立订单，待归属文字不得确认非金额项', () => {
  let state = act(add(), { type: 'establish-target', materialId: 'a' });
  state = add(state, raw.replace('FL0829-2267', 'FL0830-9999'), 'b');
  assert.equal(canUseTextMaterial(state.paymentReview, state.paymentReview.materials[1]), false);
  assert.equal(confirmed(confirm(state, 'b')).length, 0);
});

test('同额换单必须重新逐项确认，旧文本不能冒作当前单来源', () => {
  let state = act(add(), { type: 'establish-target', materialId: 'a' }); state = confirm(state);
  state = add(state, raw.replace('FL0829-2267', 'FL0830-9999'), 'b');
  state = act(state, { type: 'establish-target', materialId: 'b' });
  assert.equal(confirmed(state).length, 0);
  state = confirm(state, 'b');
  assert.equal(confirmed(state).length, 1);
  assert.equal(buildFactSheet(state).facts[0].basis.includes('文本材料 2'), true);
});

test('单一可比实付允许空理由仍需本人确认，冲突空理由被拒绝', () => {
  let state = act(add(), { type: 'establish-target', materialId: 'a' });
  const candidate = comparePaymentReview(state.paymentReview).totals[0];
  state = act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '' });
  assert.equal(transactionFields(state).find(f => f.key === 'amount')?.confirmed, false);
  state = act(state, { type: 'confirm-amount' });
  assert.equal(transactionFields(state).find(f => f.key === 'amount')?.confirmed, true);
  state = add(state, raw.replace('129.00', '119.00'), 'b');
  state = act(state, { type: 'assign-material', materialId: 'b' });
  state = act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '' });
  assert.notEqual(state.paymentReview.decision?.status, 'selected');
});

test('缺号、相似单号、跨平台、支付流水矛盾和缺口不被弱匹配绕过', () => {
  const start = act(add(), { type: 'establish-target', materialId: 'a' });
  for (const [text, status] of [
    [raw.replace('FL0829-2267', '***2267'), 'contradiction'],
    [raw.replace('FL0829-2267', 'FL0829-2268'), 'different-order'],
    [raw.replace('青源平台', '白鹭平台'), 'contradiction'],
    [raw.replace('PS0829-4490', 'PS0829-4491'), 'contradiction'],
  ] as const) {
    const state = add(start, text, 'b');
    assert.equal(assessMaterialAssignment(state.paymentReview, 'b').status, status);
    assert.equal(act(state, { type: 'assign-material', materialId: 'b' }).paymentReview.materials[1].assigned, false);
  }
});

test('手工补齐完整号仍保留其他缺口，不承诺必解锁', () => {
  let state = add(undefined, '平台：青源平台\n商家：江岸花店\n整单实付 129 元');
  state = act(state, { type: 'correct-identity', id: 'a', key: 'orderId', value: 'ORDER-1234', complete: true });
  state = act(state, { type: 'establish-target', materialId: 'a' });
  assert.ok(state.paymentReview.target);
  assert.equal(comparePaymentReview(state.paymentReview).totals.length, 0);
  assert.ok(comparePaymentReview(state.paymentReview).blockingGaps.length > 0);
});

test('退款承诺、申请、到账记录分开，绝不进入实付和正式/AI事实', () => {
  let state = act(add(), { type: 'establish-target', materialId: 'a' }); state = confirm(state);
  state = add(state, '青源平台｜订单号 FL0829-2267\n客服承诺退299元\n退款申请299元｜处理中\n退款到账199元', 'r');
  state = act(state, { type: 'assign-material', materialId: 'r' });
  const records = buildRefundReview(state.paymentReview);
  assert.deepEqual(records.map(r => r.kind), ['promise', 'request', 'received']);
  assert.deepEqual(records.map(r => r.status), ['future', 'pending', 'record']);
  assert.ok(records.every(r => r.scope === 'current'));
  const sheet = JSON.stringify(buildFactSheet(state)), ai = JSON.stringify(buildAISummaryInput(transactionFields(state), state.userContext, {}));
  assert.doesNotMatch(sheet + ai, /退款|299|199/);
  assert.equal(comparePaymentReview(state.paymentReview).conflict, false);
});

test('否定、失败、将来、不确定退款记录保守处理，重复不累计', () => {
  const cases = [['退款到账199元，但尚未实际到账', 'negative'], ['退款到账199元｜失败', 'failed'],
    ['预计退款到账199元', 'future'], ['退款到账199元？待确认', 'uncertain'], ['退款未到账', 'negative']];
  for (const [text, status] of cases) {
    const state = add(undefined, text);
    assert.equal(buildRefundReview(state.paymentReview)[0].status, status);
  }
  let state = act(add(), { type: 'establish-target', materialId: 'a' });
  for (const id of ['b', 'c']) {
    state = add(state, '青源平台｜订单号 FL0829-2267\n退款到账199元 退款流水 RF-001', id);
    state = act(state, { type: 'assign-material', materialId: id });
  }
  assert.deepEqual(buildRefundReview(state.paymentReview).map(r => r.duplicate), [false, true]);
});

test('退款待归属/跨单不混入，撤回和替换立即更新记录来源', () => {
  let state = act(add(), { type: 'establish-target', materialId: 'a' });
  state = add(state, '青源平台｜订单号 FL0829-2267\n退款到账199元', 'r');
  assert.equal(buildRefundReview(state.paymentReview)[0].scope, 'unassigned');
  state = act(state, { type: 'assign-material', materialId: 'r' });
  assert.equal(buildRefundReview(state.paymentReview)[0].scope, 'current');
  state = act(state, { type: 'unassign-material', id: 'r' });
  assert.equal(buildRefundReview(state.paymentReview)[0].scope, 'unassigned');
  state = act(state, { type: 'replace-material', id: 'r', title: '新版', text: '退款未到账' });
  assert.equal(buildRefundReview(state.paymentReview)[0].version, 2);
  assert.equal(buildRefundReview(state.paymentReview)[0].cents, null);
});

test('客服将退款、否定记录、跨行售后状态和退款入账区分来源与阶段', () => {
  const samples = [
    ['客服：这边会为您退款 310 元，请留意。', 'promise', 'future'],
    ['客服：目前还没有退款到账的记录。', 'received', 'negative'],
    ['退款申请280.00元\n状态：已提交，待商家处理', 'request', 'pending'],
    ['退款入账250.00元\n入账时间2026-12-01\n状态：已入账', 'received', 'record'],
    ['商户：江岸电器\n入账199.00元\n摘要：退款', 'received', 'record'],
  ];
  for (const [text, kind, status] of samples) {
    const records = buildRefundReview(add(undefined, text).paymentReview);
    assert.equal(records[0].kind, kind); assert.equal(records[0].status, status);
    assert.equal(records[0].scope, 'unassigned');
  }
  const record = buildRefundReview(add(undefined, '客服说退款299元，买家问不是320元吗？').paymentReview)[0];
  assert.deepEqual(record.amounts.map(a => a.cents), [29900, 32000]);
  assert.equal(record.cents, null);
});

test('拟申请不是已提交，已退款不推导账户到账，银行入账只关联明确相邻摘要', () => {
  for (const text of ['客服可以帮您申请退款299元', '客服拟申请退款299元']) {
    const r = buildRefundReview(add(undefined, text).paymentReview)[0];
    assert.equal(r.kind, 'promise'); assert.equal(r.status, 'future');
  }
  assert.equal(buildRefundReview(add(undefined, '已退款199元').paymentReview)[0].status, 'uncertain');
  const bank = buildRefundReview(add(undefined, '日期2026-12-01\n入账199元\n摘要：退款').paymentReview);
  assert.equal(bank.length, 1); assert.match(bank[0].quote, /入账199元\n摘要：退款/);
  const separate = buildRefundReview(add(undefined, '入账299元\n\n另一笔记录\n摘要：退款').paymentReview);
  assert.ok(separate.every(r => r.cents !== 29900));
});

test('未入账、没入账和待入账与未到账同等保守处理', () => {
  for (const text of ['退款未入账199元', '退款没入账199元', '退款没有入账199元', '退款未实际入账199元',
    '退款入账199元\n状态：未入账']) {
    assert.equal(buildRefundReview(add(undefined, text).paymentReview)[0].status, 'negative');
  }
  for (const text of ['退款待入账199元', '退款待到账199元', '退款入账199元\n状态：待入账']) {
    assert.equal(buildRefundReview(add(undefined, text).paymentReview)[0].status, 'pending');
  }
});
