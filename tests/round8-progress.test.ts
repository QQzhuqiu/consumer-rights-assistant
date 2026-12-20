import assert from 'node:assert/strict';
import test from 'node:test';
import { hasBuyerProgress } from '@/lib/workspace-progress';
import { createDemoTransaction, createTransaction } from '@/lib/transaction-state';

test('空白本人和仅访问服务不构成续办，示例也不构成本人进度', () => {
  assert.equal(hasBuyerProgress(createTransaction('own', 81), []), false);
  assert.equal(hasBuyerProgress(createDemoTransaction(-81), [true]), false);
});

test('真实口述清空后不制造旧续办，未提交文字能保留续办', () => {
  const tx = createTransaction('own', 82);
  tx.userContext.incidentDescription = '合成口述，先询问进展';
  assert.equal(hasBuyerProgress(tx, []), true);
  tx.userContext.incidentDescription = '';
  assert.equal(hasBuyerProgress(tx, []), false);
  assert.equal(hasBuyerProgress(tx, [true, false]), true);
  assert.equal(hasBuyerProgress(tx, [false, false]), false);
});

test('已明确确认的本人回忆仍属真实进度，不受外观切换影响', () => {
  const tx = createTransaction('own', 83);
  tx.fields[0] = {...tx.fields[0], value:'合成商店', confirmed:true, source:'user', basis:{kind:'memory'}};
  assert.equal(hasBuyerProgress(tx, []), true);
});
