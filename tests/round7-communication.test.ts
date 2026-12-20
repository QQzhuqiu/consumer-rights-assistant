import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCommunicationInput, buildLocalCommunication, communicationFingerprint, communicationModelPrompt,
  createCommunicationResponse, renderModelCommunication, requestCommunication, validateCommunicationInput, validateCommunicationSelection,
} from '@/lib/communication';
import type { CommunicationInput, CommunicationIntent, CommunicationSelection } from '@/types/communication';
import { COMMUNICATION_INTENTS } from '@/types/communication';
import { createBlankFields } from '@/lib/field-provenance';
import type { ExtractedField, FieldBasis } from '@/types/extraction';
import { FIELD_LABELS } from '@/types/extraction';
import { buildFactSheet, type SheetRow } from '@/lib/fact-sheet';
import {
  confirmReviewedFields, createTransaction, updateTransactionPayment as act,
} from '@/lib/transaction-state';
import { makeTextField, textFieldSuggestions } from '@/lib/text-field-review';
import { comparePaymentReview } from '@/lib/payment-review';

const current = { kind: 'material', materialId: 'local', materialName: '私人文件名.png', status: 'current', fileKind: 'image' } as const;
function field(key: ExtractedField['key'], value: string, basis: FieldBasis = current, confirmed = true): ExtractedField {
  return { key, label: key, value, basis, confirmed, source: 'user', confidence: 'unknown' };
}
function fact(key: SheetRow['key'], value: string, basis = '本地凭证 · 版本 1 · 对照截图手填', label = FIELD_LABELS[key]): SheetRow {
  return { key, label, value, basis };
}
const input = (intent: CommunicationIntent = 'refund-progress'): CommunicationInput => buildCommunicationInput([
  fact('merchantName', '栀子灯具店'),
  fact('itemName', '阅读台灯，9W，米白色，1件'),
  fact('amount', '168.00'),
  fact('transactionDate', '2026-12-18'),
  fact('orderId', 'YL1218-3705'),
], intent);
const selection: CommunicationSelection = { tone: 'direct', points: ['written-reply', 'needed-materials'], question: 'refund-time' };

test('沟通输入仅投影有当前材料依据的四字段，不携带标识、原文和文件名', () => {
  const built = input();
  assert.deepEqual(built.confirmedFields.map(f => f.key), ['merchantName', 'itemName', 'transactionDate', 'amount']);
  assert.equal(validateCommunicationInput(built).ok, true);
  const text = JSON.stringify(built);
  assert.equal(/YL1218|私人|local|材料1|orderId|quote/.test(text), false);
  assert.equal(built.confirmedFields[1].value, '阅读台灯，9W，米白色，1件');
  assert.equal(communicationFingerprint(built), JSON.stringify(built));
});

test('本人回忆、无依据、未确认、示例、mock与已撤回/替换来源不进入沟通', () => {
  for (const bad of [
    field('amount', '158', { kind: 'memory' }),
    { ...field('merchantName', '店'), basis: undefined },
    field('amount', '158', current, false),
    { ...field('amount', '158'), source: 'fixture' as const },
    { ...field('amount', '158'), source: 'mock' as const },
    { ...field('amount', '158'), source: 'unconfirmed' as const },
    field('amount', '158', { ...current, status: 'removed' }),
    field('amount', '158', { ...current, status: 'replaced' }),
  ]) {
    const state = { ...createTransaction('own', 1), material: { id: 'local', name: '私人文件名.png' }, fields: [bad] };
    assert.deepEqual(buildCommunicationInput(buildFactSheet(state).facts, 'general').confirmedFields, []);
  }
  assert.deepEqual(buildCommunicationInput([fact('amount', '158', '凭记忆填写，未关联凭证')], 'general').confirmedFields, []);
  assert.deepEqual(buildCommunicationInput([fact('amount', '158', '合成示例')], 'general').confirmedFields, []);
});

