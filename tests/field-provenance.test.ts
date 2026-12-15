import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFieldEdit,
  canConfirmField,
  createBlankFields,
  formatFieldBasis,
  invalidateMaterialFields,
} from '@/lib/field-provenance';
import type { ExtractedField, FieldBasis } from '@/types/extraction';

const oldMaterial: FieldBasis = {
  kind: 'material',
  materialId: 'material-a',
  materialName: '合成订单-899.png',
  status: 'current',
};
const newMaterial: FieldBasis = {
  kind: 'material',
  materialId: 'material-b',
  materialName: '合成订单-869.png',
  status: 'current',
};

function amountField(): ExtractedField {
  return {
    key: 'amount',
    label: '金额',
    value: '899',
    source: 'user',
    confidence: 'unknown',
    confirmed: true,
    basis: { ...oldMaterial },
  };
}

test('本人交易五字段均为空白且没有样例值、备注、确认或依据', () => {
  const fields = createBlankFields();
  assert.deepEqual(fields.map((field) => field.key), [
    'merchantName', 'itemName', 'amount', 'transactionDate', 'orderId',
  ]);
  for (const field of fields) {
    assert.equal(field.value, null);
    assert.equal(field.source, 'unconfirmed');
    assert.equal(field.confidence, 'unknown');
    assert.equal(field.confirmed, false);
    assert.equal(Object.hasOwn(field, 'note'), false);
    assert.equal(Object.hasOwn(field, 'basis'), false);
  }
  assert.notEqual(fields[0], createBlankFields()[0]);
});

test('原样保存与首尾空格不重写来源、置信度、确认、备注或材料依据', () => {
  const field: ExtractedField = { ...amountField(), confidence: 'low', note: '保留既有信息' };
  assert.equal(applyFieldEdit(field, ' 899 '), field);
  assert.deepEqual(field.basis, oldMaterial);
  assert.equal(field.confirmed, true);
  const blank = createBlankFields()[0];
  assert.equal(applyFieldEdit(blank, ' '), blank);
});

test('没有显式选择材料时手填只建立记忆依据，修改后撤销确认', () => {
  const blank = createBlankFields().find((field) => field.key === 'amount')!;
  const edited = applyFieldEdit(blank, '899');
  assert.equal(edited.value, '899');
  assert.equal(edited.source, 'user');
  assert.equal(edited.confirmed, false);
  assert.deepEqual(edited.basis, { kind: 'memory' });
  assert.match(formatFieldBasis(edited), /你手动填写.*凭记忆/);
  assert.equal(blank.value, null);
});

test('替换和删除仅撤销相关字段确认，保留旧值、原材料引用与独立记忆字段', () => {
  for (const status of ['replaced', 'removed'] as const) {
    const amount = amountField();
    const independent: ExtractedField = {
      ...amountField(), key: 'merchantName', label: '商家名称', value: '合成商家',
      basis: { kind: 'memory' },
    };
    const another: ExtractedField = { ...amountField(), basis: { ...newMaterial } };
    const output = invalidateMaterialFields([amount, independent, another], 'material-a', status);
    assert.equal(output[0].value, '899');
    assert.equal(output[0].confirmed, false);
    assert.deepEqual(output[0].basis, { ...oldMaterial, status });
    assert.equal(canConfirmField(output[0]), false);
    assert.match(formatFieldBasis(output[0]), status === 'replaced' ? /原依据.*已替换/ : /原依据.*已移除/);
    assert.equal(output[1], independent);
    assert.equal(output[2], another);
    assert.equal(amount.confirmed, true);
    assert.deepEqual(amount.basis, oldMaterial);
  }
});

test('旧材料草稿原样保存或只改值均不能直接恢复确认资格', () => {
  const [stale] = invalidateMaterialFields([amountField()], 'material-a', 'replaced');
  assert.equal(applyFieldEdit(stale, '899'), stale);
  const modified = applyFieldEdit(stale, '869');
  assert.equal(modified.value, '869');
  assert.equal(modified.confirmed, false);
  assert.deepEqual(modified.basis, { ...oldMaterial, status: 'replaced' });
  assert.equal(canConfirmField(modified), false);
});

test('显式重新核对新材料后可确认 869，显式改选记忆亦需重新确认', () => {
  const [stale] = invalidateMaterialFields([amountField()], 'material-a', 'replaced');
  const reviewed = applyFieldEdit(stale, '869', newMaterial);
  assert.equal(reviewed.value, '869');
  assert.equal(reviewed.confirmed, false);
  assert.deepEqual(reviewed.basis, newMaterial);
  assert.equal(canConfirmField(reviewed), true);
  const memory = applyFieldEdit(amountField(), '899', { kind: 'memory' });
  assert.equal(memory.confirmed, false);
  assert.equal(canConfirmField(memory), true);
});
