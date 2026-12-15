import assert from 'node:assert/strict';
import test from 'node:test';

import {
  changeTransactionMaterial,
  createTransaction,
  hasTransactionContent,
  updateTransactionFields,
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
