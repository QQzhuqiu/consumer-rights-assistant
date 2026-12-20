import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAISummaryInput, summaryInputFingerprint } from '@/lib/ai-summary-input';
import { buildLocalSummary } from '@/lib/ai-summary-local';
import { buildUserPrompt, validateAISummaryInput } from '@/lib/ai-summary-prompt';
import { buildFactSheet } from '@/lib/fact-sheet';
import { comparePaymentReview } from '@/lib/payment-review';
import {
  changeTransactionMaterial, createTransaction, transactionFields,
  updateTransactionFields, updateTransactionPayment as act, type TransactionState,
} from '@/lib/transaction-state';

function paid(currency: 'USD' | 'CNY') {
  const text = [
    '平台：海湾集市', '订单号 HW0620-8412｜支付流水 PF0620-9751',
    `支付完成 2026-06-20 18:20:00｜${currency}`, `整单实付总额 96.00 ${currency}`,
  ].join('\n');
  let state = act(createTransaction('own', 1), {
    type: 'add-material', id: 'private-material', title: '本机标题', text,
  });
  state = act(state, { type: 'establish-target', materialId: 'private-material' });
  const candidate = comparePaymentReview(state.paymentReview).totals[0]!;
  state = act(state, {
    type: 'select-amount', candidateRef: candidate.ref, reason: '只留本机的核对理由',
  });
  return act(state, { type: 'confirm-amount' });
}

const inputFor = (state: TransactionState) => buildAISummaryInput(
  transactionFields(state), state.userContext, {}, buildFactSheet(state).facts,
);

for (const currency of ['USD', 'CNY'] as const) {
  test(`${currency}整单实付在事实单、预览输入、JSON请求、prompt及本机回退中保持同一语义`, () => {
    const state = paid(currency);
    const fact = buildFactSheet(state).facts.find(row => row.key === 'amount')!;
    const preview = inputFor(state);
    const request = JSON.parse(JSON.stringify(preview));
    const validated = validateAISummaryInput(request);
    assert.equal(validated.ok, true);
    if (!validated.ok) throw Error('Expected valid summary request');
    assert.deepEqual(preview.confirmedFields, [{
      key: 'amount', label: fact.label, value: fact.value, sourceKind: 'rule-text',
    }]);
    assert.equal(fact.label, '整单实付');
    assert.equal(fact.value, `96.00 ${currency}`);
    assert.deepEqual(validated.input, preview);
    assert.ok(buildUserPrompt(validated.input).includes(`整单实付：96.00 ${currency}`));
    assert.ok(buildLocalSummary(validated.input).knownInfo.includes(`规则提取文本：整单实付 — 96.00 ${currency}`));
    assert.doesNotMatch(JSON.stringify(request), /HW0620|PF0620|private-material|本机标题|核对理由|整单实付总额/);
    assert.deepEqual(Object.keys(request.confirmedFields[0]).sort(), ['key', 'label', 'sourceKind', 'value']);
  });
}

test('无币种截图手填仍为普通金额，摘要请求及本机回退不补币种或整单含义', () => {
  let state = changeTransactionMaterial(createTransaction('own', 2), {
    id: 'local-image', name: '不发送的截图.png', kind: 'image',
  });
  state = updateTransactionFields(state, state.fields.map(field => field.key === 'amount' ? {
    ...field, value: '96.00', confirmed: true, source: 'user',
    basis: { kind: 'material', materialId: 'local-image', materialName: '不发送的截图.png', status: 'current' },
  } : field));
  const input = inputFor(state);
  const fact = buildFactSheet(state).facts[0];
  assert.deepEqual(input.confirmedFields, [{
    key: 'amount', label: fact.label, value: fact.value, sourceKind: 'material-manual',
  }]);
  assert.equal(fact.label, '金额');
  assert.equal(fact.value, '96.00');
  const validated = validateAISummaryInput(JSON.parse(JSON.stringify(input)));
  assert.equal(validated.ok, true);
  assert.doesNotMatch(JSON.stringify([input, buildLocalSummary(input)]), /整单实付|CNY|USD|人民币|截图\.png|local-image/);
});

