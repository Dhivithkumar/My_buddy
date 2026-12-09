import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorBanner, LoadingState } from '../../components/FeedbackBanner';
import { LearningSuggestionsSection } from './LearningSuggestionsSection';

function formatPercent(rate: number | null): string {
  if (rate === null) {
    return '— (n/a)';
  }
  return `${(rate * 100).toFixed(1)}%`;
}

export function InsightsPage() {
  const [campaignId, setCampaignId] = useState('');

  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const insightsQuery = useQuery({
    queryKey: ['insights-dashboard', campaignId],
    queryFn: () =>
      window.buddy.insights.getDashboard(campaignId ? { campaignId } : {}),
  });

  if (insightsQuery.isLoading) {
    return <LoadingState label="Computing local CRM funnel analytics..." />;
  }
  if (insightsQuery.isError || !insightsQuery.data) {
    return (
      <ErrorBanner
        message={
          insightsQuery.error instanceof Error
            ? insightsQuery.error.message
            : 'Failed to compute insights'
        }
      />
    );
  }

  const data = insightsQuery.data;
  const campaigns = campaignsQuery.data ?? [];
  const maxFunnel = Math.max(1, ...data.funnelStages.map((s) => s.reachedCount));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Insights &amp; Funnel Analytics</h2>
          <p className="mt-1 text-xs text-slate-400">
            Computed locally from distinct SQLite prospects, CRM stage history, and confirmed outbound sends.
          </p>
        </div>

        <select
          value={campaignId}
          onChange={(e) => setCampaignId(e.target.value)}
          className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
        >
          <option value="">All Campaigns (Workspace-Wide)</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
          <div className="text-xs text-slate-400">Distinct Prospects</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white">{data.totalProspects}</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
          <div className="text-xs text-slate-400">Overall Win Rate (Won / Discovered)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-300">
            {formatPercent(data.overallConversionRate)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
          <div className="text-xs text-slate-400">Replied Avg Score vs Non-Replied</div>
          <div className="mt-1 font-mono text-sm font-semibold text-sky-200">
            {data.scoreComparison.repliedAvgScore !== null
              ? `${data.scoreComparison.repliedAvgScore} (n=${data.scoreComparison.repliedCount})`
              : '— (no replies)'}{' '}
            vs{' '}
            {data.scoreComparison.notRepliedAvgScore !== null
              ? `${data.scoreComparison.notRepliedAvgScore} (n=${data.scoreComparison.notRepliedCount})`
              : '— (none)'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
          <div className="text-xs text-slate-400">Marked Lost</div>
          <div className="mt-1 font-mono text-2xl font-bold text-amber-300">{data.lostCount}</div>
        </div>
      </div>

      {/* Funnel */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">Outreach Funnel (Distinct Prospects Reached)</h3>
          <span className="text-[11px] text-slate-400">Failed sends excluded from Sent</span>
        </div>

        <div className="space-y-2.5">
          {data.funnelStages.map((step, idx) => {
            const widthPct = Math.round((step.reachedCount / maxFunnel) * 100);
            return (
              <div key={step.stage} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-200">
                    {idx + 1}. {step.stage}{' '}
                    <span className="text-[11px] text-slate-500">
                      (current snapshot: {step.currentCount})
                    </span>
                  </span>
                  <span className="font-mono text-slate-300">
                    {step.reachedCount}{' '}
                    {idx > 0 && (
                      <span className="text-slate-400">
                        · Step conv: {formatPercent(step.conversionFromPrevious)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded bg-slate-950">
                  <div
                    className="h-full rounded bg-sky-600 transition-all"
                    style={{ width: `${step.reachedCount > 0 ? Math.max(3, widthPct) : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Reply Rate by Category */}
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="text-sm font-semibold text-white">Reply Rate by Category</h3>
          {data.replyRateByCategory.length === 0 ? (
            <p className="text-xs text-slate-500">No confirmed Sent prospects yet.</p>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Sent</th>
                  <th className="py-2 pr-3">Replied+</th>
                  <th className="py-2">Reply Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.replyRateByCategory.map((row) => (
                  <tr key={row.categoryCode}>
                    <td className="py-2 pr-3 text-slate-200">{row.categoryCode}</td>
                    <td className="py-2 pr-3 font-mono">{row.sentCount}</td>
                    <td className="py-2 pr-3 font-mono">{row.repliedCount}</td>
                    <td className="py-2 font-mono text-sky-300">{formatPercent(row.replyRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {/* Reply Rate by Outreach Angle */}
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="text-sm font-semibold text-white">Reply Rate by Outreach Angle</h3>
          {data.replyRateByAngle.length === 0 ? (
            <p className="text-xs text-slate-500">No confirmed Sent prospects yet.</p>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Angle</th>
                  <th className="py-2 pr-3">Sent</th>
                  <th className="py-2 pr-3">Replied+</th>
                  <th className="py-2">Reply Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.replyRateByAngle.map((row) => (
                  <tr key={row.angle}>
                    <td className="max-w-xs truncate py-2 pr-3 text-slate-200" title={row.angle}>
                      {row.angle}
                    </td>
                    <td className="py-2 pr-3 font-mono">{row.sentCount}</td>
                    <td className="py-2 pr-3 font-mono">{row.repliedCount}</td>
                    <td className="py-2 font-mono text-sky-300">{formatPercent(row.replyRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {/* Top Lost Reasons + Metric Transparency */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="text-sm font-semibold text-white">Top Recorded Lost Reasons</h3>
          {data.topLostReasons.length === 0 ? (
            <p className="text-xs text-slate-500">No prospects marked Lost.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {data.topLostReasons.map((item) => (
                <li
                  key={item.reason}
                  className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-3 py-2"
                >
                  <span className="text-slate-200">{item.reason}</span>
                  <span className="font-mono text-amber-300">{item.count}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-[11px] text-slate-400">
          <h3 className="text-sm font-semibold text-slate-200">Metric Calculation Definitions</h3>
          <p>
            <strong className="text-slate-300">Funnel:</strong> {data.metricDefinitions.funnelRule}
          </p>
          <p>
            <strong className="text-slate-300">Replies:</strong> {data.metricDefinitions.replyRateRule}
          </p>
          <p>
            <strong className="text-slate-300">Scores:</strong> {data.metricDefinitions.scoreComparisonRule}
          </p>
        </section>
      </div>

      <LearningSuggestionsSection campaignId={campaignId} />
    </div>
  );
}
