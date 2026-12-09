import { ALL_CRM_STAGES, CRM_FUNNEL_STAGES, type InsightsDashboardDto, type SharedCrmStage } from './types';

export interface InsightsProspectInput {
  businessId: string;
  categoryCode: string;
  currentStage: SharedCrmStage;
  reachedStages: ReadonlySet<SharedCrmStage>;
  hasConfirmedOutboundMessage: boolean;
  latestOutreachAngle: string | null;
  currentScoreTotal: number | null;
  lostReason: string | null;
}

export function computeSafeRate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) {
    return null;
  }
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

const REPLIED_MILESTONE_STAGES: ReadonlySet<SharedCrmStage> = new Set([
  'Replied',
  'Meeting',
  'Won',
]);

/**
 * Pure deterministic analytics calculator for Insights.
 * - Counts distinct business IDs only.
 * - Excludes failed/unconfirmed drafts from Sent funnel stage.
 * - Distinguishes zero denominator (`null`) from 0% (`0`).
 */
export function computeInsightsDashboard(
  prospects: readonly InsightsProspectInput[],
  campaignId: string | null,
): InsightsDashboardDto {
  const uniqueMap = new Map<string, InsightsProspectInput>();
  for (const item of prospects) {
    if (!uniqueMap.has(item.businessId)) {
      uniqueMap.set(item.businessId, item);
    }
  }
  const uniqueProspects = [...uniqueMap.values()];

  const currentCounts: Record<SharedCrmStage, number> = {
    Discovered: 0,
    Qualified: 0,
    Drafted: 0,
    Sent: 0,
    Replied: 0,
    Meeting: 0,
    Won: 0,
    Lost: 0,
  };

  const reachedSets: Record<SharedCrmStage, Set<string>> = {
    Discovered: new Set(),
    Qualified: new Set(),
    Drafted: new Set(),
    Sent: new Set(),
    Replied: new Set(),
    Meeting: new Set(),
    Won: new Set(),
    Lost: new Set(),
  };

  const categoryAgg = new Map<string, { sent: number; replied: number }>();
  const angleAgg = new Map<string, { sent: number; replied: number }>();
  const lostReasonAgg = new Map<string, number>();

  let repliedScoreSum = 0;
  let repliedScoreCount = 0;
  let nonRepliedScoreSum = 0;
  let nonRepliedScoreCount = 0;

  for (const p of uniqueProspects) {
    currentCounts[p.currentStage] = (currentCounts[p.currentStage] ?? 0) + 1;

    // Discovered baseline includes every active discovered prospect
    reachedSets.Discovered.add(p.businessId);

    const hasReached = (stage: SharedCrmStage): boolean =>
      p.currentStage === stage || p.reachedStages.has(stage);

    const isWon = p.currentStage === 'Won' || hasReached('Won');
    const isMeeting = isWon || hasReached('Meeting');
    const isReplied = isMeeting || hasReached('Replied');
    // Failed sends never count: Sent requires explicit Sent stage progression OR confirmed outbound message
    const isSent =
      p.hasConfirmedOutboundMessage ||
      hasReached('Sent') ||
      isReplied;
    const isDrafted = isSent || hasReached('Drafted');
    const isQualified = isDrafted || hasReached('Qualified');

    if (isQualified) reachedSets.Qualified.add(p.businessId);
    if (isDrafted) reachedSets.Drafted.add(p.businessId);
    if (isSent) reachedSets.Sent.add(p.businessId);
    if (isReplied) reachedSets.Replied.add(p.businessId);
    if (isMeeting) reachedSets.Meeting.add(p.businessId);
    if (isWon) reachedSets.Won.add(p.businessId);
    if (p.currentStage === 'Lost') {
      reachedSets.Lost.add(p.businessId);
      const reasonLabel = p.lostReason?.trim() || 'Unspecified';
      lostReasonAgg.set(reasonLabel, (lostReasonAgg.get(reasonLabel) ?? 0) + 1);
    }

    if (isSent) {
      const catEntry = categoryAgg.get(p.categoryCode) ?? { sent: 0, replied: 0 };
      catEntry.sent += 1;
      if (isReplied || REPLIED_MILESTONE_STAGES.has(p.currentStage)) {
        catEntry.replied += 1;
      }
      categoryAgg.set(p.categoryCode, catEntry);

      const angleKey = p.latestOutreachAngle?.trim() || 'Direct / No Playbook Angle';
      const angleEntry = angleAgg.get(angleKey) ?? { sent: 0, replied: 0 };
      angleEntry.sent += 1;
      if (isReplied) {
        angleEntry.replied += 1;
      }
      angleAgg.set(angleKey, angleEntry);

      if (p.currentScoreTotal !== null && Number.isFinite(p.currentScoreTotal)) {
        if (isReplied) {
          repliedScoreSum += p.currentScoreTotal;
          repliedScoreCount += 1;
        } else {
          nonRepliedScoreSum += p.currentScoreTotal;
          nonRepliedScoreCount += 1;
        }
      }
    }
  }

  const funnelStages = CRM_FUNNEL_STAGES.map((stage, index) => {
    const count = reachedSets[stage].size;
    const prevStage = index > 0 ? CRM_FUNNEL_STAGES[index - 1]! : null;
    const prevCount = prevStage ? reachedSets[prevStage].size : 0;
    return {
      stage,
      reachedCount: count,
      currentCount: currentCounts[stage],
      conversionFromPrevious: prevStage ? computeSafeRate(count, prevCount) : null,
    };
  });

  const discoveredTotal = reachedSets.Discovered.size;
  const wonTotal = reachedSets.Won.size;
  const overallConversionRate = computeSafeRate(wonTotal, discoveredTotal);

  const replyRateByCategory = [...categoryAgg.entries()]
    .map(([categoryCode, stats]) => ({
      categoryCode,
      sentCount: stats.sent,
      repliedCount: stats.replied,
      replyRate: computeSafeRate(stats.replied, stats.sent),
    }))
    .sort((a, b) => b.sentCount - a.sentCount || a.categoryCode.localeCompare(b.categoryCode));

  const replyRateByAngle = [...angleAgg.entries()]
    .map(([angle, stats]) => ({
      angle,
      sentCount: stats.sent,
      repliedCount: stats.replied,
      replyRate: computeSafeRate(stats.replied, stats.sent),
    }))
    .sort((a, b) => b.sentCount - a.sentCount || a.angle.localeCompare(b.angle));

  const topLostReasons = [...lostReasonAgg.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  const currentStageCounts = ALL_CRM_STAGES.map((stage) => ({
    stage,
    count: currentCounts[stage],
  }));

  return {
    campaignId,
    totalProspects: uniqueProspects.length,
    lostCount: currentCounts.Lost,
    funnelStages,
    currentStageCounts,
    overallConversionRate,
    replyRateByCategory,
    replyRateByAngle,
    scoreComparison: {
      repliedAvgScore:
        repliedScoreCount > 0 ? Math.round((repliedScoreSum / repliedScoreCount) * 10) / 10 : null,
      repliedCount: repliedScoreCount,
      notRepliedAvgScore:
        nonRepliedScoreCount > 0
          ? Math.round((nonRepliedScoreSum / nonRepliedScoreCount) * 10) / 10
          : null,
      notRepliedCount: nonRepliedScoreCount,
    },
    topLostReasons,
    metricDefinitions: {
      funnelRule:
        'Each funnel stage counts DISTINCT active businesses that legitimately reached that stage (via CRM stage history or confirmed outbound message). Failed sends are excluded.',
      replyRateRule:
        'Reply rate = distinct prospects reaching Replied, Meeting, or Won divided by distinct Sent prospects. Marked manually in Phase 6 (no Gmail read-only polling).',
      scoreComparisonRule:
        'Compares average current lead score (0–100) across Sent prospects that reached Replied/Meeting/Won vs Sent prospects without a recorded reply.',
    },
  };
}
