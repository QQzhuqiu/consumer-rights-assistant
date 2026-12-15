import assert from 'node:assert/strict';
import test from 'node:test';
import { generateAnalysisInput } from '@/lib/analysis-input';
import { buildFactTimeline } from '@/lib/fact-timeline';
import {
  applyFieldEdit,
  createBlankFields,
  formatFieldBasis,
  invalidateMaterialFields,
} from '@/lib/field-provenance';
import type { ExtractedField, FieldBasis } from '@/types/extraction';
import { EMPTY_USER_CASE_CONTEXT } from '@/types/user-case';

const firstBasis: FieldBasis = {
  kind: 'material',
  materialId: 'first-material',
  materialName: '合成凭证-899.png',
  status: 'current',
};
const secondBasis: FieldBasis = {
  kind: 'material',
  materialId: 'second-material',
  materialName: '合成凭证-869.png',
  status: 'current',
};

function fieldsWithAmount(confirmed: boolean): ExtractedField[] {
  return createBlankFields().map((field): ExtractedField => {
    if (field.key === 'merchantName') {
      return {
        ...field,
        value: '合成商家',
        source: 'user',
        confirmed: true,
        basis: { kind: 'memory' },
      };
    }
    if (field.key === 'amount') {
      return { ...field, value: '899', source: 'user', confirmed, basis: { ...firstBasis } };
    }
    return field;
  });
}

test('未确认899只保留在待核对投影，确认后才作为事实并保留人工作者及依据', () => {
  const draft = fieldsWithAmount(false);
  const pending = generateAnalysisInput(draft);
  assert.equal(pending.ready, false);
  assert.equal(pending.confirmedFields.some((field) => field.key === 'amount'), false);
  assert.equal(pending.confirmedUnknown.some((field) => field.key === 'amount'), false);
  const unresolved = pending.unresolved.find((field) => field.key === 'amount')!;
  assert.equal(unresolved.value, '899');
  assert.equal(unresolved.source, 'user');
  assert.equal(unresolved.reason, 'NOT_CONFIRMED');
  assert.deepEqual(unresolved.basis, firstBasis);

  const confirmed = generateAnalysisInput(fieldsWithAmount(true));
  assert.equal(confirmed.ready, true);
  const amount = confirmed.confirmedFields.find((field) => field.key === 'amount')!;
  assert.equal(amount.value, '899');
  assert.equal(amount.source, 'user');
  assert.deepEqual(amount.basis, firstBasis);
  assert.match(formatFieldBasis(amount), /你手动填写.*合成凭证-899/);
  assert.equal(confirmed.unresolved.some((field) => field.key === 'amount'), false);
});

test('成功换材料保留899草稿，重新对照并确认869后事实只有869', () => {
  const original = fieldsWithAmount(true);
  const replaced = invalidateMaterialFields(original, 'first-material', 'replaced');
  const pending = generateAnalysisInput(replaced);
  assert.equal(pending.ready, false);
  assert.equal(pending.confirmedFields.some((field) => field.key === 'amount'), false);
  const oldAmount = pending.unresolved.find((field) => field.key === 'amount')!;
  assert.equal(oldAmount.value, '899');
  assert.deepEqual(oldAmount.basis, { ...firstBasis, status: 'replaced' });
  assert.equal(original.find((field) => field.key === 'amount')!.confirmed, true);

  const edited = replaced.map((field) =>
    field.key === 'amount' ? applyFieldEdit(field, '869', secondBasis) : field,
  );
  assert.equal(generateAnalysisInput(edited).confirmedFields.some((field) => field.key === 'amount'), false);
  const reviewed = edited.map((field) =>
    field.key === 'amount' ? { ...field, confirmed: true } : field,
  );
  const result = generateAnalysisInput(reviewed);
  assert.equal(result.ready, true);
  assert.deepEqual(result.confirmedFields.filter((field) => field.key === 'amount').map((field) => field.value), ['869']);
  assert.equal(result.unresolved.some((field) => field.key === 'amount'), false);
});

test('防御被误标为已确认的过期金额，原依据仍在但不进入事实或满足门槛', () => {
  for (const status of ['replaced', 'removed'] as const) {
    const invalid: ExtractedField[] = fieldsWithAmount(true).map((field): ExtractedField => field.key === 'amount'
      ? { ...field, basis: { ...firstBasis, status } }
      : field);
    const result = generateAnalysisInput(invalid);
    assert.equal(result.ready, false);
    assert.equal(result.confirmedFields.some((field) => field.key === 'amount'), false);
    assert.deepEqual(result.blockers.find((field) => field.key === 'amount'), {
      key: 'amount', label: '金额', reason: 'NOT_CONFIRMED', source: 'user',
    });
    const draft = result.unresolved.find((field) => field.key === 'amount')!;
    assert.equal(draft.confirmed, false);
    assert.equal(draft.value, '899');
    assert.deepEqual(draft.basis, { ...firstBasis, status });
    assert.equal(invalid.find((field) => field.key === 'amount')!.confirmed, true);
  }
});

