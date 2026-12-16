import assert from 'node:assert/strict';
import test from 'node:test';

import {
  changeTransactionMaterial,
  confirmOrderField,
  createTransaction,
  hasOrderIdConflict,
  hasTransactionContent,
  transactionFields,
  updateTransactionFields,
  updateTransactionPayment,
  type TransactionState,
} from '@/lib/transaction-state';
import type { ExtractedField } from '@/types/extraction';

const originalMaterial = { id: 'synthetic-a', name: 'synthetic-899.png' };
const replacementMaterial = { id: 'synthetic-b', name: 'synthetic-869.png' };

function amountField(fields: ExtractedField[]) {
  const field = fields.find((item) => item.key === 'amount');
  assert.ok(field);
  return field;
}

test('a new own transaction is blank and has independent state from a confirmed demo', () => {
  const demo = createTransaction('demo', 1);
  const demoFields = demo.fields.map((field) => ({ ...field, confirmed: true }));
  const own = createTransaction('own', 2);
  assert.equal(amountField(demoFields).value, '299');
  assert.equal(own.id, 2);
  assert.equal(own.fields.length, 5);
  assert.ok(own.fields.every((field) =>
    field.value === null && !field.confirmed &&
    field.source === 'unconfirmed' && field.note === undefined && field.basis === undefined,
  ));
  assert.ok(Object.values(own.userContext).every((value) => value === ''));
  assert.equal(own.material, null);
  assert.equal(hasTransactionContent(own), false);
  assert.equal(amountField(demo.fields).confirmed, false);
});

test('own transaction rejects both sample restoration and mock result injection', () => {
  const own = createTransaction('own', 1);
  const fixture = createTransaction('demo', 2).fields;
  assert.equal(updateTransactionFields(own, fixture), own);
  assert.equal(updateTransactionFields(own, fixture.map((field) => ({
    ...field, source: 'mock',
  }))), own);
  assert.ok(own.fields.every((field) => field.value === null));
});

test('an entered draft, a confirmed unknown, a statement or a material makes work replaceable', () => {
  const blank = createTransaction('own', 1);
  assert.equal(hasTransactionContent(blank), false);
  assert.equal(hasTransactionContent({
    ...blank,
    fields: blank.fields.map((field) => field.key === 'amount'
      ? { ...field, value: '899', source: 'user' }
      : field),
  }), true);
  assert.equal(hasTransactionContent({
    ...blank,
    fields: blank.fields.map((field) => field.key === 'amount'
      ? { ...field, confirmed: true }
      : field),
  }), true);
  assert.equal(hasTransactionContent({
    ...blank,
    userContext: { ...blank.userContext, incidentDescription: '独立陈述' },
  }), true);
  assert.equal(hasTransactionContent({ ...blank, material: originalMaterial }), true);
});

test('replacing material retains 899 as a draft with its old basis and keeps independent facts', () => {
  const blank = createTransaction('own', 1);
  const original = {
    ...changeTransactionMaterial(blank, originalMaterial),
    fields: blank.fields.map((field): ExtractedField => field.key === 'amount'
      ? {
        ...field, value: '899', confirmed: true, source: 'user',
        basis: {
          kind: 'material', materialId: originalMaterial.id,
          materialName: originalMaterial.name, status: 'current',
        },
      }
      : field.key === 'merchantName'
        ? { ...field, value: '记忆中的店铺', confirmed: true, source: 'user', basis: { kind: 'memory' } }
        : field),
    userContext: { ...blank.userContext, incidentDescription: '独立陈述原文' },
  };
  const next = changeTransactionMaterial(original, replacementMaterial);
  const amount = amountField(next.fields);
  assert.equal(amount.value, '899');
  assert.equal(amount.confirmed, false);
  assert.deepEqual(amount.basis, {
    kind: 'material', materialId: originalMaterial.id,
    materialName: originalMaterial.name, status: 'replaced',
  });
  assert.equal(next.fields.find((field) => field.key === 'merchantName')?.confirmed, true);
  assert.equal(next.userContext, original.userContext);
  assert.equal(next.userContext.incidentDescription, '独立陈述原文');
  assert.equal(next.evidenceVersion, original.evidenceVersion + 1);
  assert.equal(amountField(original.fields).confirmed, true);
});

test('removing material withdraws its support without deleting the entered value', () => {
  let state = changeTransactionMaterial(createTransaction('own', 1), originalMaterial);
  state = {
    ...state,
    fields: state.fields.map((field): ExtractedField => field.key === 'amount'
      ? {
        ...field, value: '899', confirmed: true, source: 'user',
        basis: {
          kind: 'material', materialId: originalMaterial.id,
          materialName: originalMaterial.name, status: 'current',
        },
      }
      : field),
  };
  const removed = changeTransactionMaterial(state, null);
  const amount = amountField(removed.fields);
  assert.equal(removed.material, null);
  assert.equal(amount.value, '899');
  assert.equal(amount.confirmed, false);
  assert.equal(amount.basis?.kind, 'material');
  assert.equal(amount.basis?.kind === 'material' ? amount.basis.status : undefined, 'removed');
});

test('same material or demo file choice cannot silently rewrite transaction state', () => {
  const own = changeTransactionMaterial(createTransaction('own', 1), originalMaterial);
  assert.equal(changeTransactionMaterial(own, { ...originalMaterial }), own);
  const demo = createTransaction('demo', 2);
  assert.equal(changeTransactionMaterial(demo, originalMaterial), demo);
  assert.equal(demo.material, null);
});

