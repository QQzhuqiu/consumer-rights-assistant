import type { SheetRow } from '@/lib/fact-sheet';
import {
  COMMUNICATION_INTENTS, COMMUNICATION_POINTS, COMMUNICATION_QUESTIONS, COMMUNICATION_TONES,
  type CommunicationFieldKey, type CommunicationFieldSource, type CommunicationInput,
  type CommunicationIntent, type CommunicationPoint, type CommunicationQuestion, type CommunicationResponse, type CommunicationSelection,
} from '@/types/communication';

const FIELD_KEYS: readonly CommunicationFieldKey[] = ['merchantName', 'itemName', 'transactionDate', 'amount'];
const SOURCE_KINDS: readonly CommunicationFieldSource[] = ['rule-text', 'material-manual', 'model'];
const MAX_LENGTH: Record<CommunicationFieldKey, number> = { merchantName: 120, itemName: 200, transactionDate: 30, amount: 48 };
const FIELD_LABELS: Record<CommunicationFieldKey, readonly CommunicationInput['confirmedFields'][number]['label'][]> = {
  merchantName: ['商家名称'], itemName: ['商品/服务名称'], transactionDate: ['交易日期'], amount: ['金额', '整单实付'],
};
const QUESTIONS: Record<CommunicationIntent, readonly CommunicationQuestion[]> = {
  'refund-progress': ['refund-route', 'refund-time'],
  'payment-check': ['payment-breakdown', 'payment-record'],
  'product-issue': ['product-process', 'product-evidence'],
  'delivery-status': ['delivery-location', 'delivery-time'],
  general: ['general-help'],
};
const DEFAULTS: Record<CommunicationIntent, CommunicationSelection> = {
  'refund-progress': { tone: 'courteous', points: ['current-status', 'next-step'], question: 'refund-route' },
  'payment-check': { tone: 'courteous', points: ['needed-materials'], question: 'payment-breakdown' },
  'product-issue': { tone: 'courteous', points: ['needed-materials', 'next-step'], question: 'product-process' },
  'delivery-status': { tone: 'courteous', points: ['current-status'], question: 'delivery-location' },
  general: { tone: 'courteous', points: ['written-reply'], question: 'general-help' },
};
const PURPOSE: Record<CommunicationIntent, string> = {
  'refund-progress': '我想咨询退款进度。',
  'payment-check': '我想对照订单和支付记录，核对付款金额。',
  'product-issue': '我想了解商品或服务问题的反馈与处理流程。',
  'delivery-status': '我想查询物流进度，请协助核对配送记录。',
  general: '我想咨询这笔消费的相关情况。',
};
const POINT_TEXT: Record<CommunicationPoint, string> = {
  'current-status': '请说明目前的处理进度。',
  'needed-materials': '如需补充材料，请告知具体需要哪些内容。',
  'next-step': '请告知接下来可以采取的处理步骤。',
  'written-reply': '方便的话，请以文字回复，便于我核对和保存。',
};
const QUESTION_TEXT: Record<CommunicationQuestion, string> = {
  'refund-route': '可以提供退款记录、退回渠道和相应时间信息吗？',
  'refund-time': '可以说明退款记录中的处理时间，以及后续应在哪里查询吗？',
  'payment-breakdown': '可以列明订单金额、优惠及各支付渠道的记录，帮助核对整单实付吗？',
  'payment-record': '应查看哪份订单或支付记录，才能核对这次付款？',
  'product-process': '这类商品或服务问题应通过什么流程反馈，后续如何跟进？',
  'product-evidence': '核对商品或服务情况需要哪些照片或说明？',
  'delivery-location': '可以说明物流记录所示的位置，以及应通过什么方式继续查询吗？',
  'delivery-time': '可以提供物流最新更新时间，以及后续的查询方式吗？',
  'general-help': '请告知适合的咨询入口或需要补充的信息。',
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && present.every(key => keys.includes(key));
}
function inList<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.includes(value as T);
}

/**
 * 不把其它栏位的金额/订单文字夹带为店名或商品。商品正常规格如128GB、9W、2件保留；
 * 有歧义的混合描述留在原核对页，不由沟通模块猜拆。此规则不改变原事实单。
 */
function safeValue(key: CommunicationFieldKey, value: string): boolean {
  if (!value || value !== value.trim() || value.length > MAX_LENGTH[key] || /[\r\n\u0000-\u001f]/.test(value)) return false;
  if (key === 'amount') {
    return /^(?:(?:CNY|RMB|USD|HKD|EUR|JPY|人民币|¥|￥)\s*)?\d{1,12}(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|CNY|RMB|USD|HKD|EUR|JPY)?$/i.test(value);
  }
  if (key === 'transactionDate') return /^\d{4}[-年/.]\d{1,2}[-月/.]\d{1,2}日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.test(value);
  // 已确认商品的规格标签可以带冒号；其它标签仍保守拒绝，原值不改写。
  const checked = key === 'itemName' ? value.replace(/(?:型号|规格|颜色|尺寸|容量|功率|数量|款式|尺码|版本)\s*[:：]\s*/g, '') : value;
  return !/(?:订单(?:号|编号)|支付(?:流水|号)|流水号|实付|付款金额|退款|到账|入账|欠退|赔偿|保证|(?:金额|总额|售价|价格|扣款|收款|支付)\s*(?:人民币|CNY|RMB|USD|HKD|EUR|JPY)?\s*\d|¥|￥|[：:\n|｜]|\d[\d,.]*\s*(?:元|CNY|RMB|USD|HKD|EUR|JPY))/i.test(checked);
}

