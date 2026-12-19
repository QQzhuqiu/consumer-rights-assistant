import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFactSheet } from '@/lib/fact-sheet';
import {
  changeTransactionMaterial, createTransaction, updateTransactionFields,
  updateTransactionPayment as act, type TransactionState,
} from '@/lib/transaction-state';
import type { ExtractionFieldKey } from '@/types/extraction';

const receipt = { id: 'local-private-871', name: '顾客姓名-1047.png' };
const order = '平台：云杏商城\n订单号：ORDER-1426\n支付流水：PAY-7135\n支付时间 2026-11-06 15:12\n人民币\n整单实付 736.29 元';

function enter(state: TransactionState, key: ExtractionFieldKey, value: string, confirmed = true) {
  const file = state.material;
  return updateTransactionFields(state, state.fields.map((field) => field.key === key ? {
    ...field, source: 'user', value, confirmed, note: '草稿备注-162',
    basis: file ? {
      kind: 'material', materialId: file.id, materialName: file.name, status: 'current',
    } : { kind: 'memory' },
  } : field));
}

function orderState() {
  let state = changeTransactionMaterial(createTransaction('own', 1), receipt);
  state = enter(state, 'merchantName', '云杏商行');
  state = enter(state, 'amount', '947.28');
  state = act(state, { type: 'add-material', id: 'text-a', title: '顾客姓名-667', text: order });
  return act(state, { type: 'establish-target', materialId: 'text-a' });
}

function choose(state: TransactionState, index = 0) {
  const material = state.paymentReview.materials[index];
  return act(state, {
    type: 'select-amount', reason: '私人理由，另一份回执 705.87',
    candidateRef: {
      materialId: material.id, version: material.version, candidateId: material.candidates[0].id,
    },
  });
}

test('示例、全空、只确认未知或订单号都不能生成正式文件', () => {
  const demo = createTransaction('demo', 1);
  const confirmedDemo = updateTransactionFields(demo, demo.fields.map((f) => ({ ...f, confirmed: true })));
  const blank = createTransaction('own', 2);
  const unknown = updateTransactionFields(blank, blank.fields.map((f) => ({ ...f, confirmed: true })));
  const onlyNumber = enter(blank, 'orderId', 'ORDER-1426');
  for (const state of [confirmedDemo, blank, unknown, onlyNumber]) {
    const sheet = buildFactSheet(state);
    assert.ok(sheet.blockedReason);
    assert.equal(sheet.canExport, false);
    assert.equal(sheet.facts.length + sheet.memories.length, 0);
    assert.doesNotMatch(JSON.stringify(sheet), /299|ORDER-1426/);
  }
});

test('已确认回忆单列，待核对金额、文件名、原始陈述、备注和编号不进文件', () => {
  let state = enter(createTransaction('own', 1), 'itemName', '收音机');
  state = changeTransactionMaterial(state, receipt);
  state = enter(state, 'merchantName', '云杏商行');
  state = enter(state, 'orderId', 'ORDER-1426');
  state = enter(state, 'amount', '173.56', false);
  state.userContext.incidentDescription = '陈述涉及另一单 905.45';
  const sheet = buildFactSheet(state);
  assert.deepEqual(sheet.facts.map((row) => row.value), ['云杏商行']);
  assert.match(sheet.facts[0].basis, /对照(?:截图|PDF)手填/);
  assert.deepEqual(sheet.memories.map((row) => row.value), ['收音机']);
  assert.match(sheet.gaps.join(''), /金额待核对/);
  assert.doesNotMatch(JSON.stringify(sheet), /173\.56|905\.45|顾客姓名|local-private|ORDER-|草稿备注|陈述涉及/);
  assert.equal(sheet.canExport, true);
});

test('换证、删除、同值重填和撤销确认均按当前依据处理', () => {
  let state = changeTransactionMaterial(createTransaction('own', 1), receipt);
  state = enter(state, 'amount', '1,234.50 元');
  assert.equal(buildFactSheet(state).facts[0].value, '1234.50 元');
  const after = changeTransactionMaterial(state, { id: 'new-file', name: 'new.png' });
  assert.doesNotMatch(JSON.stringify(buildFactSheet(after)), /1,?234/);
  assert.equal(buildFactSheet({ ...after, fields: state.fields }).canExport, false);
  const rechecked = enter(after, 'amount', '1234.50 元');
  assert.notEqual(buildFactSheet(rechecked).facts[0].basis, buildFactSheet(state).facts[0].basis);
  assert.equal(buildFactSheet(enter(rechecked, 'amount', '1234.50 元', false)).canExport, false);
  assert.equal(buildFactSheet(changeTransactionMaterial(rechecked, null)).canExport, false);
});

