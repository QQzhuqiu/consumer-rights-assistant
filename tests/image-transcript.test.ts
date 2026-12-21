import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAISummaryInput } from '@/lib/ai-summary-input';
import { buildCommunicationInput } from '@/lib/communication';
import { buildFactSheet } from '@/lib/fact-sheet';
import { comparePaymentReview, parseTextMaterial } from '@/lib/payment-review';
import { makeTextField, textFieldSuggestions } from '@/lib/text-field-review';
import {
  changeTransactionMaterial as select, confirmReviewedFields, createTransaction, transactionFields,
  updateTransactionPayment as act, type TransactionState,
} from '@/lib/transaction-state';

const first = { id: 'image-a', kind: 'image' as const, name: '私密订单截图.png' };
const second = { id: 'image-b', kind: 'image' as const, name: '私密支付截图.jpg' };
const image = () => select(createTransaction('own', 42), first);
const add = (state: TransactionState, imageId = first.id, id = 'order', amount = '168.00') => act(state, {
  type: 'add-material', id, title: '图片转写', transcript: { imageId, corrected: true },
  text: ['平台：海风集市', '店铺：栀子灯具店', '订单号：YL1218-3705', '支付流水：LK1218-5624',
    '支付完成：2026-12-18 17:30:00', '币种：人民币', `整单实付：${amount} 元`].join('\n'),
});
function merchant(state: TransactionState) {
  const material = state.paymentReview.materials[0];
  const suggestion = textFieldSuggestions(material.text).find(s => s.key === 'merchantName')!;
  return confirmReviewedFields(state, makeTextField(state.fields, material, suggestion));
}
function outputs(state: TransactionState) {
  const { facts } = buildFactSheet(state);
  const summary = buildAISummaryInput(transactionFields(state), state.userContext, {}, facts);
  const communication = buildCommunicationInput(facts, 'payment-check');
  return [facts, summary.confirmedFields, communication.confirmedFields];
}

test('货币符号识别不清时不猜币种、不把小计当实付；仅明确校对后才给出实付候选', () => {
  const raw = '商品金额 69.90\n整单实付 #58.90';
  const unclear = parseTextMaterial('order', 1, '', raw);
  assert.equal(unclear.identity.currency, undefined);
  assert.equal(unclear.candidates.some(c => c.meaning === 'paid-total'), false);
  const corrected = parseTextMaterial('order', 1, '', raw.replace('#58.90', '58.90 元'));
  const paid = corrected.candidates.find(c => c.meaning === 'paid-total');
  assert.equal(paid?.cents, 5890);
  assert.equal(paid?.currency, 'CNY');
});

test('拒绝旧图迟到结果、PDF、示例及同图重复加入；加入转写本身不会确认任何事实', () => {
  for (const state of [select(image(), second), select(image(), null),
    select(image(), { ...first, id: 'pdf', kind: 'pdf' }), createTransaction('demo', -1)]) {
    assert.equal(add(state, state.material?.kind === 'pdf' ? 'pdf' : first.id), state);
  }
  const state = add(image());
  assert.equal(add(state, first.id, 'duplicate'), state);
  assert.equal(state.paymentReview.target, null);
  assert.equal(state.paymentReview.materials[0].assigned, false);
  assert.deepEqual(outputs(state), [[], [], []]);
});

test('校对文本确认后保留来源，换图、移除或换成 PDF 都撤销；不会传出材料 ID、文件名、原文或流水', () => {
  const state = merchant(add(image()));
  const results = outputs(state);
  assert.match(buildFactSheet(state).facts[0].basis, /^图片转写 1 · 版本 1/);
  for (const rows of results) assert.deepEqual(rows.map(row => row.value), ['栀子灯具店']);
  assert.doesNotMatch(JSON.stringify(results), /私密|image-a|YL1218|LK1218|整单实付：|168/);
  for (const next of [null, second, { id: 'pdf', name: '发票.pdf', kind: 'pdf' as const }]) {
    const changed = select(state, next);
    assert.equal(changed.paymentReview.materials[0].removed, true);
    assert.deepEqual(outputs(changed), [[], [], []]);
  }
});

test('明确保留上张文字后可同单核对；两图 168 和 158 仅为候选，撤回后不再用旧金额', () => {
  let state = add(select(merchant(add(image())), second, true), second.id, 'payment', '158.00');
  assert.equal(state.paymentReview.materials.filter(m => !m.removed).length, 2);
  assert.equal(state.paymentReview.target, null);
  state = act(state, { type: 'join-materials', baseMaterialId: 'order', materialId: 'payment' });
  const comparison = comparePaymentReview(state.paymentReview);
  assert.equal(comparison.differenceCents, 1000);
  assert.equal(comparison.conflict, true);
  assert.deepEqual(buildFactSheet(state).facts.map(r => r.key), ['merchantName']);
  const candidate = comparison.totals.find(c => c.cents === 15800)!;
  state = act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '仅本机核对原因' });
  assert.equal(buildFactSheet(state).facts.some(r => r.key === 'amount'), false);
  state = act(state, { type: 'confirm-amount' });
  assert.match(buildFactSheet(state).facts[1].basis, /^图片转写 2 · 版本 1/);
  for (const rows of outputs(state)) assert.deepEqual(rows.map(row => row.value), ['栀子灯具店', '158.00 CNY']);
  assert.doesNotMatch(JSON.stringify(outputs(state)), /仅本机核对原因|私密|image-b|YL1218|LK1218|168/);
  for (const rows of outputs(select(state, null))) assert.deepEqual(rows.map(row => row.value), ['栀子灯具店']);
});

test('替换文字时保留转写历史，手工替换的新版本不再标为原图转写', () => {
  const state = act(merchant(add(image())), {
    type: 'replace-material', id: 'order', title: '图片转写', text: '店铺：纸品书屋',
  });
  const next = state.paymentReview.materials[0];
  assert.equal(next.version, 2);
  assert.equal(next.transcript, undefined);
  assert.equal(next.history[0].transcript?.imageId, first.id);
  assert.deepEqual(outputs(state), [[], [], []]);
  const replacement = merchant(state);
  assert.match(buildFactSheet(replacement).facts[0].basis, /^文本材料 1 · 版本 2/);
  assert.equal(buildFactSheet(select(replacement, null)).facts[0].value, '纸品书屋');
});
