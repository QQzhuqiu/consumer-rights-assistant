import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAISummaryInput, summaryInputFingerprint } from '@/lib/ai-summary-input';
import { buildLocalSummary } from '@/lib/ai-summary-local';
import {
  buildRequestBody,
  buildUserPrompt,
  SYSTEM_PROMPT,
  validateAISummaryInput,
} from '@/lib/ai-summary-prompt';
import { buildFactTimeline } from '@/lib/fact-timeline';
import {
  AI_SUMMARY_FIELD_SOURCE_KINDS,
  AI_SUMMARY_FIELD_SOURCE_LABELS,
  fieldSourceKind,
  type AISummaryFieldSourceKind,
} from '@/types/ai-summary';
import type { ExtractedField } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT } from '@/types/user-case';

const materialBasis = {
  kind: 'material' as const,
  materialId: '本地秘密标识',
  materialName: '不外发的原图文件名.png',
  status: 'current' as const,
};

function field(
  key: 'amount' | 'transactionDate',
  sourceKind: 'memory' | 'material-manual' | 'synthetic' | 'model' | 'unknown',
): ExtractedField {
  const source = sourceKind === 'synthetic' ? 'fixture'
    : sourceKind === 'model' ? 'model'
    : sourceKind === 'unknown' ? 'unconfirmed' : 'user';
  return {
    key,
    label: key === 'amount' ? '金额' : '交易日期',
    value: key === 'amount' ? '899' : '2026-12-15',
    source,
    confidence: 'unknown',
    confirmed: true,
    ...(sourceKind === 'material-manual'
      ? { basis: materialBasis }
      : sourceKind === 'memory' ? { basis: { kind: 'memory' as const } } : {}),
  };
}

test('浏览器共用builder→JSON→服务端校验→提示构造贯通金额及日期来源', () => {
  for (const kind of ['memory', 'material-manual', 'synthetic', 'model', 'unknown'] as const) {
    const fields = [field('amount', kind), field('transactionDate', kind)];
    const input = buildAISummaryInput(fields, EMPTY_USER_CASE_CONTEXT, {});
    const validated = validateAISummaryInput(JSON.parse(JSON.stringify(input)));
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error('Expected valid summary input');
    assert.deepEqual(validated.input, input);
    assert.ok(validated.input.confirmedFields.every((entry) => entry.sourceKind === kind));
    assert.equal(validated.input.timeline[0]?.sourceKind, kind);
    const label = AI_SUMMARY_FIELD_SOURCE_LABELS[kind];
    const prompt = buildUserPrompt(validated.input);
    assert.match(prompt, new RegExp(`金额：899（来源：${label}）`));
    assert.match(prompt, new RegExp(`交易时间：2026-12-15（来源：${label}`));
    assert.ok(buildLocalSummary(validated.input).knownInfo.includes(`${label}：金额 — 899`));
    assert.ok(!buildLocalSummary(validated.input).knownInfo.some((entry) => entry.startsWith('凭证字段：')));
    assert.equal(buildFactTimeline(fields, EMPTY_USER_CASE_CONTEXT)[0]?.sourceKind, kind);
    assert.equal(
      buildRequestBody(validated.input).messages[1].content,
      prompt,
    );
  }
  assert.match(SYSTEM_PROMPT, /不得把记忆写成凭证/);
  assert.match(SYSTEM_PROMPT, /不得把规则提取写成模型识别/);
});

