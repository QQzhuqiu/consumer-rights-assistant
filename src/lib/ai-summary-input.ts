import { canConfirmField } from '@/lib/field-provenance';
import { buildFactTimeline, FACT_TIMELINE_STATUS_LABELS } from '@/lib/fact-timeline';
import { buildMaterialChecklist } from '@/lib/material-checklist';
import type { SheetRow } from '@/lib/fact-sheet';
import {
  AI_SUMMARY_SENDABLE_FIELD_KEYS,
  AI_SUMMARY_USER_CONTEXT_KEYS,
  fieldSourceKind,
  type AISummaryInput,
  type AISummaryUserContextKey,
} from '@/types/ai-summary';
import type { ExtractedField } from '@/types/extraction';
import type { UserCaseContext } from '@/types/user-case';

export type SummaryContextSelection = Partial<
  Record<AISummaryUserContextKey, boolean>
>;

const TIMELINE_USER_KEY: Record<string, AISummaryUserContextKey | null> = {
  'transaction-date': null,
  'issue-discovered': 'issueDiscoveredAt',
  'incident-description': 'incidentDescription',
  'merchant-response': 'merchantResponseSummary',
};

/** 预览、本地整理和发送只使用这一份白名单派生输入。 */
export function buildAISummaryInput(
  fields: ExtractedField[],
  userContext: UserCaseContext,
  selectedKeys: SummaryContextSelection,
  summaryFacts: readonly SheetRow[] = [],
): AISummaryInput {
  const usableFields = fields.filter(canConfirmField);
  const confirmedFields = AI_SUMMARY_SENDABLE_FIELD_KEYS.flatMap((key) => {
    const field = usableFields.find((entry) => entry.key === key);
    if (!field?.confirmed || typeof field.value !== 'string') return [];
    if (key === 'amount' && field.basis?.kind === 'text') {
      // 金额字段投影只有数字；整单含义、真实币种和有效依据由正式事实单共同核实。
      // 没有该行时保守省略，不能在摘要中把裸数字猜成某种币种的整单实付。
      const fact = summaryFacts.find((entry) => entry.key === 'amount');
      if (fact?.label !== '整单实付' ||
          !/^\d+(?:\.\d{2})? [A-Z]{3}$/.test(fact.value) ||
          fact.value.split(' ')[0] !== field.value.trim()) return [];
      return [{ key, label: fact.label, value: fact.value, sourceKind: fieldSourceKind(field) }];
    }
    const value = field.value.trim();
    return value === ''
      ? []
      : [{ key, label: field.label, value, sourceKind: fieldSourceKind(field) }];
  });
  const sentContext: AISummaryInput['userContext'] = {};
  const skipped: AISummaryUserContextKey[] = [];
  for (const key of AI_SUMMARY_USER_CONTEXT_KEYS) {
    // 条件字段与界面保持一致，隐藏内容不能偷偷进入请求。
    if (
      (key === 'merchantResponseSummary' &&
        userContext.merchantResponseStatus !== 'responded') ||
      (key === 'desiredResolutionOther' &&
        userContext.desiredResolution !== 'other')
    ) {
      continue;
    }
    const value = userContext[key].trim();
    if (value === '') continue;
    if (selectedKeys[key] === true) sentContext[key] = value;
    else skipped.push(key);
  }
  const timeline = buildFactTimeline(usableFields, userContext)
    .filter((item) => {
      const userKey = TIMELINE_USER_KEY[item.id] ?? null;
      return userKey === null || sentContext[userKey] !== undefined;
    })
    .map((item) => ({
      label: item.label,
      value: item.value,
      source: item.source,
      sourceKind: item.sourceKind,
      status: FACT_TIMELINE_STATUS_LABELS[item.status],
    }));
  const materials =
    sentContext.evidenceNotes === undefined
      ? []
      : buildMaterialChecklist(userContext).map((item) => ({
          label: item.label,
          note: item.note,
          status: item.status,
        }));
  return {
    confirmedFields,
    userContext: sentContext,
    userSkippedKeys: skipped,
    timeline,
    materials,
  };
}

/** 固定白名单顺序使无关对象重建、字段排列变化不影响输入指纹。 */
export function summaryInputFingerprint(input: AISummaryInput): string {
  return JSON.stringify(input);
}

/** 凭证版本仅在本机参与失效判断，不进入发送输入。 */
export function summarySnapshotKey(
  input: AISummaryInput,
  evidenceVersion: string,
): string {
  return JSON.stringify([evidenceVersion, summaryInputFingerprint(input)]);
}