test('非金额字段中的相邻金额/订单标签及到账断言保守排除，真实商品规格保留', () => {
  for (const value of [
    '青禾书店 订单号：QH123456 实付：289元',
    '青禾书店，退款158元已到账', '台灯,实付289元', '店铺名\n流水号123', '台灯 289元',
    '台灯，金额158', '青禾书店 收款人民币158',
  ]) {
    assert.deepEqual(buildCommunicationInput([fact('merchantName', value)], 'general').confirmedFields, []);
    assert.equal(validateCommunicationInput({ intent: 'general', confirmedFields: [{ key: 'itemName', label: '商品/服务名称', value, sourceKind: 'material-manual' }] }).ok, false);
  }
  for (const value of ['手机，128GB，蓝色，2件', '7号书店', '元气文具店', '台灯 9W 1件',
    '台灯，型号：L9；功率：9W；颜色：米白；数量：1件',
    '手机，6.7英寸，容量:256GB，版本：Pro 2026']) {
    assert.equal(buildCommunicationInput([fact('itemName', value)], 'general').confirmedFields[0]?.value, value);
  }
});

test('整行金额和日期受限，不接受夹带承诺、文本金额或多个数值', () => {
  for (const value of ['168.00', 'CNY 168.00', '168.00 CNY', '人民币 168元', '1,268.00']) {
    assert.equal(buildCommunicationInput([fact('amount', value)], 'payment-check').confirmedFields.length, 1);
  }
  for (const value of ['168元，退款158元', '已到账168', '168/158', '-168', 'NaN', '168.000']) {
    assert.equal(buildCommunicationInput([fact('amount', value)], 'payment-check').confirmedFields.length, 0);
  }
  assert.equal(buildCommunicationInput([fact('transactionDate', '2026-12-18 17:30:00')], 'general').confirmedFields.length, 1);
  assert.equal(buildCommunicationInput([fact('transactionDate', '2026-12-18退款已到账')], 'general').confirmedFields.length, 0);
});

test('空证据各目的仍给中性、不同且可使用的本机询问，不断言退款到账或物流状态', () => {
  const texts = COMMUNICATION_INTENTS.map(({ value }) => {
    const text = buildLocalCommunication({ intent: value, confirmedFields: [] });
    assert.equal(/\d|已到账|未到账|未收到货|有权|赔偿|保证|责任/.test(text), false);
    assert.match(text, /请|可以/);
    return text;
  });
  assert.equal(new Set(texts).size, 5);
  assert.match(texts[0], /退款记录、退回渠道/);
  assert.match(texts[1], /订单金额、优惠及各支付渠道/);
  assert.match(texts[2], /反馈与处理流程/);
  assert.match(texts[3], /物流记录所示的位置/);
});

test('输入白名单严格拒绝自由陈述、回忆、原文、端点和重复字段', () => {
  for (const extra of ['userContext', 'narrative', 'memories', 'reason', 'quote', 'orderId', 'url', 'model', 'system']) {
    assert.equal(validateCommunicationInput({ ...input(), [extra]: '退款158元未到账' }).ok, false);
  }
  for (const bad of [
    { ...input(), intent: '退款158元未到账' },
    { ...input(), confirmedFields: [...input().confirmedFields, input().confirmedFields[0]] },
    { intent: 'general', confirmedFields: [{ key: 'amount', label: '金额', value: '158.00', sourceKind: 'memory' }] },
    { intent: 'general', confirmedFields: [{ key: 'orderId', label: '订单号', value: 'SECRET', sourceKind: 'rule-text' }] },
    { intent: 'general', confirmedFields: [{ key: 'amount', label: '金额', value: '158.00', sourceKind: 'rule-text', quote: '原文' }] },
  ]) assert.equal(validateCommunicationInput(bad).ok, false);
});

test('模型仅能选有限语气、1-3条要点及与目的匹配的追问，未知键/数字正文一律拒绝', () => {
  assert.equal(validateCommunicationSelection(selection, 'refund-progress').ok, true);
  for (const bad of [
    { ...selection, text: '商家必须退158元' },
    { ...selection, tone: '强制退款' },
    { ...selection, points: ['退款已到账158元'] },
    { ...selection, points: [] },
    { ...selection, points: ['next-step', 'next-step'] },
    { ...selection, points: ['next-step', 'written-reply', 'needed-materials', 'current-status'] },
    { ...selection, question: 'payment-breakdown' },
    { ...selection, question: '158元何时到账' },
    null, '退款已到账158元',
  ]) assert.equal(validateCommunicationSelection(bad, 'refund-progress').ok, false);
});

