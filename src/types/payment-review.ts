/** 所有文本、编号、原句和选择理由只留在本机。 */
export type TextRange = { start: number; end: number };
export type IdentityKey = 'platform' | 'orderId' | 'paymentId' | 'paidAt' | 'currency';
export type ValueOrigin = 'rule' | 'manual';

export type IdentityValue = {
  value: string;
  origin: ValueOrigin;
  range?: TextRange;
  /** 完整订单号与仅尾号严格区分；人工修正需显式提供完整号。 */
  complete?: boolean;
};
export type PaymentIdentity = Partial<Record<IdentityKey, IdentityValue>>;
/** 一份材料内部明确身份取值不一致；只能由用户按字段明确修正解决。 */
export type IdentityIssue = {
  key: IdentityKey;
  message: string;
  values: IdentityValue[];
};
export type AmountMeaning =
  | 'paid-total'
  | 'goods-total'
  | 'discount'
  | 'channel'
  | 'refund-request'
  | 'refund-received'
  | 'unknown';
export type PaymentCandidate = {
  id: string;
  meaning: AmountMeaning;
  cents: number;
  currency: string | null;
  origin: ValueOrigin;
  /** 金额的准确位置，允许同一原句中重复数字。 */
  range?: TextRange;
  sentenceRange?: TextRange;
  label: string;
};
export type CandidateRef = {
  materialId: string;
  version: number;
  candidateId: string;
};
/** 只在本笔交易内追溯转写来源，原图、文件名均不进入文字材料。 */
export type ImageTranscript = { imageId: string; corrected: boolean };
export type TextMaterialVersion = {
  transcript?: ImageTranscript;
  version: number;
  title: string;
  text: string;
  identity: PaymentIdentity;
  identityIssues: IdentityIssue[];
  candidates: PaymentCandidate[];
};
export type TextMaterial = TextMaterialVersion & {
  id: string;
  number: number;
  assigned: boolean;
  removed: boolean;
  history: TextMaterialVersion[];
};
export type PaymentTarget = {
  identity: PaymentIdentity;
  establishedFrom: { materialId: string; version: number };
};
export type PaymentDecision = {
  candidateRef: CandidateRef;
  cents: number;
  currency: string;
  reason: string;
  status: 'selected' | 'confirmed' | 'invalidated';
  invalidatedReason?: string;
};
export type PaymentReviewState = {
  /** 无当前订单时，用户明确选定一份独立整理非金额信息，不代表材料已归属。 */
  standaloneMaterialId?: string | null;
  materials: TextMaterial[];
  target: PaymentTarget | null;
  decision: PaymentDecision | null;
  deferred: boolean;
  /** 每次用户改选依据递增，保证同值换依据也撤销旧摘要。 */
  decisionRevision: number;
  notice: string;
};
export type PaymentAction =
  | { type: 'select-standalone'; materialId: string }
  | { type: 'add-material'; id: string; title: string; text: string; transcript?: ImageTranscript }
  | { type: 'replace-material'; id: string; title: string; text: string }
  | { type: 'remove-material'; id: string }
  | { type: 'unassign-material'; id: string }
  | { type: 'correct-identity'; id: string; key: IdentityKey; value: string; complete?: boolean }
  | { type: 'correct-candidate'; id: string; candidateId: string; meaning: AmountMeaning; cents: number; currency?: string | null }
  | { type: 'add-candidate'; id: string; meaning: AmountMeaning; cents: number; currency?: string | null; range?: TextRange; label?: string }
  | { type: 'establish-target'; materialId: string }
  | { type: 'assign-material'; materialId: string }
  /** 用户在核对页明确同意：以指定第一份为范围，将另一份归入同一订单。 */
  | { type: 'join-materials'; baseMaterialId: string; materialId: string }
  | { type: 'select-amount'; candidateRef: CandidateRef; reason: string }
  | { type: 'confirm-amount' }
  | { type: 'defer-conflict' };

export type AssignmentAssessment = {
  status: 'match' | 'different-order' | 'unknown' | 'contradiction';
  reasons: string[];
  gaps: string[];
  /** 待归入材料如已有不同口径一致的总额，先提示差异，不改变事实。 */
  totalDifferenceCents?: number;
};
export type ComparedCandidate = PaymentCandidate & {
  ref: CandidateRef;
  materialNumber: number;
  materialTitle: string;
  text: string;
};
export type PaymentComparison = {
  totals: ComparedCandidate[];
  channels: ComparedCandidate[];
  otherAmounts: ComparedCandidate[];
  /** 同支付、币种、含义均一致的不同实付总额。 */
  conflict: boolean;
  differenceCents: number | null;
  gaps: string[];
  /** 已归入的实付/未知含义尚有比较缺口时，不得把缺口当作“没有冲突”。 */
  blockingGaps: string[];
  channelGroups: {
    materialId: string;
    materialNumber: number;
    totalCents: number;
    matchesTotal: boolean | null;
  }[];
  /** 对明确支付渠道做算术核对，不将分项当作另一个实付总额。 */
  channelTotalCents: number | null;
  channelMatchesTotal: boolean | null;
};

export const AMOUNT_MEANING_LABELS: Record<AmountMeaning, string> = {
  'paid-total': '整单实付',
  'goods-total': '商品总额',
  discount: '优惠抵扣',
  channel: '支付渠道分项',
  'refund-request': '退款申请',
  'refund-received': '退款到账',
  unknown: '金额含义待核对',
};
export const IDENTITY_LABELS: Record<IdentityKey, string> = {
  platform: '平台',
  orderId: '完整订单号',
  paymentId: '支付流水',
  paidAt: '支付完成时间',
  currency: '币种',
};
