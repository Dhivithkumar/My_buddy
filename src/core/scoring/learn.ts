import type { ScoringWeightsConfig } from './weights';
import { validateWeightsConfig } from './weights';
import type { ScoreComponentKey } from './types';

export const LEARNING_MIN_TOTAL_SENDS = 100;
export const LEARNING_MIN_SUBGROUP_SAMPLE = 20;
export const LEARNING_MAX_WEIGHT_STEP = 5;
export const LEARNING_MIN_MEAN_DIFF = 0.08;

export type LearningWeightDimensionKey =
  | 'serviceFit'
  | 'websiteOpportunity'
  | 'contactQuality'
  | 'researchCompleteness'
  | 'legitimacy'
  | 'geographicFit';

const COMPONENT_TO_DIMENSION: Record<ScoreComponentKey, LearningWeightDimensionKey> = {
  service_fit: 'serviceFit',
  website_opportunity: 'websiteOpportunity',
  contact_quality: 'contactQuality',
  research_completeness: 'researchCompleteness',
  legitimacy: 'legitimacy',
  geographic_fit: 'geographicFit',
};

const DIMENSION_LABELS: Record<LearningWeightDimensionKey, string> = {
  serviceFit: 'Service Fit',
  websiteOpportunity: 'Website Opportunity',
  contactQuality: 'Contact Quality',
  researchCompleteness: 'Research Completeness',
  legitimacy: 'Legitimacy',
  geographicFit: 'Geographic Fit',
};

export interface LearningSendObservation {
  messageId: string;
  businessId: string;
  categoryCode: string;
  outreachAngle: string | null;
  replied: boolean;
  positiveReply: boolean;
  componentNormalizedValues: Partial<Record<LearningWeightDimensionKey, number>>;
}

export interface LearningSegmentStat {
  key: string;
  sends: number;
  replies: number;
  positiveReplies: number;
  replyRate: number | null;
  positiveReplyRate: number | null;
  sufficientSample: boolean;
}

export interface GeneratedWeightSuggestion {
  dimensionKey: LearningWeightDimensionKey;
  scopeLabel: string;
  currentWeight: number;
  suggestedWeight: number;
  proposedWeights: ScoringWeightsConfig;
  sampleSize: number;
  replyCount: number;
  replyRate: number;
  baselineReplyRate: number;
  reasonText: string;
  uncertaintyText: string;
}

export interface LearningAnalysisOutput {
  ready: boolean;
  totalSends: number;
  requiredSends: number;
  totalReplies: number;
  baselineReplyRate: number | null;
  statusMessage: string;
  byCategory: LearningSegmentStat[];
  byAngle: LearningSegmentStat[];
  suggestions: GeneratedWeightSuggestion[];
}

function roundRate(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 10_000) / 10_000;
}

function formatPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function extractComponentNormalizedMap(
  componentsJson: string,
): Partial<Record<LearningWeightDimensionKey, number>> {
  const out: Partial<Record<LearningWeightDimensionKey, number>> = {};
  try {
    const parsed = JSON.parse(componentsJson) as Array<{
      key?: ScoreComponentKey;
      normalizedValue?: number;
    }>;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      if (
        item.key &&
        item.key in COMPONENT_TO_DIMENSION &&
        typeof item.normalizedValue === 'number' &&
        Number.isFinite(item.normalizedValue)
      ) {
        out[COMPONENT_TO_DIMENSION[item.key]] = Math.max(0, Math.min(1, item.normalizedValue));
      }
    }
  } catch {
    // ignore malformed historical component payloads
  }
  return out;
}

function aggregateSegments(
  observations: readonly LearningSendObservation[],
  selector: (obs: LearningSendObservation) => string,
): LearningSegmentStat[] {
  const buckets = new Map<
    string,
    { sends: number; replies: number; positiveReplies: number }
  >();
  for (const obs of observations) {
    const key = selector(obs).trim() || 'unspecified';
    const cur = buckets.get(key) ?? { sends: 0, replies: 0, positiveReplies: 0 };
    cur.sends += 1;
    if (obs.replied) cur.replies += 1;
    if (obs.positiveReply) cur.positiveReplies += 1;
    buckets.set(key, cur);
  }
  return [...buckets.entries()]
    .map(([key, val]) => ({
      key,
      sends: val.sends,
      replies: val.replies,
      positiveReplies: val.positiveReplies,
      replyRate: roundRate(val.replies, val.sends),
      positiveReplyRate: roundRate(val.positiveReplies, val.sends),
      sufficientSample: val.sends >= LEARNING_MIN_SUBGROUP_SAMPLE,
    }))
    .sort((a, b) => b.sends - a.sends);
}

