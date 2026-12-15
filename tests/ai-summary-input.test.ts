import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAISummaryInput,
  summaryInputFingerprint,
  summarySnapshotKey,
} from '@/lib/ai-summary-input';
import { buildLocalSummary } from '@/lib/ai-summary-local';
import type { ExtractedField } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT } from '@/types/user-case';

const amount = (overrides: Partial<ExtractedField> = {}): ExtractedField => ({
  key: 'amount',
  label: '金额',
  value: '899',
  confidence: 'unknown',
  source: 'user',
  confirmed: true,
  basis: {
    kind: 'material',
    materialId: 'local-private-id',
    materialName: '仅本机的文件名.png',
    status: 'current',
  },
  ...overrides,
});

test('未确认金额不进入发送字段、时间线或本地已知信息', () => {
  const input = buildAISummaryInput(
    [amount({ confirmed: false })],
    EMPTY_USER_CASE_CONTEXT,
    {},
  );
  assert.deepEqual(input.confirmedFields, []);
  assert.deepEqual(input.timeline, []);
  assert.ok(!JSON.stringify(buildLocalSummary(input).knownInfo).includes('899'));
  const confirmed = buildAISummaryInput([amount()], EMPTY_USER_CASE_CONTEXT, {});
  assert.equal(confirmed.confirmedFields[0]?.value, '899');
});

test('只保留白名单字段，不序列化文件名、材料 id、订单号或未勾选陈述内容', () => {
  const context = {
    ...EMPTY_USER_CASE_CONTEXT,
    incidentDescription: '未选择发送的私人原文',
    evidenceNotes: '订单截图及聊天记录',
  };
  const input = buildAISummaryInput(
    [
      amount(),
      amount({ key: 'orderId', label: '订单号', value: 'private-order' }),
    ],
    context,
    {},
  );
  const serialized = JSON.stringify(input);
  for (const privateValue of [
    'local-private-id',
    '仅本机的文件名.png',
    'private-order',
    '未选择发送的私人原文',
    context.evidenceNotes,
  ]) {
    assert.ok(!serialized.includes(privateValue));
  }
  assert.deepEqual(input.materials, []);
  assert.deepEqual(input.userContext, {});
});

test('选中的陈述及其派生时间线/清单来自同一份输入', () => {
  const context = {
    ...EMPTY_USER_CASE_CONTEXT,
    incidentDescription: '商品出现问题',
    evidenceNotes: '有订单截图、支付记录和聊天记录',
  };
  const input = buildAISummaryInput([amount()], context, {
    incidentDescription: true,
    evidenceNotes: true,
  });
  assert.equal(input.userContext.incidentDescription, context.incidentDescription);
  assert.equal(input.timeline[0]?.value, context.incidentDescription);
  assert.ok(input.materials.some((entry) => entry.status === 'mentioned'));
  assert.ok(input.materials.some((entry) => entry.note.includes(context.evidenceNotes)));
});

test('过期材料依据不能作为已确认字段或已确认时间线', () => {
  for (const status of ['replaced', 'removed'] as const) {
    const basis = {
      kind: 'material' as const,
      materialId: 'old',
      materialName: 'old.png',
      status,
    };
    const input = buildAISummaryInput(
      [
        amount({ basis }),
        amount({
          key: 'transactionDate',
          label: '交易日期',
          value: '2026-12-15',
          basis,
        }),
      ],
      EMPTY_USER_CASE_CONTEXT,
      {},
    );
    assert.deepEqual(input.confirmedFields, []);
    assert.deepEqual(input.timeline, []);
  }
});

test('同样输入、未发送字段变化和未勾选陈述内容修改不改变指纹', () => {
  const fields = [
    amount(),
    amount({ key: 'orderId', label: '订单号', value: 'order-A' }),
  ];
  const context = { ...EMPTY_USER_CASE_CONTEXT, incidentDescription: '未发送的 A' };
  const first = buildAISummaryInput(fields, context, {});
  const same = buildAISummaryInput(
    [{ ...fields[1], value: 'order-B' }, { ...fields[0] }],
    { ...context, incidentDescription: '未发送的 B' },
    {},
  );
  assert.equal(summaryInputFingerprint(first), summaryInputFingerprint(same));
  assert.equal(
    summarySnapshotKey(first, 'material-1'),
    summarySnapshotKey(same, 'material-1'),
  );
  assert.notEqual(
    summarySnapshotKey(first, 'material-1'),
    summarySnapshotKey(same, 'material-2'),
  );
});

test('已确认值修改、撤销确认或勾选变化会改变实际输入指纹', () => {
  const context = { ...EMPTY_USER_CASE_CONTEXT, incidentDescription: '交易经过' };
  const base = summaryInputFingerprint(buildAISummaryInput([amount()], context, {}));
  for (const input of [
    buildAISummaryInput([amount({ value: '869' })], context, {}),
    buildAISummaryInput([amount({ confirmed: false })], context, {}),
    buildAISummaryInput([amount()], context, { incidentDescription: true }),
  ]) {
    assert.notEqual(summaryInputFingerprint(input), base);
  }
});

test('隐藏的条件陈述不会因保留的勾选状态发送', () => {
  const input = buildAISummaryInput(
    [],
    {
      ...EMPTY_USER_CASE_CONTEXT,
      merchantResponseStatus: 'no_response',
      merchantResponseSummary: '不适用的旧回应',
      desiredResolution: 'refund',
      desiredResolutionOther: '不适用的旧诉求',
    },
    { merchantResponseSummary: true, desiredResolutionOther: true },
  );
  assert.equal(input.userContext.merchantResponseSummary, undefined);
  assert.equal(input.userContext.desiredResolutionOther, undefined);
  assert.ok(!JSON.stringify(input).includes('不适用的'));
});