function allowedLabel(key: CommunicationFieldKey, label: unknown): label is CommunicationInput['confirmedFields'][number]['label'] {
  return typeof label === 'string' && FIELD_LABELS[key].includes(label as CommunicationInput['confirmedFields'][number]['label']);
}
function validAmountSemantics(label: string, value: string): boolean {
  // 正式实付来自支付决策，必须保留投影中真实的币种，不允许在沟通层补币种。
  return label !== '整单实付' || /^\d{1,12}(?:\.\d{1,2})?\s+(?:CNY|USD|HKD|EUR|JPY)$/.test(value);
}

/** 只接收buildFactSheet(transaction).facts，不接收memories或裸fields；保留金额语义和币种。 */
export function buildCommunicationInput(facts: SheetRow[], intent: CommunicationIntent): CommunicationInput {
  const confirmedFields: CommunicationInput['confirmedFields'] = [];
  for (const key of FIELD_KEYS) {
    const fact = facts.find(entry => entry.key === key);
    if (!fact || !allowedLabel(key, fact.label)) continue;
    const value = fact.value.trim();
    if (!safeValue(key, value) || !validAmountSemantics(fact.label, value)) continue;
    // SheetRow的依据只有有限的正式事实来源；回忆、示例及失效状态不会被当作当前材料。
    const basis = fact.basis;
    const rule = /^(?:文本材料|图片转写) \d+ · 版本 \d+ · (?:由文本提取后本人确认|本地规则提取)$/.test(basis);
    const manual = /^(?:文本材料|图片转写) \d+ · 版本 \d+ · (?:对照文本手填|人工核对录入|人工补充，未标注原句)$/.test(basis) ||
      /^本地凭证 · 版本 \d+ · 对照(?:截图|PDF)手填$/.test(basis);
    if (!rule && !manual) continue;
    const sourceKind: CommunicationFieldSource = rule ? 'rule-text' : 'material-manual';
    confirmedFields.push({ key, label: fact.label, value, sourceKind });
  }
  return { intent, confirmedFields };
}

/** 固定字段顺序，无材料标识和时间等随机信息。 */
export function communicationFingerprint(input: CommunicationInput): string {
  return JSON.stringify(input);
}

export type CommunicationInputValidation =
  | { ok: true; input: CommunicationInput }
  | { ok: false; message: string };

export function validateCommunicationInput(value: unknown): CommunicationInputValidation {
  const fail = (): CommunicationInputValidation => ({ ok: false, message: '沟通请求包含未支持的内容，请返回页面重新选择目的。' });
  if (!record(value) || !exactKeys(value, ['intent', 'confirmedFields'])) return fail();
  if (!COMMUNICATION_INTENTS.some(item => item.value === value.intent) || !Array.isArray(value.confirmedFields) || value.confirmedFields.length > FIELD_KEYS.length) return fail();
  const confirmedFields: CommunicationInput['confirmedFields'] = [];
  const seen = new Set<string>();
  for (const field of value.confirmedFields) {
    if (!record(field) || !exactKeys(field, ['key', 'label', 'value', 'sourceKind']) ||
        !inList(field.key, FIELD_KEYS) || !inList(field.sourceKind, SOURCE_KINDS) ||
        !allowedLabel(field.key, field.label) || typeof field.value !== 'string' ||
        !safeValue(field.key, field.value) || !validAmountSemantics(field.label, field.value) || seen.has(field.key)) return fail();
    seen.add(field.key);
    confirmedFields.push({ key: field.key, label: field.label, value: field.value, sourceKind: field.sourceKind });
  }
  // 归一顺序，重复栏位拒绝，而不是后者覆盖前者。
  confirmedFields.sort((a, b) => FIELD_KEYS.indexOf(a.key) - FIELD_KEYS.indexOf(b.key));
  return { ok: true, input: { intent: value.intent as CommunicationIntent, confirmedFields } };
}

export type CommunicationSelectionValidation =
  | { ok: true; selection: CommunicationSelection }
  | { ok: false; message: string };

export function validateCommunicationSelection(value: unknown, intent: CommunicationIntent): CommunicationSelectionValidation {
  const fail = (): CommunicationSelectionValidation => ({ ok: false, message: '模型返回不符合有限选项要求，已保留本机参考。' });
  if (!record(value) || !exactKeys(value, ['tone', 'points', 'question']) ||
      !inList(value.tone, COMMUNICATION_TONES) || !Array.isArray(value.points) || value.points.length < 1 || value.points.length > 3 ||
      !value.points.every(point => inList(point, COMMUNICATION_POINTS)) || new Set(value.points).size !== value.points.length ||
      !inList(value.question, COMMUNICATION_QUESTIONS) || !QUESTIONS[intent].includes(value.question)) return fail();
  return { ok: true, selection: { tone: value.tone, points: [...value.points] as CommunicationPoint[], question: value.question } };
}

