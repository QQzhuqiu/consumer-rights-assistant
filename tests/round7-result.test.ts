import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultOverview } from '../src/lib/result-overview';
import { createTransaction } from '../src/lib/transaction-state';

test('结果待办由有效事实产生，空白与回忆不假装材料已核验', () => {
  const tx = createTransaction('own', 70);
  const empty = resultOverview(tx, null);
  assert.equal(empty.tasks.length, 4);
  assert.equal(empty.facts.length, 0);
  assert.equal(empty.memories.length, 0);
  tx.fields[0] = { ...tx.fields[0], value: '合成商店', source: 'user', confirmed: true, basis: { kind: 'memory' } };
  const memory = resultOverview(tx, null);
  assert.equal(memory.tasks.length, 4);
  assert.equal(memory.memories.length, 1);
  assert.match(memory.tasks[0].label, /目前仅有回忆/);
});

test('编辑阻塞时不展示旧事实清单，并给一个准确恢复待办', () => {
  const tx = createTransaction('own', 71);
  tx.fields[0] = { ...tx.fields[0], value: '合成商店', source: 'user', confirmed: true, basis: { kind: 'memory' } };
  const result = resultOverview(tx, 'field');
  assert.equal(result.facts.length + result.memories.length, 0);
  assert.deepEqual(result.tasks.map(task => task.action), ['recover']);
});