test('模型选择确实改变语气、要点和追问，事实由本机插值且从不展示模型自由文', () => {
  const built = input();
  const local = buildLocalCommunication(built);
  const model = renderModelCommunication(built, selection);
  assert.notEqual(model, local);
  assert.ok(model.startsWith('我想咨询退款进度。'));
  assert.ok(local.startsWith('您好，'));
  assert.match(model, /以文字回复/);
  assert.match(model, /应在哪里查询/);
  assert.match(model, /栀子灯具店/);
  assert.match(model, /168\.00/);
  assert.equal(/158|YL1218|私人/.test(model), false);
  assert.equal(renderModelCommunication(built, { ...selection, text: '退款已到账158元' } as CommunicationSelection), local);
});

test('真实同单投影：未选/暂缓无金额，确认才有168，撤回/再次归入不复活旧沟通依据', () => {
  const first = ['平台：云岭集市', '店铺：栀子灯具店', '订单号 YL1218-3705｜支付流水 LK1218-5624',
    '支付完成 2026-12-18 17:30:00｜人民币', '整单实付总额 168.00 元'].join('\n');
  let state = act(createTransaction('own', 1), { type: 'add-material', id: 'a', title: '', text: first });
  const material = state.paymentReview.materials[0];
  const merchant = textFieldSuggestions(first).find(f => f.key === 'merchantName')!;
  state = confirmReviewedFields(state, makeTextField(state.fields, material, merchant));
  state = act(state, { type: 'add-material', id: 'b', title: '', text: first.replace('168.00', '158.00') });
  state = act(state, { type: 'join-materials', baseMaterialId: 'a', materialId: 'b' });
  const project = () => buildCommunicationInput(buildFactSheet(state).facts, 'payment-check');
  assert.deepEqual(project().confirmedFields.map(f => f.key), ['merchantName']);
  state = act(state, { type: 'defer-conflict' });
  assert.equal(project().confirmedFields.some(f => f.key === 'amount'), false);
  const candidate = comparePaymentReview(state.paymentReview).totals.find(c => c.cents === 16800)!;
  state = act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '不可传出的内部理由158' });
  assert.equal(project().confirmedFields.some(f => f.key === 'amount'), false);
  state = act(state, { type: 'confirm-amount' });
  assert.equal(project().confirmedFields.find(f => f.key === 'amount')?.value, '168.00 CNY');
  assert.equal(project().confirmedFields.find(f => f.key === 'amount')?.label, '整单实付');
  assert.equal(JSON.stringify(project()).includes('158'), false);
  state = act(state, { type: 'unassign-material', id: 'a' });
  assert.deepEqual(project().confirmedFields, []);
  state = act(state, { type: 'assign-material', materialId: 'a' });
  assert.deepEqual(project().confirmedFields, []);
});

test('模型调用仅发固定端点和白名单输入，模拟成功严格选择后本地渲染', async () => {
  const built = input();
  let calls = 0;
  const result = await requestCommunication('test-only-not-real', built, { fetchImpl: async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(init.body as string);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(/YL1218|私人|quote|reason/.test(JSON.stringify(body)), false);
    assert.equal(body.messages[1].content, communicationModelPrompt(built));
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(selection) } }] });
  } });
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(renderModelCommunication(built, result.selection), renderModelCommunication(built, selection));
});

