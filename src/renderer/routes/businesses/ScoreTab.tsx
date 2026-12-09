import type { ScoreRecord } from '../../../shared/types';
import { StatusBadge } from '../../components/StatusBadge';

export function ScoreTab({
  currentScore,
  scoreHistory,
}: {
  currentScore: ScoreRecord | null;
  scoreHistory: ScoreRecord[];
}) {
  if (!currentScore) {
    return (
      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs text-slate-400">
        No lead score has been computed for this business yet (unscored prospects are kept distinct
        from a genuine score of 0). Click &ldquo;Recalculate Opportunities &amp; Score&rdquo; above
        after matching opportunities.
      </section>
    );
  }

  const componentSum = currentScore.components.reduce((acc, c) => acc + c.contribution, 0);

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-lg font-semibold text-white">
                Lead Ranking Score: {currentScore.displayedTotal} / 100
              </h3>
              <StatusBadge label={`Weights ${currentScore.weightsVersion}`} tone="info" />
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Deterministic sort ranking across 6 weighted dimensions (not a purchase probability).
              Exact component sum: <span className="font-mono text-slate-200">{componentSum.toFixed(2)}</span>
              {' · '}Computed: {new Date(currentScore.computedAt).toLocaleString()}
            </p>
          </div>
          <div className="font-mono text-[11px] text-slate-400">
            Campaign Scope: {currentScore.campaignId ?? 'Global / Unbound'}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
          {currentScore.components.map((comp) => {
            const pct = comp.weight > 0 ? Math.min(100, (comp.contribution / comp.weight) * 100) : 0;
            return (
              <div
                key={comp.key}
                className="space-y-2 rounded border border-slate-800 bg-slate-950/60 p-4 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">{comp.label}</span>
                  <span className="font-mono text-sky-300">
                    {comp.contribution.toFixed(1)} / {comp.weight}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded bg-slate-800">
                  <div
                    className="h-full bg-sky-500"
                    style={{ width: `${pct.toFixed(1)}%` }}
                  />
                </div>

                <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-slate-400">
                  <span>Normalized: {comp.normalizedValue.toFixed(2)}</span>
                  <span>Weight: {comp.weight}</span>
                </div>

                <p className="text-slate-300">{comp.reason}</p>

                {comp.supportingRef && (
                  <div className="font-mono text-[11px] text-slate-400">
                    Supporting Ref: {comp.supportingRef}
                  </div>
                )}

                {comp.missingInfo.length > 0 && (
                  <div className="text-[11px] text-amber-300">
                    Missing: {comp.missingInfo.join('; ')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {scoreHistory.length > 1 && (
        <details className="rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-xs">
          <summary className="cursor-pointer font-medium text-slate-300">
            Score Version &amp; Recalculation History ({scoreHistory.length})
          </summary>
          <div className="mt-3 space-y-2">
            {scoreHistory.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px]"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-200">
                    {h.displayedTotal}/100 ({h.total.toFixed(2)})
                  </span>
                  <span className="ml-2 text-slate-400">weights: {h.weightsVersion}</span>
                  {h.isCurrent && <span className="ml-2 text-emerald-300">(current)</span>}
                </div>
                <span className="text-slate-400">
                  {new Date(h.computedAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
