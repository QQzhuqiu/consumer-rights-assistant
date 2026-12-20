import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAISummaryInput, summarySnapshotKey } from '@/lib/ai-summary-input';
import { generateAnalysisInput } from '@/lib/analysis-input';
import { validateAISummaryInput, buildUserPrompt } from '@/lib/ai-summary-prompt';
import { projectionRevisionKey } from '@/lib/payment-review';
import { buildFactSheet } from '@/lib/fact-sheet';
import {
  createTransaction,
  updateTransactionPayment,
  updateTransactionFields,
  transactionFields,
  type TransactionState,
} from '@/lib/transaction-state';
import type { PaymentAction } from '@/types/payment-review';

const first = '平台：山岚商场\n订单号：ML2026-9204\n支付流水：PAY2026-9305\n支付完成 2026-11-12 12:31:00\n人民币\n整单实付总额 137.45 元';
const second = first.replace('137.45', '127.45');
const act = (state: TransactionState, action: PaymentAction) => updateTransactionPayment(state, action);
function withTarget() {
  let state = createTransaction('own', 1);
  state = act(state, { type: 'add-material', id: 'local-a', title: '原文A', text: first });
  return act(state, { type: 'establish-target', materialId: 'local-a' });
}
function chooseFirst(state: TransactionState) {
  const material = state.paymentReview.materials[0];
  state = act(state, {
    type: 'select-amount',
    candidateRef: { materialId: material.id, version: material.version, candidateId: material.candidates[0].id },
    reason: '人工核对的本地理由',
  });
  return act(state, { type: 'confirm-amount' });
}

test('指定当前订单后统一金额投影接管事实，原字段和批量确认不能成为第二条事实', () => {
  let state = createTransaction('own', 1);
  state = updateTransactionFields(state, state.fields.map((field) => field.key === 'amount'
    ? { ...field, value: '899', source: 'user', confirmed: true, basis: { kind: 'memory' } }
    : field));
  state = act(state, { type: 'add-material', id: 'local-a', title: '原文A', text: first });
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.value, '899');
  state = act(state, { type: 'establish-target', materialId: 'local-a' });
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.confirmed, false);
  state = updateTransactionFields(state, transactionFields(state).map((field) => ({
    ...field, confirmed: true, ...(field.key === 'amount' ? { value: '999' } : {}),
  })));
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.value, null);
  state = chooseFirst(state);
  const fields = transactionFields(state);
  assert.deepEqual(generateAnalysisInput(fields).confirmedFields.filter((field) => field.key === 'amount').map((field) => field.value), ['137.45']);
  const input = buildAISummaryInput(fields, state.userContext, {}, buildFactSheet(state).facts);
  const validated = validateAISummaryInput(JSON.parse(JSON.stringify(input)));
  assert.equal(validated.ok, true);
  assert.deepEqual(input.confirmedFields.filter((field) => field.key === 'amount').map((field) => [field.value, field.sourceKind]), [['137.45 CNY', 'rule-text']]);
  assert.doesNotMatch(JSON.stringify(input), /899|999|ML2026|PAY2026|local-a|原文A|人工核对的本地理由/);
  if (validated.ok) assert.match(buildUserPrompt(validated.input), /137\.45.*规则提取文本/);
});

test('归入冲突或搁置后，所有事实输入均不引用旧金额；选择一项后仅有一个结论', () => {
  let state = chooseFirst(withTarget());
  state = act(state, { type: 'add-material', id: 'local-b', title: '原文B', text: second });
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.confirmed, true);
  state = act(state, { type: 'assign-material', materialId: 'local-b' });
  state = act(state, { type: 'defer-conflict' });
  const fields = transactionFields(state);
  assert.equal(fields.find((field) => field.key === 'amount')!.value, '137.45');
  assert.equal(generateAnalysisInput(fields).confirmedFields.some((field) => field.key === 'amount'), false);
  assert.equal(buildAISummaryInput(fields, state.userContext, {}, buildFactSheet(state).facts).confirmedFields.some((field) => field.key === 'amount'), false);
  state = chooseFirst(state);
  assert.equal(buildAISummaryInput(transactionFields(state), state.userContext, {}, buildFactSheet(state).facts).confirmedFields.filter((field) => field.key === 'amount').length, 1);
  assert.equal(state.paymentReview.materials.filter((material) => material.assigned).length, 2);
});

test('无关待分配材料不使摘要失效，选中依据同值替换必须撤回确认并改变本地快照', () => {
  let state = chooseFirst(withTarget());
  const snapshot = (current: TransactionState) => summarySnapshotKey(
    buildAISummaryInput(transactionFields(current), current.userContext, {}, buildFactSheet(current).facts),
    projectionRevisionKey(current.paymentReview),
  );
  const before = snapshot(state);
  state = act(state, { type: 'add-material', id: 'unrelated', title: '另一订单', text: first.replace('ML2026-9204', 'ML2026-9206') });
  assert.equal(snapshot(state), before);
  state = act(state, { type: 'replace-material', id: 'local-a', title: '同值新原文', text: first });
  assert.notEqual(snapshot(state), before);
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.confirmed, false);
  assert.equal(transactionFields(state).find((field) => field.key === 'amount')!.value, '137.45');
  assert.equal(state.paymentReview.materials[0].history.length, 1);
});

test('示例模式不能通过文本动作混入本人的多凭证状态', () => {
  const state = createTransaction('demo', 1);
  assert.equal(act(state, { type: 'add-material', id: 'own-material', title: '原文', text: first }), state);
});
