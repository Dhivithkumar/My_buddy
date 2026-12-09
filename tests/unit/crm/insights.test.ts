import { describe, expect, it } from 'vitest';
import { computeInsightsDashboard, type InsightsProspectInput } from '../../../src/core/crm';

describe('Phase 6 Insights Funnel, Rates, Score Comparisons & Lost Reasons', () => {
  it('handles empty datasets safely with null rates instead of NaN or 0%', () => {
    const empty = computeInsightsDashboard([], null);
    expect(empty.totalProspects).toBe(0);
    expect(empty.overallConversionRate).toBeNull();
    expect(empty.funnelStages.every((s) => s.reachedCount === 0)).toBe(true);
    expect(empty.funnelStages[1]!.conversionFromPrevious).toBeNull();
    expect(empty.scoreComparison.repliedAvgScore).toBeNull();
  });

  it('deduplicates prospect IDs, excludes failed/unsent drafts from Sent, compares scores, and ranks Lost reasons', () => {
    const rows: InsightsProspectInput[] = [
      // p1 reached Won (counts across entire funnel)
      {
        businessId: 'p1',
        categoryCode: 'dental',
        currentStage: 'Won',
        reachedStages: new Set(['Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won']),
        hasConfirmedOutboundMessage: true,
        latestOutreachAngle: 'Missing online booking flow',
        currentScoreTotal: 90,
        lostReason: null,
      },
      // Duplicate p1 row should NOT double-count
      {
        businessId: 'p1',
        categoryCode: 'dental',
        currentStage: 'Won',
        reachedStages: new Set(['Won']),
        hasConfirmedOutboundMessage: true,
        latestOutreachAngle: 'Missing online booking flow',
        currentScoreTotal: 90,
        lostReason: null,
      },
      // p2 Replied
      {
        businessId: 'p2',
        categoryCode: 'dental',
        currentStage: 'Replied',
        reachedStages: new Set(['Qualified', 'Drafted', 'Sent', 'Replied']),
        hasConfirmedOutboundMessage: true,
        latestOutreachAngle: 'Missing online booking flow',
        currentScoreTotal: 80,
        lostReason: null,
      },
      // p3 Sent but no reply
      {
        businessId: 'p3',
        categoryCode: 'restaurant',
        currentStage: 'Sent',
        reachedStages: new Set(['Qualified', 'Drafted', 'Sent']),
        hasConfirmedOutboundMessage: true,
        latestOutreachAngle: 'Outdated menu site',
        currentScoreTotal: 60,
        lostReason: null,
      },
      // p4 Drafted (failed send -> must NOT count as Sent!)
      {
        businessId: 'p4',
        categoryCode: 'restaurant',
        currentStage: 'Drafted',
        reachedStages: new Set(['Qualified', 'Drafted']),
        hasConfirmedOutboundMessage: false,
        latestOutreachAngle: 'Outdated menu site',
        currentScoreTotal: 55,
        lostReason: null,
      },
      // p5 Marked Lost from Qualified
      {
        businessId: 'p5',
        categoryCode: 'dental',
        currentStage: 'Lost',
        reachedStages: new Set(['Qualified', 'Lost']),
        hasConfirmedOutboundMessage: false,
        latestOutreachAngle: null,
        currentScoreTotal: 45,
        lostReason: 'Already has agency',
      },
      // p6 Marked Lost with unspecified reason
      {
        businessId: 'p6',
        categoryCode: 'dental',
        currentStage: 'Lost',
        reachedStages: new Set(['Lost']),
        hasConfirmedOutboundMessage: false,
        latestOutreachAngle: null,
        currentScoreTotal: 30,
        lostReason: null,
      },
    ];

    const res = computeInsightsDashboard(rows, 'camp_1');
    expect(res.totalProspects).toBe(6);
    expect(res.lostCount).toBe(2);

    const byStage = new Map(res.funnelStages.map((s) => [s.stage, s]));
    expect(byStage.get('Discovered')!.reachedCount).toBe(6);
    expect(byStage.get('Qualified')!.reachedCount).toBe(5);
    expect(byStage.get('Drafted')!.reachedCount).toBe(4);
    expect(byStage.get('Sent')!.reachedCount).toBe(3);
    expect(byStage.get('Replied')!.reachedCount).toBe(2);
    expect(byStage.get('Meeting')!.reachedCount).toBe(1);
    expect(byStage.get('Won')!.reachedCount).toBe(1);

    expect(res.overallConversionRate).toBeCloseTo(1 / 6, 3);
    expect(byStage.get('Replied')!.conversionFromPrevious).toBeCloseTo(2 / 3, 3);

    // Score comparison across Sent prospects only: Replied (90,80 => 85) vs Not replied (60 => 60)
    expect(res.scoreComparison.repliedAvgScore).toBe(85);
    expect(res.scoreComparison.repliedCount).toBe(2);
    expect(res.scoreComparison.notRepliedAvgScore).toBe(60);
    expect(res.scoreComparison.notRepliedCount).toBe(1);

    const dentalCat = res.replyRateByCategory.find((c) => c.categoryCode === 'dental')!;
    expect(dentalCat.sentCount).toBe(2);
    expect(dentalCat.repliedCount).toBe(2);
    expect(dentalCat.replyRate).toBe(1);

    expect(res.topLostReasons).toEqual([
      { reason: 'Already has agency', count: 1 },
      { reason: 'Unspecified', count: 1 },
    ]);
  });
});
