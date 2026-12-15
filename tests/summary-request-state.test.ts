import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createSummaryRequestState,
  runGuardedSummaryRequest,
} from '@/lib/summary-request-state';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test('原样保存或切步骤不换输入键，当前成功响应仍可采用', async () => {
  const state = createSummaryRequestState('same-input');
  const token = state.begin();
  const response = deferred<string>();
  const committed: string[] = [];
  let settled = 0;
  const pending = runGuardedSummaryRequest({
    state,
    token,
    transport: () => response.promise,
    fallback: () => 'fallback',
    commit: (value) => committed.push(value),
    settled: () => settled++,
  });
  assert.equal(state.replaceInput('same-input'), false);
  response.resolve('current');
  await pending;
  assert.deepEqual(committed, ['current']);
  assert.equal(settled, 1);
});

test('依赖实质变化后旧成功不能写入、关闭新对话框或结束新 loading', async () => {
  const state = createSummaryRequestState('899');
  const old = deferred<string>();
  const oldToken = state.begin();
  const committed: string[] = [];
  let oldSettled = 0;
  let newSettled = 0;
  const oldRequest = runGuardedSummaryRequest({
    state,
    token: oldToken,
    transport: () => old.promise,
    fallback: () => 'old fallback',
    commit: (value) => committed.push(value),
    settled: () => oldSettled++,
  });
  state.replaceInput('869');
  const latest = deferred<string>();
  const latestRequest = runGuardedSummaryRequest({
    state,
    token: state.begin(),
    transport: () => latest.promise,
    fallback: () => 'new fallback',
    commit: (value) => committed.push(value),
    settled: () => newSettled++,
  });
  old.resolve('stale success');
  await oldRequest;
  assert.deepEqual(committed, []);
  assert.equal(oldSettled, 0);
  assert.equal(newSettled, 0);
  latest.resolve('current success');
  await latestRequest;
  assert.deepEqual(committed, ['current success']);
  assert.equal(newSettled, 1);
});

test('依赖变化后旧失败不执行回退、不改当前结果或 loading', async () => {
  const state = createSummaryRequestState('material-A');
  const old = deferred<string>();
  let fallbackCalls = 0;
  let stateWrites = 0;
  const pending = runGuardedSummaryRequest({
    state,
    token: state.begin(),
    transport: () => old.promise,
    fallback: () => {
      fallbackCalls++;
      return 'old fallback';
    },
    commit: () => stateWrites++,
    settled: () => stateWrites++,
  });
  state.replaceInput('material-B');
  old.reject(new Error('simulated failure'));
  await pending;
  assert.equal(fallbackCalls, 0);
  assert.equal(stateWrites, 0);
});

test('新交易卸载后旧成功和旧失败均不能写回，即使重新 mount', async () => {
  for (const fail of [false, true]) {
    const state = createSummaryRequestState('old-trade');
    const old = deferred<string>();
    let writes = 0;
    const pending = runGuardedSummaryRequest({
      state,
      token: state.begin(),
      transport: () => old.promise,
      fallback: () => 'stale fallback',
      commit: () => writes++,
      settled: () => writes++,
    });
    state.unmount();
    state.mount();
    if (fail) old.reject(new Error('simulated failure'));
    else old.resolve('old success');
    await pending;
    assert.equal(writes, 0);
  }
});

test('取消预览不启动 transport；取消旧请求后它不能干预新对话框', async () => {
  const state = createSummaryRequestState('input');
  let transportCalls = 0;
  const transport = async () => {
    transportCalls++;
    return 'success';
  };
  state.cancel();
  assert.equal(transportCalls, 0);
  const oldToken = state.begin();
  state.cancel();
  let writes = 0;
  await runGuardedSummaryRequest({
    state,
    token: oldToken,
    transport,
    fallback: () => 'fallback',
    commit: () => writes++,
    settled: () => writes++,
  });
  assert.equal(transportCalls, 0);
  assert.equal(writes, 0);
});

test('当前请求失败仍提供本地回退且仅结束自己的等待状态', async () => {
  const state = createSummaryRequestState('current');
  const committed: string[] = [];
  let settled = 0;
  await runGuardedSummaryRequest({
    state,
    token: state.begin(),
    transport: async () => {
      throw new Error('simulated failure');
    },
    fallback: () => 'current local result',
    commit: (value) => committed.push(value),
    settled: () => settled++,
  });
  assert.deepEqual(committed, ['current local result']);
  assert.equal(settled, 1);
});
