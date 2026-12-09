import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

function formatPct(rate: number | null): string {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

export function LearningSuggestionsSection({ campaignId }: { campaignId: string }) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['learning-summary', campaignId],
    queryFn: () =>
      window.buddy.learning.getSummary(campaignId ? { campaignId } : undefined),
  });

  const analyzeMutation = useMutation({
    mutationFn: () =>
      window.buddy.learning.runAnalysis(campaignId ? { campaignId } : undefined),
    onSuccess: (res) => {
      setBanner({
        kind: 'success',
        text: res.statusMessage,
      });
      void queryClient.invalidateQueries({ queryKey: ['learning-summary'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to run learning analysis',
      });
    },
  });

  const decideMutation = useMutation({
    mutationFn: (input: { suggestionId: string; decision: 'accept' | 'reject' }) =>
      window.buddy.learning.decideSuggestion(input),
    onSuccess: (res) => {
      setBanner({
        kind: 'success',
        text:
          res.activatedVersion
            ? `Activated scoring weights version ${res.activatedVersion.version}. Earlier score history remains preserved.`
            : 'Weight suggestion rejected. Active scoring weights remain unchanged.',
      });
      void queryClient.invalidateQueries({ queryKey: ['learning-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save weight decision',
      });
    },
  });

  if (summaryQuery.isLoading) {
    return <LoadingState label="Checking reply-driven learning eligibility..." />;
  }

  if (summaryQuery.isError || !summaryQuery.data) {
    return (
      <ErrorBanner
        message={
          summaryQuery.error instanceof Error
            ? summaryQuery.error.message
            : 'Failed to load learning summary'
        }
      />
    );
  }

  const data = summaryQuery.data;

  return (
    <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Explainable Reply Learning &amp; Weight Suggestions (Human Approval Required)
          </h3>
          <p className="mt-1 text-slate-400">
            Active weights version:{' '}
            <code className="text-sky-300">{data.activeWeights.version}</code> (
            {data.totalSends}/{data.requiredSends} sent emails logged; {data.totalReplies} active replies). Weights never change automatically.
          </p>
        </div>

        <button
          type="button"
          disabled={analyzeMutation.isPending}
          onClick={() => analyzeMutation.mutate()}
          className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {analyzeMutation.isPending ? 'Analyzing...' : 'Check Weight Suggestions'}
        </button>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Learning Error" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      <div className="rounded border border-slate-800 bg-slate-950/60 p-3 text-slate-300">
        {data.statusMessage}
      </div>

      {/* Category & Angle Reply Rate Breakdown */}
      {(data.byCategory.length > 0 || data.byAngle.length > 0) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded border border-slate-800 bg-slate-950/50 p-3">
            <h4 className="mb-2 font-semibold text-slate-200">Reply Rate by Category</h4>
            {data.byCategory.length === 0 ? (
              <p className="text-slate-500">No sent data yet.</p>
            ) : (
              <div className="space-y-1">
                {data.byCategory.slice(0, 8).map((row) => (
                  <div key={row.key} className="flex justify-between gap-2 text-[11px]">
                    <span className="text-slate-300">
                      {row.key} (n={row.sends}{row.sufficientSample ? '' : ', low n'})
                    </span>
                    <span className="font-mono text-slate-200">
                      {row.replies}/{row.sends} ({formatPct(row.replyRate)})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/50 p-3">
            <h4 className="mb-2 font-semibold text-slate-200">Reply Rate by Outreach Angle</h4>
            {data.byAngle.length === 0 ? (
              <p className="text-slate-500">No outreach angle send data yet.</p>
            ) : (
              <div className="space-y-1">
                {data.byAngle.slice(0, 8).map((row) => (
                  <div key={row.key} className="flex justify-between gap-2 text-[11px]">
                    <span className="text-slate-300">
                      {row.key} (n={row.sends}{row.sufficientSample ? '' : ', low n'})
                    </span>
                    <span className="font-mono text-slate-200">
                      {row.replies}/{row.sends} ({formatPct(row.replyRate)})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pending & Decided Suggestions */}
      {data.suggestions.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-semibold text-slate-200">
            Weight Adjustment Proposals ({data.suggestions.length})
          </h4>
          {data.suggestions.map((s) => (
            <div
              key={s.id}
              className="space-y-2 rounded border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-white">
                  {s.scopeLabel}: {s.currentWeight} &rarr; {s.suggestedWeight} (from {s.baseWeightsVersion})
                </div>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-sky-300">
                  {s.status}
                  {s.decidedWeightsVersion ? ` (${s.decidedWeightsVersion})` : ''}
                </span>
              </div>
              <p className="text-slate-300">{s.reasonText}</p>
              <div className="text-[11px] text-slate-400">
                Sample: n={s.sampleSize}, Replies={s.replyCount} ({formatPct(s.replyRate)} vs baseline{' '}
                {formatPct(s.baselineReplyRate)})
              </div>
              <div className="rounded border border-amber-800/40 bg-amber-950/20 p-2 text-[11px] text-amber-200">
                <strong>Uncertainty &amp; Limitations:</strong> {s.uncertaintyText}
              </div>

              {s.status === 'pending' && (
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={decideMutation.isPending}
                    onClick={() =>
                      decideMutation.mutate({ suggestionId: s.id, decision: 'reject' })
                    }
                    className="rounded border border-rose-700/60 px-3 py-1 text-[11px] text-rose-300 hover:bg-rose-950/40"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={decideMutation.isPending}
                    onClick={() =>
                      decideMutation.mutate({ suggestionId: s.id, decision: 'accept' })
                    }
                    className="rounded bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                  >
                    Approve &amp; Activate New Version
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
