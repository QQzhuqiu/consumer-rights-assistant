import { assessMaterialPair } from '@/lib/payment-review';
import type { AssignmentAssessment, PaymentReviewState, TextMaterial } from '@/types/payment-review';

export type MaterialAssociationCard = {
  base: TextMaterial;
  material: TextMaterial;
  assessment: AssignmentAssessment;
  title: string;
  scope: string;
  actionHint: string;
  duplicateOf?: TextMaterial;
};

/** Only exact current originals count as duplicates; titles and amounts are not evidence. */
export function findEarlierIdenticalMaterial(
  materials: TextMaterial[], material: TextMaterial,
): TextMaterial | undefined {
  if (material.removed || !material.text.trim()) return undefined;
  return materials.find(other =>
    !other.removed && other.number < material.number && other.text === material.text,
  );
}

/** Describes the existing assessment without establishing an order or changing assignment. */
export function buildMaterialAssociationCards(state: PaymentReviewState): MaterialAssociationCard[] {
  const available = state.materials.filter(material => !material.removed);
  const base = state.target
    ? available.find(material => material.id === state.target?.establishedFrom.materialId && material.assigned)
      ?? available.find(material => material.assigned)
    : available.find(material => material.id === state.standaloneMaterialId) ?? available[0];
  if (!base) return [];
  const assigned = available.filter(material => material.assigned).map(material => material.number).join('、');
  return available.filter(material => material !== base && !material.assigned).map(material => {
    const assessment = assessMaterialPair(state, base.id, material.id);
    const match = assessment.status === 'match';
    const scope = state.target
      ? `对照当前订单（参照材料 ${base.number}）；已归入材料 ${assigned}。`
      : state.standaloneMaterialId
        ? `参照材料 ${base.number}，目前仅单独整理它的非金额信息；尚未指定当前订单。`
        : `参照材料 ${base.number}；尚未指定当前订单，也未归入这些材料。`;
    return {
      base, material, assessment, scope,
      title: `材料 ${material.number}：${match ? '是同一笔订单吗？' : '暂不能归入'}`,
      actionHint: match
        ? state.target
          ? '归入后保留其他材料，实付仍需单独确认。'
          : `确认后以材料 ${base.number} 指定当前订单，并归入材料 ${material.number}；实付仍需单独确认。`
        : '可先分开放；补充或核对线索请到「整理材料 → 材料与来源」。',
      duplicateOf: findEarlierIdenticalMaterial(available, material),
    };
  });
}