test('服务端接受且保留所有类别，包括后续规则文本类别，拒绝缺失或未知类别', () => {
  const base = buildAISummaryInput(
    [field('amount', 'memory'), field('transactionDate', 'memory')],
    EMPTY_USER_CASE_CONTEXT,
    {},
  );
  for (const kind of AI_SUMMARY_FIELD_SOURCE_KINDS) {
    const input = {
      ...base,
      confirmedFields: base.confirmedFields.map((entry) => ({ ...entry, sourceKind: kind })),
      timeline: base.timeline.map((entry) => ({ ...entry, sourceKind: kind })),
    };
    const validated = validateAISummaryInput(input);
    assert.equal(validated.ok, true);
    if (!validated.ok) throw new Error('Expected valid summary input');
    assert.equal(validated.input.confirmedFields[0].sourceKind, kind);
    assert.match(buildUserPrompt(validated.input), new RegExp(AI_SUMMARY_FIELD_SOURCE_LABELS[kind]));
  }
  for (const invalidKind of [undefined, null, '', 'verified-by-file', 2, {}]) {
    const badField = {
      ...base,
      confirmedFields: [{ ...base.confirmedFields[0], sourceKind: invalidKind }],
    };
    assert.equal(validateAISummaryInput(badField).ok, false);
    const badTimeline = {
      ...base,
      timeline: [{ ...base.timeline[0], sourceKind: invalidKind }],
    };
    assert.equal(validateAISummaryInput(badTimeline).ok, false);
  }
});

test('来源类别不携带材料信息，未勾选自由陈述和材料原文均不自动发送', () => {
  const context = {
    ...EMPTY_USER_CASE_CONTEXT,
    incidentDescription: '不勾选的私密原文含流水号 PRIVATE-PAYMENT-REF',
    evidenceNotes: '私密材料全文和其他订单信息',
  };
  const fields = [field('amount', 'material-manual'), field('transactionDate', 'material-manual')];
  const input = buildAISummaryInput(fields, context, {});
  const validated = validateAISummaryInput(input);
  assert.equal(validated.ok, true);
  if (!validated.ok) throw new Error('Expected valid summary input');
  const body = JSON.stringify(buildRequestBody(validated.input));
  for (const secret of [
    materialBasis.materialId, materialBasis.materialName,
    context.incidentDescription, 'PRIVATE-PAYMENT-REF', context.evidenceNotes,
  ]) assert.ok(!body.includes(secret));
  const withMetadata = {
    ...input,
    confirmedFields: [{ ...input.confirmedFields[0], materialId: 'secret' }],
  };
  assert.equal(validateAISummaryInput(withMetadata).ok, false);
});

test('同值从记忆改为对照材料或示例也改变实际输入指纹', () => {
  const fingerprints = ['memory', 'material-manual', 'synthetic'].map((kind) =>
    summaryInputFingerprint(buildAISummaryInput(
      [field('amount', kind as 'memory' | 'material-manual' | 'synthetic')],
      EMPTY_USER_CASE_CONTEXT,
      {},
    )),
  );
  assert.equal(new Set(fingerprints).size, 3);
});

test('自由陈述保留显式勾选，用户时间线不假冒具体字段依据类别', () => {
  const context = {
    ...EMPTY_USER_CASE_CONTEXT,
    incidentDescription: '我记得大约 899 元，仍需核对',
  };
  const input = buildAISummaryInput([], context, { incidentDescription: true });
  assert.equal(input.userContext.incidentDescription, context.incidentDescription);
  assert.equal(input.timeline[0]?.source, 'user');
  assert.equal(input.timeline[0]?.sourceKind, 'unknown');
  const validated = validateAISummaryInput(input);
  assert.equal(validated.ok, true);
  if (!validated.ok) throw new Error('Expected valid summary input');
  assert.match(buildUserPrompt(validated.input), /来源：用户填写/);
  const altered = {
    ...input,
    timeline: [{ ...input.timeline[0], sourceKind: 'material-manual' as AISummaryFieldSourceKind }],
  };
  assert.equal(validateAISummaryInput(altered).ok, false);
});

test('来源分类只表达录入方式，不因确认、置信度或材料文件名改变', () => {
  const memory = field('amount', 'memory');
  assert.equal(fieldSourceKind({ ...memory, source: 'mock' }), 'synthetic');
  assert.equal(fieldSourceKind({ ...memory, source: 'user', basis: undefined }), 'memory');
  assert.equal(fieldSourceKind(field('amount', 'material-manual')), 'material-manual');
});