function withWrittenOrder() {
  const state = changeTransactionMaterial(createTransaction('own', 1), originalMaterial);
  return updateTransactionFields(state, state.fields.map((field): ExtractedField => {
    if (field.key === 'merchantName') return {
      ...field, source: 'user', value: '林间茶具', confirmed: true,
      basis: { kind: 'material', materialId: originalMaterial.id, materialName: originalMaterial.name, status: 'current' },
    };
    if (field.key === 'orderId' || field.key === 'itemName') return {
      ...field, source: 'user', value: field.key === 'orderId' ? 'ORD-1268' : '白瓷盖碗',
      confirmed: field.key === 'orderId', basis: { kind: 'memory' },
    };
    return field;
  }));
}

function targetOrder(state: TransactionState, materialId: string, platform: string, orderId: string) {
  const added = updateTransactionPayment(state, {
    type: 'add-material', id: materialId, title: '合成订单',
    text: `平台：${platform}\n订单号：${orderId}\n支付流水：PAY-${materialId}\n支付时间 2026-12-10 12:00\n人民币\n整单实付 79.20 元`,
  });
  return updateTransactionPayment(added, { type: 'establish-target', materialId });
}

test('切换订单保留原有值，批量操作不能恢复旧确认，逐项确认仍检查依据和订单号', () => {
  const first = targetOrder(withWrittenOrder(), 'old', '青山商城', 'ORD-1268');
  const changed = targetOrder(first, 'new', '青山商城', 'ORD-9961');
  assert.equal(changed.paymentReview.target?.identity.orderId?.value, 'ORD-9961');
  assert.match(changed.paymentReview.notice, /逐项核对/);
  assert.deepEqual(changed.orderReviewKeys, ['merchantName', 'itemName', 'orderId']);
  assert.equal(hasOrderIdConflict(changed), true);
  assert.equal(changed.fields.find((field) => field.key === 'merchantName')?.value, '林间茶具');
  assert.equal(transactionFields(changed).some((field) => field.confirmed), false);
  const bulk = updateTransactionFields(changed, changed.fields.map((field) => ({ ...field, confirmed: true })));
  assert.deepEqual(transactionFields(bulk).filter((field) => field.confirmed).map((field) => field.key),
    ['transactionDate']);
  assert.equal(confirmOrderField(bulk, 'orderId'), bulk);
  const replaced = changeTransactionMaterial(bulk, replacementMaterial);
  assert.equal(confirmOrderField(replaced, 'merchantName'), replaced);
  const reviewed = confirmOrderField(bulk, 'merchantName');
  assert.equal(reviewed.fields.find((field) => field.key === 'merchantName')?.confirmed, true);
  assert.deepEqual(reviewed.orderReviewKeys, ['itemName', 'orderId']);
  const corrected = updateTransactionFields(reviewed, reviewed.fields.map((field) =>
    field.key === 'orderId' ? { ...field, value: 'ORD-9961' } : field));
  assert.equal(hasOrderIdConflict(corrected), false);
  assert.deepEqual(confirmOrderField(corrected, 'orderId').orderReviewKeys, ['itemName']);
  const cleared = updateTransactionFields(reviewed, reviewed.fields.map((field) =>
    field.key === 'itemName' ? { ...field, value: null } : field));
  assert.deepEqual(cleared.orderReviewKeys, ['orderId']);
});

test('同一订单重选依据保留手填确认，订单号相同但平台不同则退回草稿', () => {
  const first = targetOrder(withWrittenOrder(), 'first', '青山商城', 'ORD-1268');
  const same = targetOrder(first, 'other', '青山商城', 'ORD-1268');
  assert.equal(same.fields.find((field) => field.key === 'merchantName')?.confirmed, true);
  assert.deepEqual(same.orderReviewKeys, []);
  const another = targetOrder(same, 'third', '白鹭商城', 'ORD-1268');
  assert.equal(another.fields.find((field) => field.key === 'merchantName')?.confirmed, false);
  assert.equal(hasOrderIdConflict(another), false);
  assert.ok(another.orderReviewKeys.includes('merchantName'));
});

test('首次指定遇到已确认的不同手填编号会撤销确认，失败的指定不改变当前草稿', () => {
  const original = withWrittenOrder();
  const invalid = targetOrder(original, 'incomplete', '青山商城', '***1268');
  assert.equal(invalid.paymentReview.target, null);
  assert.equal(invalid.fields, original.fields);
  const first = targetOrder(invalid, 'new', '青山商城', 'ORD-9961');
  assert.equal(hasOrderIdConflict(first), true);
  assert.equal(first.fields.some((field) => field.confirmed), false);
  assert.equal(first.fields.find((field) => field.key === 'orderId')?.value, 'ORD-1268');
  const initial = targetOrder(createTransaction('own', 1), 'initial', '青山商城', 'ORD-9961');
  const contradictory = updateTransactionFields(initial, initial.fields.map((field) => field.key === 'orderId'
    ? { ...field, source: 'user', value: 'ORD-1268', confirmed: true } : field));
  assert.equal(hasOrderIdConflict(contradictory), true);
  assert.equal(contradictory.fields.find((field) => field.key === 'orderId')?.confirmed, false);
});