test('手填金额须为单个可精确解析的数值，不能截断或猜测币种和含义', () => {
  const state = createTransaction('own', 1);
  for (const value of ['2?6.00', '125.889', '300 或 299', '300元\n退款 299', '1234,00', '1e5', '-23', '90071992547409.92']) {
    const sheet = buildFactSheet(enter(state, 'amount', value));
    assert.equal(sheet.canExport, false, value);
    assert.doesNotMatch(JSON.stringify(sheet), /\d/);
  }
  const sheet = buildFactSheet(enter(state, 'amount', '628'));
  assert.equal(sheet.memories[0].label, '金额');
  assert.equal(sheet.memories[0].value, '628.00');
  assert.equal(sheet.facts.length, 0);
});

test('指定订单后手填金额退出，未归入不改变事实，冲突搁置可导出其他项，重选后仅出现采信值', () => {
  let state = choose(orderState());
  assert.doesNotMatch(JSON.stringify(buildFactSheet(state)), /736|947/);
  state = act(state, { type: 'confirm-amount' });
  const before = buildFactSheet(state);
  assert.equal(before.facts.find((row) => row.key === 'amount')?.value, '736.29 CNY');
  state = act(state, { type: 'add-material', id: 'text-b', title: '另一张回执', text: order.replace('736.29', '705.87') });
  assert.deepEqual(buildFactSheet(state), before);
  state = act(state, { type: 'assign-material', materialId: 'text-b' });
  for (const pending of [state, act(state, { type: 'defer-conflict' }), choose(state)]) {
    const sheet = buildFactSheet(pending);
    assert.equal(sheet.canExport, true);
    assert.deepEqual(sheet.facts.map((row) => row.value), ['云杏商行']);
    assert.match(sheet.gaps.join(''), /实付金额待核对/);
    assert.doesNotMatch(JSON.stringify(sheet), /736|705|947|30\.42|私人理由/);
  }
  state = act(choose(state), { type: 'confirm-amount' });
  const chosen = buildFactSheet(state);
  assert.deepEqual(chosen.facts.filter((row) => row.key === 'amount').map((row) => row.value), ['736.29 CNY']);
  assert.match(chosen.facts[1].basis, /文本材料 1.*版本 1.*规则提取/);
  assert.doesNotMatch(JSON.stringify(chosen), /705|947|30\.42|私人理由|顾客姓名|text-a|ORDER-|PAY-|云杏商城/);
  for (const changed of [
    act(state, { type: 'unassign-material', id: 'text-a' }),
    act(state, { type: 'remove-material', id: 'text-a' }),
    act(state, { type: 'replace-material', id: 'text-a', title: '同值新依据', text: order }),
  ]) assert.doesNotMatch(JSON.stringify(buildFactSheet(changed)), /736|705|947/);
});

test('人工补充的金额注明无原句，币种输入不能附带其他数字和原文', () => {
  const fromManual = (currency: string) => {
    let state = act(createTransaction('own', 1), {
      type: 'add-material', id: 'text-a', title: '人工补充', text: order.split('人民币')[0],
    });
    state = act(state, { type: 'correct-identity', id: 'text-a', key: 'currency', value: currency });
    state = act(state, { type: 'add-candidate', id: 'text-a', meaning: 'paid-total', cents: 8453, currency });
    state = act(state, { type: 'establish-target', materialId: 'text-a' });
    state = act(choose(state), { type: 'confirm-amount' });
    assert.equal(state.paymentReview.decision?.status, 'confirmed');
    return buildFactSheet(state);
  };
  const row = fromManual('USD').facts[0];
  assert.equal(row.value, '84.53 USD');
  assert.match(row.basis, /版本 3.*人工补充.*未标注原句/);
  const unsafe = fromManual('USD 额外陈述 873.99');
  assert.equal(unsafe.canExport, false);
  assert.doesNotMatch(JSON.stringify(unsafe), /873|额外陈述/);
});
