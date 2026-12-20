import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerGuidance, detectBuyerScenarios, scenarioGuidance } from '@/lib/buyer-guidance';

test('快捷方向只返回本机建议，不代入空白或自述中的金额与结论', () => {
  assert.equal(buyerGuidance(' '), null);
  for (const kind of ['refund', 'delivery', 'quality', 'payment', 'general'] as const) {
    const result = scenarioGuidance(kind);
    assert.equal(result.scenario, kind);
    assert.ok(result.suggestion && result.preparation && result.primary.action);
    assert.doesNotMatch(JSON.stringify(result), /158|299|退款成功|已经到账|你已支付/);
  }
  assert.doesNotMatch(JSON.stringify(buyerGuidance('客服承诺退158元，还没到账')), /158/);
});

test('退款、未收货、质量及金额场景保留不同动作，物流不冒充退款', () => {
  assert.deepEqual(detectBuyerScenarios('快递还没收到'), ['delivery']);
  assert.deepEqual(detectBuyerScenarios('杯子坏了'), ['quality']);
  assert.deepEqual(detectBuyerScenarios('付款金额不一致'), ['payment']);
  assert.deepEqual(detectBuyerScenarios('客服说耳机退299，我还没收到'), ['refund']);
  assert.equal(scenarioGuidance('refund').primary.action, 'text');
  assert.equal(scenarioGuidance('quality').primary.action, 'file');
  assert.match(scenarioGuidance('delivery').suggestion, /物流/);
  assert.doesNotMatch(scenarioGuidance('delivery').suggestion, /退款/);
});

test('同一描述多个方向均保留，不把退款优先顺序当作唯一判断', () => {
  assert.deepEqual(detectBuyerScenarios('快递没收到，客服退款还没到账'), ['refund', 'delivery']);
  assert.deepEqual(detectBuyerScenarios('商品坏了，实付金额和订单不同'), ['quality', 'payment']);
  assert.deepEqual(detectBuyerScenarios('请帮我看看怎么办'), ['general']);
});

test('金额建议使用实际材料上下文，存在缺口时引向只读核对而不宣称可确认', () => {
  const empty = scenarioGuidance('payment', { materials: 0, hasConflict: false, hasPaymentTarget: false, blockingGaps: [] });
  assert.equal(empty.primary.action, 'text');
  assert.match(empty.contextNote!, /还没有/);
  const conflict = scenarioGuidance('payment', { materials: 2, hasConflict: true, hasPaymentTarget: true, blockingGaps: [] });
  assert.equal(conflict.primary.action, 'payment');
  assert.match(conflict.contextNote!, /2 份.*尚不代表都已核验/);
  assert.match(conflict.contextNote!, /先不选/);
  const gap = scenarioGuidance('payment', { materials: 2, hasConflict: true, hasPaymentTarget: true, blockingGaps: ['支付流水缺失'] });
  assert.equal(gap.primary.action, 'payment');
  assert.match(gap.primary.label, /缺口/);
  assert.match(gap.contextNote!, /当前不能选择金额/);
  assert.doesNotMatch(gap.contextNote!, /支付流水缺失/);
});

test('已保留材料不视为退款凭证资格，退款承诺申请与入账分开提示', () => {
  const result = scenarioGuidance('refund', { materials: 1, hasConflict: false, hasPaymentTarget: false, blockingGaps: [] });
  assert.equal(result.primary.action, 'refund');
  assert.match(result.contextNote!, /是否包含退款详情、是否属于同一单，仍需对照/);
  assert.match(result.reason, /承诺.*申请.*入账/);
  assert.match(result.preparation, /申请时间.*当前状态.*预计处理时间/);
});