test('撤回、换版、未确认金额及外部编辑阻塞均不能沿用旧实付事实行', () => {
  const state = paid('USD');
  const staleFacts = buildFactSheet(state).facts;
  const selectedRef = state.paymentReview.decision!.candidateRef;
  const pending = act(state, { type: 'select-amount', candidateRef: selectedRef, reason: '修改后的理由' });
  for (const changed of [
    act(state, { type: 'unassign-material', id: 'private-material' }),
    act(state, { type: 'remove-material', id: 'private-material' }),
    act(state, { type: 'replace-material', id: 'private-material', title: '', text: state.paymentReview.materials[0].text }),
    pending,
  ]) {
    const input = inputFor(changed);
    assert.equal(input.confirmedFields.some(field => field.key === 'amount'), false);
    const stale = buildAISummaryInput(transactionFields(changed), changed.userContext, {}, staleFacts);
    assert.equal(stale.confirmedFields.some(field => field.key === 'amount'), false);
    assert.doesNotMatch(JSON.stringify(buildLocalSummary(input).knownInfo), /96\.00|USD/);
  }
  // 页面编辑中沿用现有守卫：字段全部退为未确认，旧事实行也不能绕过该守卫。
  const blockedFields = transactionFields(state).map(field => ({ ...field, confirmed: false }));
  assert.deepEqual(buildAISummaryInput(blockedFields, state.userContext, {}, staleFacts).confirmedFields, []);
  assert.notEqual(summaryInputFingerprint(inputFor(state)), summaryInputFingerprint(inputFor(paid('CNY'))));
  // 旧调用方若没有提供正式事实行，不能再发送丢币种的文本整单数字。
  assert.deepEqual(buildAISummaryInput(transactionFields(state), state.userContext, {}).confirmedFields, []);
});

test('摘要不另缩窄正式事实币种；显式GBP未获正式事实行时仍不发送', () => {
  let state = act(createTransaction('own', 3), {
    type: 'add-material', id: 'manual-gbp', title: '',
    text: '平台：海湾集市\n订单号 HW0620-8412｜支付流水 PF0620-9751\n支付完成 2026-06-20 18:20:00',
  });
  state = act(state, { type: 'correct-identity', id: 'manual-gbp', key: 'currency', value: 'GBP' });
  state = act(state, { type: 'add-candidate', id: 'manual-gbp', cents: 9600, currency: 'GBP', meaning: 'paid-total' });
  state = act(state, { type: 'establish-target', materialId: 'manual-gbp' });
  const candidate = comparePaymentReview(state.paymentReview).totals[0]!;
  state = act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '' });
  state = act(state, { type: 'confirm-amount' });
  assert.equal(state.paymentReview.decision?.currency, 'GBP');
  assert.equal(state.paymentReview.decision?.status, 'confirmed');
  // 当前正式事实单只支持五种币种；本轮不扩展GBP的产品或正式导出支持。
  assert.equal(buildFactSheet(state).facts.length, 0);
  assert.deepEqual(inputFor(state).confirmedFields, []);
  // 隔离摘要适配层契约：若将来正式事实层明示提供GBP行，摘要不再重复以五币种静默过滤。
  const formalFact = { key: 'amount' as const, label: '整单实付', value: '96.00 GBP', basis: '本机已验证的正式行' };
  const fields = transactionFields(state);
  const input = buildAISummaryInput(fields, state.userContext, {}, [formalFact]);
  assert.deepEqual(input.confirmedFields, [{
    key: 'amount', label: '整单实付', value: '96.00 GBP', sourceKind: 'material-manual',
  }]);
  assert.ok(buildLocalSummary(input).knownInfo.includes('对照材料手填：整单实付 — 96.00 GBP'));
  for (const value of ['95.00 GBP', '96.00 GBP 其他原文']) {
    assert.deepEqual(buildAISummaryInput(fields, state.userContext, {}, [{ ...formalFact, value }]).confirmedFields, []);
  }
});