test('模型网络、HTTP、截断、空内容、非法JSON和越界返回均走可用本机退路', async () => {
  for (const response of [
    new Response('', { status: 503 }),
    Response.json({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify(selection) } }] }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: '' } }] }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: '不是JSON' } }] }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...selection, text: '退款158元已到账' }) } }] }),
    Response.json({ choices: [] }),
  ]) {
    const result = await requestCommunication('test-only', input(), { fetchImpl: async () => response });
    assert.equal(result.ok, false);
    assert.match(buildLocalCommunication(input()), /栀子灯具店/);
  }
  assert.equal((await requestCommunication('test-only', input(), { fetchImpl: async () => { throw Error('offline'); } })).ok, false);
  const timeout = await requestCommunication('test-only', input(), { timeoutMs: 1, fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(Error('abort')));
  }) });
  assert.equal(timeout.ok, false);
});

test('空白字段和未知确认不产生沟通事实，目的变化使指纹变化', () => {
  const empty = { ...createTransaction('own', 1), fields: createBlankFields() };
  assert.deepEqual(buildCommunicationInput(buildFactSheet(empty).facts, 'general').confirmedFields, []);
  assert.deepEqual(buildCommunicationInput([fact('merchantName', '   ')], 'general').confirmedFields, []);
  assert.notEqual(communicationFingerprint(input('general')), communicationFingerprint(input('refund-progress')));
});

test('实际事实单投影保留USD/HKD整单语义，截图普通金额不推币种或整单', () => {
  for (const currency of ['USD', 'HKD']) {
    const text = ['平台：云岭集市', '订单号 YL1218-3705｜支付流水 LK1218-5624',
      `支付完成 2026-12-18 17:30:00｜${currency}`, `整单实付总额 168.00 ${currency}`].join('\n');
    let state = act(createTransaction('own', 1), { type: 'add-material', id: 'a', title: '', text });
    state = act(state, { type: 'establish-target', materialId: 'a' });
    const candidate = comparePaymentReview(state.paymentReview).totals[0]!;
    state = act(act(state, { type: 'select-amount', candidateRef: candidate.ref, reason: '' }), { type: 'confirm-amount' });
    const amount = buildCommunicationInput(buildFactSheet(state).facts, 'payment-check').confirmedFields[0];
    assert.equal(amount.label, '整单实付');
    assert.equal(amount.value, `168.00 ${currency}`);
    assert.equal(validateCommunicationInput({ intent: 'payment-check', confirmedFields: [amount] }).ok, true);
    assert.ok(buildLocalCommunication({ intent: 'payment-check', confirmedFields: [amount] }).includes(`整单实付：168.00 ${currency}`));
  }
  const screenshot = {
    ...createTransaction('own', 2), material: { id: 'local', name: '实际支付截图.png', kind: 'image' as const },
    fields: [field('amount', '168.00')],
  };
  const manual = buildCommunicationInput(buildFactSheet(screenshot).facts, 'payment-check').confirmedFields[0];
  assert.equal(manual.label, '金额');
  assert.equal(manual.value, '168.00');
  const text = buildLocalCommunication({ intent: 'payment-check', confirmedFields: [manual] });
  assert.ok(text.includes('金额：168.00'));
  assert.equal(/CNY|人民币|整单实付：/.test(text), false);
  assert.equal(validateCommunicationInput({ intent: 'payment-check', confirmedFields: [{ ...manual, label: '整单实付' }] }).ok, false);
});

test('与API共用的无密钥/禁用模型分支不发请求，模拟成功与失败来源明确', async () => {
  let calls = 0;
  const neverFetch = async () => { calls++; throw Error('unexpected network'); };
  const noKey = await createCommunicationResponse(input(), undefined, { fetchImpl: neverFetch });
  assert.deepEqual(noKey, { success: true, source: 'local', message: '未配置模型密钥，本次使用本机沟通参考。' });
  const disabled = await createCommunicationResponse(input(), 'not-a-real-key', { disableModel: true, fetchImpl: neverFetch });
  assert.equal(disabled.success && disabled.source, 'local');
  assert.equal(calls, 0);
  const success = await createCommunicationResponse(input(), 'test-only', { fetchImpl: async () =>
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(selection) } }] }) });
  assert.deepEqual(success, { success: true, source: 'model', selection });
  const failed = await createCommunicationResponse(input(), 'test-only', { fetchImpl: neverFetch });
  assert.equal(failed.success && failed.source, 'local');
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(failed).includes('test-only'), false);
});
