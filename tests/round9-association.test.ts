import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMaterialAssociationCards, findEarlierIdenticalMaterial } from '@/lib/material-association';
import { comparePaymentReview, createPaymentReviewState, effectivePaymentField, paymentReducer } from '@/lib/payment-review';
import type { PaymentReviewState } from '@/types/payment-review';

const text = (order = 'AS0614-5028', amount = '412.00', extra = '') =>
  `平台：合成集市\n订单号 ${order}｜支付流水 PY0614-7741\n支付完成 2026-06-14 16:02:00｜人民币\n整单实付总额 ${amount} 元${extra}`;
const add = (state: PaymentReviewState, id: string, raw: string, title = id) =>
  paymentReducer(state, { type: 'add-material', id, text: raw, title });
const start = () => add(createPaymentReviewState(), 'first', text());

test('尚未指定订单时按材料编号说明参照，不声称已使用或指导归入不匹配材料', () => {
  const state = add(start(), 'other-order', text('AS0614-5029'));
  const before = structuredClone(state);
  const [card] = buildMaterialAssociationCards(state);
  assert.equal(card.material.number, 2);
  assert.equal(card.base.number, 1);
  assert.equal(card.assessment.status, 'different-order');
  assert.match(card.title, /材料 2/);
  assert.match(card.scope, /参照材料 1.*尚未指定当前订单/);
  assert.doesNotMatch(card.scope, /只使用|已归入材料/);
  assert.doesNotMatch(card.actionHint, /合并|确认后以/);
  assert.match(card.actionHint, /整理材料 → 材料与来源/);
  assert.deepEqual(state, before);
});

test('已有多份归属时列出全部已归入编号，并区分新材料和当前订单的参照', () => {
  let state = add(start(), 'same-order', text(undefined, '402.00'));
  state = paymentReducer(state, { type: 'join-materials', baseMaterialId: 'first', materialId: 'same-order' });
  state = add(state, 'different', text('AS0614-9999'));
  const [card] = buildMaterialAssociationCards(state);
  assert.match(card.title, /材料 3/);
  assert.match(card.scope, /当前订单（参照材料 1）；已归入材料 1、2/);
  assert.doesNotMatch(card.scope, /只使用材料 1/);
  assert.notEqual(card.assessment.status, 'match');
  assert.doesNotMatch(card.actionHint, /合并|归入后/);
});

test('明确的单份非金额整理不会显示为已指定订单，合法同单仍需显式归入', () => {
  let state = add(start(), 'receipt', text(undefined, '402.00'));
  state = paymentReducer(state, { type: 'select-standalone', materialId: 'first' });
  const [card] = buildMaterialAssociationCards(state);
  assert.match(card.scope, /单独整理它的非金额信息.*尚未指定当前订单/);
  assert.equal(card.assessment.status, 'match');
  assert.match(card.actionHint, /确认后以材料 1 指定当前订单，并归入材料 2/);
  assert.equal(state.target, null);
  assert.equal(state.materials.some(material => material.assigned), false);
  const joined = paymentReducer(state, { type: 'join-materials', baseMaterialId: 'first', materialId: 'receipt' });
  assert.equal(joined.materials.every(material => material.assigned), true);
  assert.equal(comparePaymentReview(joined).conflict, true);
  assert.equal(joined.decision, null);
});

test('只有完全相同的当前原文才标为重复，不以标题、同额或空白归一判断', () => {
  let state = add(start(), 'duplicate', text(), '不同标题');
  state = add(state, 'same-amount', text(undefined, '412.00', '\n说明：另一份内容'));
  state = add(state, 'whitespace', `${text()}\n`);
  const cards = buildMaterialAssociationCards(state);
  assert.equal(cards[0].duplicateOf?.id, 'first');
  assert.equal(cards[1].duplicateOf, undefined);
  assert.equal(cards[2].duplicateOf, undefined);
  assert.equal(cards.every(card => card.assessment.status === 'match'), true);
  assert.equal(state.materials.length, 4);
  assert.equal(state.materials.some(material => material.removed || material.assigned), false);
});