/**
 * Generates deterministic, explainable scoring weight suggestions from verified sent-message
 * and logged-reply evidence. Requires >= 100 sent messages and never mutates weights automatically.
 */
export function analyzeLearningOpportunities(input: {
  observations: readonly LearningSendObservation[];
  currentWeights: ScoringWeightsConfig;
  nextVersionName: string;
}): LearningAnalysisOutput {
  const totalSends = input.observations.length;
  const totalReplies = input.observations.filter((o) => o.replied).length;
  const baselineReplyRate = roundRate(totalReplies, totalSends);

  const byCategory = aggregateSegments(input.observations, (o) => o.categoryCode);
  const byAngle = aggregateSegments(
    input.observations,
    (o) => o.outreachAngle ?? 'no_angle_recorded',
  );

  if (totalSends < LEARNING_MIN_TOTAL_SENDS) {
    return {
      ready: false,
      totalSends,
      requiredSends: LEARNING_MIN_TOTAL_SENDS,
      totalReplies,
      baselineReplyRate,
      statusMessage: `Learning unavailable: ${totalSends}/${LEARNING_MIN_TOTAL_SENDS} confirmed outbound emails sent. Record at least ${LEARNING_MIN_TOTAL_SENDS} sends before weight suggestions can be computed without small-sample noise.`,
      byCategory,
      byAngle,
      suggestions: [],
    };
  }

  if (totalReplies === 0) {
    return {
      ready: true,
      totalSends,
      requiredSends: LEARNING_MIN_TOTAL_SENDS,
      totalReplies: 0,
      baselineReplyRate: 0,
      statusMessage: `${totalSends} confirmed sends recorded with 0 logged replies. No reliable signal exists to shift scoring weights yet.`,
      byCategory,
      byAngle,
      suggestions: [],
    };
  }

  const baseRate = baselineReplyRate ?? 0;
  const dimensions: LearningWeightDimensionKey[] = [
    'serviceFit',
    'websiteOpportunity',
    'contactQuality',
    'researchCompleteness',
    'legitimacy',
    'geographicFit',
  ];

  // Find candidate dimensions whose normalized score separates replied vs non-replied sends cleanly
  const diffs: Array<{
    key: LearningWeightDimensionKey;
    meanDiff: number;
    highGroupSends: number;
    highGroupReplies: number;
    highReplyRate: number;
  }> = [];

  for (const key of dimensions) {
    let repSum = 0;
    let repN = 0;
    let nonSum = 0;
    let nonN = 0;
    let highGroupSends = 0;
    let highGroupReplies = 0;

    for (const obs of input.observations) {
      const val = obs.componentNormalizedValues[key];
      if (typeof val !== 'number') continue;
      if (obs.replied) {
        repSum += val;
        repN += 1;
      } else {
        nonSum += val;
        nonN += 1;
      }
      if (val >= 0.7) {
        highGroupSends += 1;
        if (obs.replied) highGroupReplies += 1;
      }
    }

    if (repN === 0 || nonN === 0 || highGroupSends < LEARNING_MIN_SUBGROUP_SAMPLE) {
      continue;
    }

    const repMean = repSum / repN;
    const nonMean = nonSum / nonN;
    const meanDiff = repMean - nonMean;
    const highReplyRate = roundRate(highGroupReplies, highGroupSends) ?? 0;

    if (Math.abs(meanDiff) >= LEARNING_MIN_MEAN_DIFF) {
      diffs.push({
        key,
        meanDiff,
        highGroupSends,
        highGroupReplies,
        highReplyRate,
      });
    }
  }

  diffs.sort((a, b) => Math.abs(b.meanDiff) - Math.abs(a.meanDiff));

  if (diffs.length === 0) {
    return {
      ready: true,
      totalSends,
      requiredSends: LEARNING_MIN_TOTAL_SENDS,
      totalReplies,
      baselineReplyRate,
      statusMessage: `${totalSends} sends and ${totalReplies} replies analyzed (${formatPct(baseRate)} reply rate). Reply separation across scoring dimensions is below the ${LEARNING_MIN_MEAN_DIFF.toFixed(2)} minimum threshold; keep current weights (${input.currentWeights.version}).`,
      byCategory,
      byAngle,
      suggestions: [],
    };
  }

  const topDim = diffs[0]!;
  // Identify a counter-balancing dimension with lowest/opposite separation and >= 5 weight headroom
  const offsetCandidates = dimensions
    .filter((k) => k !== topDim.key)
    .map((k) => {
      const matched = diffs.find((d) => d.key === k);
      return { key: k, meanDiff: matched ? matched.meanDiff : 0 };
    })
    .sort((a, b) => (topDim.meanDiff > 0 ? a.meanDiff - b.meanDiff : b.meanDiff - a.meanDiff));

  const counterKey = offsetCandidates.find((c) => {
    const curWeight = input.currentWeights[c.key];
    return topDim.meanDiff > 0 ? curWeight >= 5 : curWeight <= 45;
  })?.key;

  if (!counterKey) {
    return {
      ready: true,
      totalSends,
      requiredSends: LEARNING_MIN_TOTAL_SENDS,
      totalReplies,
      baselineReplyRate,
      statusMessage: `${totalSends} sends analyzed; no balanced weight adjustment within safe bounds is possible.`,
      byCategory,
      byAngle,
      suggestions: [],
    };
  }

  const rawStep = Math.min(
    LEARNING_MAX_WEIGHT_STEP,
    Math.max(2, Math.round(Math.abs(topDim.meanDiff) * 15)),
  );
  const delta = topDim.meanDiff > 0 ? rawStep : -rawStep;

  // Ensure neither dimension drops below 5 or exceeds 45
  const currentPrimary = input.currentWeights[topDim.key];
  const currentCounter = input.currentWeights[counterKey];
  const clampedPrimary = Math.max(5, Math.min(45, currentPrimary + delta));
  const actualDelta = clampedPrimary - currentPrimary;
  const clampedCounter = currentCounter - actualDelta;

  if (actualDelta === 0 || clampedCounter < 5 || clampedCounter > 45) {
    return {
      ready: true,
      totalSends,
      requiredSends: LEARNING_MIN_TOTAL_SENDS,
      totalReplies,
      baselineReplyRate,
      statusMessage: `${totalSends} sends analyzed; weight headroom limits reached on ${DIMENSION_LABELS[topDim.key]}.`,
      byCategory,
      byAngle,
      suggestions: [],
    };
  }

  const proposedWeights: ScoringWeightsConfig = {
    ...input.currentWeights,
    version: input.nextVersionName,
    [topDim.key]: clampedPrimary,
    [counterKey]: clampedCounter,
  };
  validateWeightsConfig(proposedWeights);

  const strongestCategory = byCategory.find((c) => c.sufficientSample && c.replyRate !== null);
  const strongestAngle = byAngle.find((a) => a.sufficientSample && a.replyRate !== null);

  const rateDiffPp = ((topDim.highReplyRate - baseRate) * 100).toFixed(1);
  const sign = Number(rateDiffPp) >= 0 ? '+' : '';
  const segmentNoteParts: string[] = [];
  if (strongestCategory && strongestCategory.replyRate !== null) {
    segmentNoteParts.push(
      `largest category "${strongestCategory.key}" had ${formatPct(strongestCategory.replyRate)} replies (n=${strongestCategory.sends})`,
    );
  }
  if (strongestAngle && strongestAngle.replyRate !== null) {
    segmentNoteParts.push(
      `top angle "${strongestAngle.key}" had ${formatPct(strongestAngle.replyRate)} replies (n=${strongestAngle.sends})`,
    );
  }

  const reasonText =
    `${DIMENSION_LABELS[topDim.key]} high-scoring sends (n=${topDim.highGroupSends}) achieved ${formatPct(topDim.highReplyRate)} reply rate vs ${formatPct(baseRate)} overall baseline (${sign}${rateDiffPp} pp). ` +
    `Proposes shifting ${Math.abs(actualDelta)} points from ${DIMENSION_LABELS[counterKey]} (${currentCounter} -> ${clampedCounter}) to ${DIMENSION_LABELS[topDim.key]} (${currentPrimary} -> ${clampedPrimary})` +
    (segmentNoteParts.length > 0 ? `; context: ${segmentNoteParts.join('; ')}.` : '.');

  const uncertaintyText =
    `Observational correlation from ${totalSends} logged sends (${totalReplies} replies). Reply differences do not prove causation and can reflect category demand, timing, or manual message edits rather than the scoring weight alone.`;

  return {
    ready: true,
    totalSends,
    requiredSends: LEARNING_MIN_TOTAL_SENDS,
    totalReplies,
    baselineReplyRate,
    statusMessage: `Generated 1 bounded weight suggestion (${input.currentWeights.version} -> ${input.nextVersionName}) from ${totalSends} sent messages and ${totalReplies} logged replies.`,
    byCategory,
    byAngle,
    suggestions: [
      {
        dimensionKey: topDim.key,
        scopeLabel: `${DIMENSION_LABELS[topDim.key]} vs ${DIMENSION_LABELS[counterKey]}`,
        currentWeight: currentPrimary,
        suggestedWeight: clampedPrimary,
        proposedWeights,
        sampleSize: topDim.highGroupSends,
        replyCount: topDim.highGroupReplies,
        replyRate: topDim.highReplyRate,
        baselineReplyRate: baseRate,
        reasonText,
        uncertaintyText,
      },
    ],
  };
}
