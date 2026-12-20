/** 沟通只接收有限目的及有材料依据的已确认字段，不接收自由陈述。 */
export const COMMUNICATION_INTENTS = [
  { value: 'refund-progress', label: '询问退款进度' },
  { value: 'payment-check', label: '核对付款金额' },
  { value: 'product-issue', label: '反馈商品问题' },
  { value: 'delivery-status', label: '查询物流进度' },
  { value: 'general', label: '一般咨询' },
] as const;

export type CommunicationIntent = (typeof COMMUNICATION_INTENTS)[number]['value'];
export type CommunicationFieldKey = 'merchantName' | 'itemName' | 'transactionDate' | 'amount';
export type CommunicationFieldSource = 'rule-text' | 'material-manual' | 'model';
export type CommunicationInput = {
  intent: CommunicationIntent;
  confirmedFields: {
    key: CommunicationFieldKey;
    label: '商家名称' | '商品/服务名称' | '交易日期' | '金额' | '整单实付';
    value: string;
    sourceKind: CommunicationFieldSource;
  }[];
};

export const COMMUNICATION_TONES = ['courteous', 'direct'] as const;
export type CommunicationTone = (typeof COMMUNICATION_TONES)[number];
export const COMMUNICATION_POINTS = ['current-status', 'needed-materials', 'next-step', 'written-reply'] as const;
export type CommunicationPoint = (typeof COMMUNICATION_POINTS)[number];
export const COMMUNICATION_QUESTIONS = [
  'refund-route', 'refund-time', 'payment-breakdown', 'payment-record',
  'product-process', 'product-evidence', 'delivery-location', 'delivery-time', 'general-help',
] as const;
export type CommunicationQuestion = (typeof COMMUNICATION_QUESTIONS)[number];

/** 模型只选择本机已有的语气、要点与追问，不允许返回正文或任何新事实。 */
export type CommunicationSelection = {
  tone: CommunicationTone;
  points: CommunicationPoint[];
  question: CommunicationQuestion;
};

export type CommunicationResponse =
  | { success: true; source: 'local'; message: string }
  | { success: true; source: 'model'; selection: CommunicationSelection }
  | { success: false; error: { code: string; message: string } };