test('重复件仍需主动移除，复用移除动作保留原件与原文记录，不将两份同额变成冲突', () => {
  let state = add(start(), 'duplicate', text(), '订单（重贴）');
  const duplicate = buildMaterialAssociationCards(state)[0].material;
  assert.equal(duplicate.removed, false);
  state = paymentReducer(state, { type: 'join-materials', baseMaterialId: 'first', materialId: duplicate.id });
  assert.equal(comparePaymentReview(state).conflict, false);
  assert.equal(comparePaymentReview(state).totals.length, 2);
  state = paymentReducer(state, { type: 'remove-material', id: duplicate.id });
  assert.equal(state.materials[0].removed, false);
  assert.equal(state.materials[0].assigned, true);
  assert.equal(state.materials[1].removed, true);
  assert.equal(state.materials[1].text, text());
  assert.equal(comparePaymentReview(state).totals.length, 1);
});

test('已移除或已换版的旧原文不能继续充当重复依据', () => {
  let state = add(start(), 'duplicate', text());
  state = paymentReducer(state, { type: 'remove-material', id: 'first' });
  assert.equal(findEarlierIdenticalMaterial(state.materials, state.materials[1]), undefined);
  state = add(createPaymentReviewState(), 'first', text());
  state = add(state, 'duplicate', text());
  state = paymentReducer(state, { type: 'replace-material', id: 'first', title: '换版', text: `${text()}\n新版说明` });
  assert.equal(findEarlierIdenticalMaterial(state.materials, state.materials[1]), undefined);
  assert.equal(state.materials[0].history.length, 1);
});

function confirmedFirst(): PaymentReviewState {
  let state = paymentReducer(start(), { type: 'establish-target', materialId: 'first' });
  const material = state.materials[0];
  const candidate = material.candidates.find(entry => entry.meaning === 'paid-total')!;
  state = paymentReducer(state, {
    type: 'select-amount',
    candidateRef: { materialId: material.id, version: material.version, candidateId: candidate.id },
    reason: '',
  });
  return paymentReducer(state, { type: 'confirm-amount' });
}

test('未确认实付时去掉未归入重复件，不声称撤销了已确认实付', () => {
  const state = add(start(), 'duplicate', text(), '重贴');
  const next = paymentReducer(state, { type: 'remove-material', id: 'duplicate' });
  assert.equal(next.notice, '材料已移除，旧记录保留。');
  assert.equal(next.decision, null);
  assert.equal(effectivePaymentField(next).confirmed, false);
});

test('已有有效实付时去掉未归入重复件，明确保留现有确认且不改变依据', () => {
  const state = add(confirmedFirst(), 'duplicate', text(), '重贴');
  const next = paymentReducer(state, { type: 'remove-material', id: 'duplicate' });
  assert.equal(next.notice, '材料已移除；当前已确认实付不变，旧记录保留。');
  assert.equal(effectivePaymentField(next).confirmed, true);
  assert.deepEqual(next.decision, state.decision);
  assert.equal(next.decisionRevision, state.decisionRevision);
});

test('移除真正支持已确认实付的依据，明确失效而不自动采信剩余同额', () => {
  let state = add(confirmedFirst(), 'same-amount', `${text()}\n说明：另一份记录`);
  state = paymentReducer(state, { type: 'assign-material', materialId: 'same-amount' });
  assert.equal(effectivePaymentField(state).confirmed, true);
  const next = paymentReducer(state, { type: 'remove-material', id: 'first' });
  assert.equal(next.notice, '材料已移除，已确认实付已失效，请重新核对；旧记录保留。');
  assert.equal(effectivePaymentField(next).confirmed, false);
  assert.equal(next.decision?.status, 'invalidated');
  assert.equal(next.decision?.candidateRef.materialId, 'first');
  assert.equal(comparePaymentReview(next).totals.length, 1);
});