test('空白未确认与明确确认未知各自独立，null不会补出事实金额或日期', () => {
  const blank = createBlankFields();
  const initial = generateAnalysisInput(blank);
  assert.equal(initial.confirmedFields.length, 0);
  assert.equal(initial.confirmedUnknown.length, 0);
  assert.equal(initial.unresolved.length, 5);
  assert.ok(initial.unresolved.every((field) => field.value === null && field.reason === 'NOT_CONFIRMED'));
  assert.deepEqual(buildFactTimeline(blank, EMPTY_USER_CASE_CONTEXT), []);

  const explicitlyUnknown = blank.map((field): ExtractedField =>
    field.key === 'amount' || field.key === 'transactionDate'
      ? { ...field, source: 'user', confirmed: true, basis: { kind: 'memory' } }
      : field);
  const unknown = generateAnalysisInput(explicitlyUnknown);
  assert.equal(unknown.confirmedFields.length, 0);
  assert.deepEqual(unknown.confirmedUnknown.map((field) => field.key), ['amount', 'transactionDate']);
  assert.ok(unknown.confirmedUnknown.every((field) => field.source === 'user' && field.basis?.kind === 'memory'));
  assert.equal(unknown.blockers.find((field) => field.key === 'amount')!.reason, 'CONFIRMED_NULL');
  const timeline = buildFactTimeline(explicitlyUnknown, EMPTY_USER_CASE_CONTEXT);
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].status, 'unknown');
  assert.equal(timeline[0].value, '尚未提供');
  assert.ok(explicitlyUnknown.every((field) => field.value === null));
});

test('已确认空白字符串仍是无可用值，不能伪装成已确认null', () => {
  const fields = fieldsWithAmount(true).map((field) =>
    field.key === 'amount' ? { ...field, value: '   ' } : field,
  );
  const result = generateAnalysisInput(fields);
  assert.equal(result.ready, false);
  assert.equal(result.confirmedUnknown.some((field) => field.key === 'amount'), false);
  const amount = result.unresolved.find((field) => field.key === 'amount')!;
  assert.equal(amount.reason, 'EMPTY_VALUE');
  assert.equal(amount.value, '   ');
  assert.deepEqual(amount.basis, firstBasis);
  assert.equal(fields.find((field) => field.key === 'amount')!.value, '   ');
  const blankDate = fields.map((field) => field.key === 'transactionDate'
    ? { ...field, value: '  ', confirmed: true }
    : field);
  assert.equal(
    buildFactTimeline(blankDate, EMPTY_USER_CASE_CONTEXT).some((item) => item.id === 'transaction-date'),
    false,
  );
});

test('已确认当前日期进入时间线并注明依据，过期日期不进入且保留独立用户陈述', () => {
  const fields = createBlankFields().map((field): ExtractedField => field.key === 'transactionDate'
    ? { ...field, value: '2026-12-01', source: 'user', confirmed: true, basis: { ...firstBasis } }
    : field);
  const context = {
    ...EMPTY_USER_CASE_CONTEXT,
    incidentDescription: '我记得金额大约899元，仍需核对。',
    issueDiscoveredAt: '收货后',
  };
  const current = buildFactTimeline(fields, context);
  const date = current.find((item) => item.id === 'transaction-date')!;
  assert.equal(date.value, '2026-12-01');
  assert.equal(date.source, 'evidence');
  assert.equal(date.note, formatFieldBasis(fields.find((field) => field.key === 'transactionDate')!));
  assert.equal(current.find((item) => item.id === 'incident-description')!.source, 'user');

  for (const status of ['replaced', 'removed'] as const) {
    const stale: ExtractedField[] = fields.map((field): ExtractedField => field.key === 'transactionDate'
      ? { ...field, basis: { ...firstBasis, status } }
      : field);
    const timeline = buildFactTimeline(stale, context);
    assert.equal(timeline.some((item) => item.id === 'transaction-date'), false);
    assert.equal(timeline.find((item) => item.id === 'incident-description')!.value, context.incidentDescription);
    assert.equal(generateAnalysisInput(stale).confirmedFields.some((field) => field.key === 'amount'), false);
  }
});