function render(input: CommunicationInput, selection: CommunicationSelection): string {
  const facts = input.confirmedFields.map(field => `${field.label}：${field.value}`).join('；');
  return [
    `${selection.tone === 'courteous' ? '您好，' : ''}${PURPOSE[input.intent]}`,
    facts ? `已对照材料确认：${facts}。` : '',
    selection.points.map(point => POINT_TEXT[point]).join(''),
    QUESTION_TEXT[selection.question],
    selection.tone === 'courteous' ? '谢谢。' : '',
  ].filter(Boolean).join('\n');
}

export function buildLocalCommunication(input: CommunicationInput): string {
  return render(input, DEFAULTS[input.intent]);
}

/** 不接受模型正文；即使调用方忘记校验，非法selection也只能得到本机文案。 */
export function renderModelCommunication(input: CommunicationInput, selection: CommunicationSelection): string {
  const checked = validateCommunicationSelection(selection, input.intent);
  return checked.ok ? render(input, checked.selection) : buildLocalCommunication(input);
}

export const COMMUNICATION_NO_KEY = '未配置模型密钥，本次使用本机沟通参考。';
export const COMMUNICATION_FALLBACK = '模型暂不可用或返回不符合要求，本次使用本机沟通参考。';

/** 模型不接收原文，只在既有语气、要点和追问间选择。 */
export function communicationModelPrompt(input: CommunicationInput): string {
  return `只输出json对象，不输出任何正文或事实。根据沟通目的，从下面的有限选项中选择语气、1至3个不重复要点及一个追问。不得增加键。\n` +
    `输出结构：{"tone":"courteous","points":["current-status"],"question":"${QUESTIONS[input.intent][0]}"}\n` +
    `tone选项：${JSON.stringify(COMMUNICATION_TONES)}；points选项：${JSON.stringify(COMMUNICATION_POINTS)}；question选项：${JSON.stringify(QUESTIONS[input.intent])}。\n` +
    `目的与用户已确认字段（仅用于选择，不能改写）：${JSON.stringify(input)}`;
}

export type CommunicationFetch = (url: string, init: RequestInit) => Promise<Response>;
export type CommunicationOutcome = { ok: true; selection: CommunicationSelection } | { ok: false; message: string };

/** 可注入fetch便于本机模拟；默认调用仅由服务端明确授权的请求触发。 */
export async function requestCommunication(
  apiKey: string,
  input: CommunicationInput,
  options: { fetchImpl?: CommunicationFetch; timeoutMs?: number } = {},
): Promise<CommunicationOutcome> {
  // 复用现有固定服务/模型配置，不接受客户端端点或模型覆盖。
  const { DEEPSEEK_ENDPOINT, DEEPSEEK_MODEL } = await import('@/lib/ai-summary-prompt');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
  try {
    const response = await (options.fetchImpl ?? globalThis.fetch)(DEEPSEEK_ENDPOINT, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [{ role: 'system', content: '你只选择有限的沟通语气、要点和追问。仅输出指定json，禁止自由生成事实、数字、结论或正文。' },
          { role: 'user', content: communicationModelPrompt(input) }],
        response_format: { type: 'json_object' }, max_tokens: 200, temperature: 0.2, stream: false,
      }),
    });
    if (!response.ok) return { ok: false, message: COMMUNICATION_FALLBACK };
    const body: unknown = await response.json();
    if (!record(body) || !Array.isArray(body.choices) || !record(body.choices[0]) || body.choices[0].finish_reason !== 'stop') return { ok: false, message: COMMUNICATION_FALLBACK };
    const message = body.choices[0].message;
    if (!record(message) || typeof message.content !== 'string' || message.content.length > 2000) return { ok: false, message: COMMUNICATION_FALLBACK };
    const selected = validateCommunicationSelection(JSON.parse(message.content), input.intent);
    return selected.ok ? { ok: true, selection: selected.selection } : { ok: false, message: COMMUNICATION_FALLBACK };
  } catch {
    return { ok: false, message: COMMUNICATION_FALLBACK };
  } finally {
    clearTimeout(timer);
  }
}

/** 服务端共享分支，可在不读取机器真实密钥的前提下完整模拟无密钥与模型结果。 */
export async function createCommunicationResponse(
  input: CommunicationInput,
  apiKey: string | undefined,
  options: { fetchImpl?: CommunicationFetch; timeoutMs?: number; disableModel?: boolean } = {},
): Promise<CommunicationResponse> {
  if (options.disableModel) {
    return { success: true, source: 'local', message: '当前服务仅使用本机沟通参考，未调用模型。' };
  }
  if (!apiKey?.trim()) return { success: true, source: 'local', message: COMMUNICATION_NO_KEY };
  const result = await requestCommunication(apiKey.trim(), input, options);
  return result.ok ? { success: true, source: 'model', selection: result.selection }
    : { success: true, source: 'local', message: result.message };
}
