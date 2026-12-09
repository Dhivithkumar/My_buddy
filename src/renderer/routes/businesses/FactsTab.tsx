import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FactRecord } from '../../../shared/types';
import { StatusBadge } from '../../components/StatusBadge';

export function FactsTab({
  businessId,
  facts,
  conflictKeys,
  staleFactCount,
  onBanner,
}: {
  businessId: string;
  facts: FactRecord[];
  conflictKeys: string[];
  staleFactCount: number;
  onBanner: (banner: { kind: 'success' | 'error'; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [showHistory, setShowHistory] = useState(false);

  const factMutation = useMutation({
    mutationFn: (input: { factId: string; decision: 'verify' | 'reject' }) =>
      window.buddy.research.setFactDecision(input),
    onSuccess: (updated) => {
      onBanner({
        kind: 'success',
        text: `Fact "${updated.key}" marked ${updated.status}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['research-summaries'] });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update fact',
      });
    },
  });

  const visibleFacts = showHistory
    ? facts
    : facts.filter((f) => f.status === 'observed' || f.status === 'verified');

  return (
    <div className="space-y-4">
      {conflictKeys.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
          Equal-rank source conflict detected on: <strong>{conflictKeys.join(', ')}</strong>. Verify
          or reject conflicting claims below rather than auto-overwriting.
        </div>
      )}

      {staleFactCount > 0 && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs text-sky-200">
          {staleFactCount} active fact(s) are older than 30 days. Re-run website checks before using
          them in outreach.
        </div>
      )}

      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">
            Stored Facts ({visibleFacts.length})
          </h3>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={showHistory}
              onChange={(e) => setShowHistory(e.target.checked)}
            />
            Show superseded & rejected history ({facts.length - visibleFacts.length})
          </label>
        </div>

        {visibleFacts.length === 0 ? (
          <p className="text-xs text-slate-400">
            No active facts recorded yet. Run Website Research to build evidenced facts.
          </p>
        ) : (
          <div className="space-y-2.5">
            {visibleFacts.map((fact) => (
              <div
                key={fact.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-800 bg-slate-950/60 p-3.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-semibold text-white">{fact.key}</code>
                    <StatusBadge
                      label={fact.status}
                      tone={
                        fact.status === 'verified'
                          ? 'success'
                          : fact.status === 'rejected'
                            ? 'danger'
                            : fact.status === 'superseded'
                              ? 'neutral'
                              : 'info'
                      }
                    />
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                      by {fact.confirmedBy} (rank {fact.sourceRank})
                    </span>
                    {fact.hasConflict && <StatusBadge label="Conflict" tone="warning" />}
                  </div>
                  <div className="font-mono text-slate-200">Value: {fact.valueJson}</div>
                  <div className="text-[11px] text-slate-400">
                    Evidence IDs: {fact.evidenceIdsJson} ·{' '}
                    {new Date(fact.createdAt).toLocaleString()}
                    {fact.supersededById && ` · Superseded by: ${fact.supersededById}`}
                  </div>
                </div>

                {(fact.status === 'observed' || fact.status === 'verified') && (
                  <div className="flex items-center gap-2">
                    {fact.status !== 'verified' && (
                      <button
                        type="button"
                        disabled={factMutation.isPending}
                        onClick={() => factMutation.mutate({ factId: fact.id, decision: 'verify' })}
                        className="rounded border border-emerald-500/40 px-2.5 py-1 text-xs text-emerald-200 hover:bg-emerald-500/15"
                      >
                        Verify
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={factMutation.isPending}
                      onClick={() => factMutation.mutate({ factId: fact.id, decision: 'reject' })}
                      className="rounded border border-rose-500/40 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/15"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
