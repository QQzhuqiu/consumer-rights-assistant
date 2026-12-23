import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

// Native Node ESM does not add Next's .js suffix when resolving next/server.
const nextServer = pathToFileURL(createRequire(import.meta.url).resolve('next/server')).href;
const hooks = registerHooks({
  resolve(name, context, resolve) {
    return resolve(name === 'next/server' ? nextServer : name, context);
  },
});
const { POST: summarize } = await import('../src/app/api/summarize/route.ts');
const { POST: communicate } = await import('../src/app/api/communication/route.ts');
hooks.deregister();

test('仅本机部署即使配置了密钥，两条接口也不外发；关闭开关仍需通过输入校验', async t => {
  const previousFlag = process.env.PZ_DISABLE_MODEL;
  const previousKey = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previousFlag === undefined) delete process.env.PZ_DISABLE_MODEL;
    else process.env.PZ_DISABLE_MODEL = previousFlag;
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
  });
  process.env.DEEPSEEK_API_KEY = 'test-only';
  process.env.PZ_DISABLE_MODEL = '1';
  const outbound = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('unexpected model call');
  });
  const request = body => new Request('http://localhost/api/', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const confirmedFields = [{ key: 'amount', label: '整单实付', value: '96.00 USD', sourceKind: 'rule-text' }];
  const payload = { confirmedFields, userContext: {}, userSkippedKeys: [], timeline: [], materials: [] };
  const summary = await (await summarize(request(payload))).json();
  const communication = await (await communicate(request({ intent: 'payment-check', confirmedFields }))).json();
  assert.equal(summary.result.source, 'local');
  assert.match(summary.result.knownInfo.join(''), /整单实付.*96\.00 USD/);
  assert.equal(communication.source, 'local');
  for (const result of [summary.result, communication]) assert.match(result.message, /未调用模型/);
  assert.equal(outbound.mock.callCount(), 0);
  process.env.PZ_DISABLE_MODEL = '0';
  assert.equal((await summarize(request({ ...payload, model: 'untrusted' }))).status, 400);
  assert.equal(outbound.mock.callCount(), 0);
});
