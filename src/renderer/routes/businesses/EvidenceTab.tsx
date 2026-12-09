import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { OwnershipScoreBreakdown } from '../../../core/webintel/types';
import type {
  DetectorCategoryResultDto,
  EvidenceRecord,
  WebsiteDetectorsBundleDto,
  WebsiteRecord,
} from '../../../shared/types';
import { StatusBadge } from '../../components/StatusBadge';
import { getWebsiteClassChip } from './website-badge';

function safePrettyJson(rawJson: string): string {
  try {
    return JSON.stringify(JSON.parse(rawJson), null, 2);
  } catch {
    return rawJson;
  }
}

function parseOwnershipBreakdown(jsonText: string): OwnershipScoreBreakdown | null {
  try {
    return JSON.parse(jsonText) as OwnershipScoreBreakdown;
  } catch {
    return null;
  }
}

function parseDetectorBundle(ev: EvidenceRecord | undefined): WebsiteDetectorsBundleDto | null {
  if (!ev) return null;
  try {
    const parsed = JSON.parse(ev.valueJson) as { detectors?: WebsiteDetectorsBundleDto };
    return parsed.detectors ?? null;
  } catch {
    return null;
  }
}

function parseScreenshotMeta(ev: EvidenceRecord): {
  fileSizeBytes?: number;
  sha256Hash?: string;
  viewport?: { width: number; height: number };
} {
  try {
    return JSON.parse(ev.valueJson) as {
      fileSizeBytes?: number;
      sha256Hash?: string;
      viewport?: { width: number; height: number };
    };
  } catch {
    return {};
  }
}

function ScreenshotThumbnail({ evidenceId }: { evidenceId: string }) {
  const thumbQuery = useQuery({
    queryKey: ['artifact-data-url', 'screenshot', evidenceId],
    queryFn: () =>
      window.buddy.research.readArtifactDataUrl({ kind: 'screenshot', id: evidenceId }),
  });

  if (thumbQuery.isLoading) {
    return <div className="text-[11px] text-slate-400">Loading screenshot preview...</div>;
  }
  if (!thumbQuery.data) {
    return (
      <div className="text-[11px] text-amber-300">
        Screenshot preview file not found on disk.
      </div>
    );
  }
  return (
    <img
      src={thumbQuery.data}
      alt="Captured website viewport"
      className="mt-2 max-h-64 w-auto rounded border border-slate-700 object-contain"
    />
  );
}

function DetectorRowCard({
  title,
  cat,
}: {
  title: string;
  cat: DetectorCategoryResultDto;
}) {
  const badgeTone =
    cat.status === 'confirmed'
      ? 'success'
      : cat.status === 'probable'
        ? 'warning'
        : 'neutral';
  return (
    <div className="rounded border border-slate-800 bg-slate-950/60 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-200">{title}</span>
        <StatusBadge
          label={`${cat.status}${cat.detectedLabel ? `: ${cat.detectedLabel}` : ''}`}
          tone={badgeTone}
        />
      </div>
      <div className="mt-1 text-[11px] text-slate-400">
        Confidence: {cat.confidence} · Signals: {cat.signals.length}
      </div>
      {cat.signals.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
          {cat.signals.map((s, idx) => (
            <li key={`${s.signal}-${idx}`}>
              <code>{s.detectorName}</code> via <code>{s.signal}</code> ({s.strength})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EvidenceTab({
  businessId,
  websites,
  evidence,
  onBanner,
}: {
  businessId: string;
  websites: WebsiteRecord[];
  evidence: EvidenceRecord[];
  onBanner: (banner: { kind: 'success' | 'error'; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [noteText, setNoteText] = useState('');
  const [noteUrl, setNoteUrl] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');

  const psiQuery = useQuery({
    queryKey: ['business-psi', businessId],
    queryFn: () => window.buddy.research.getPsiForBusiness(businessId),
  });

  const runPsiMutation = useMutation({
    mutationFn: (force: boolean) =>
      window.buddy.research.runPsiForBusiness({ businessId, force }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['business-psi', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      onBanner({
        kind: res.status === 'success' ? 'success' : 'error',
        text:
          res.status === 'success'
            ? `Mobile PSI recorded: ${res.performanceScore ?? 'unknown'}/100 (${res.cached ? '30d cache' : 'fresh'}).`
            : res.errorMessage ?? `PSI check returned status: ${res.status}`,
      });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to run PageSpeed Insights check',
      });
    },
  });

  const runJsRenderMutation = useMutation({
    mutationFn: () =>
      window.buddy.research.runJsRenderForBusiness({ businessId, captureScreenshot: true }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      onBanner({
        kind: res.failed ? 'error' : 'success',
        text: res.failed
          ? res.errorMessage ?? 'Hidden JS render failed.'
          : `JS render completed${res.screenshotEvidence ? ' and saved compressed viewport screenshot.' : '.'}`,
      });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to execute sandboxed JS render',
      });
    },
  });

  const deleteScreenshotMutation = useMutation({
    mutationFn: (evidenceId: string) =>
      window.buddy.research.deleteScreenshotArtifact({ evidenceId }),
    onSuccess: (_res, evidenceId) => {
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['artifact-data-url', 'screenshot', evidenceId] });
      onBanner({
        kind: 'success',
        text: 'Screenshot file deleted and audited; timestamp, URL, and hash retained.',
      });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete screenshot artifact',
      });
    },
  });

  const latestDetectorEv = evidence.find((e) => e.kind === 'detector');
  const detectorBundle = parseDetectorBundle(latestDetectorEv);
  const screenshotRecords = evidence.filter((e) => e.kind === 'screenshot');
  const latestJsRender = evidence.find((e) => e.kind === 'js_render');
  const psi = psiQuery.data;

  const addNoteMutation = useMutation({
    mutationFn: () =>
      window.buddy.research.addManualNote({
        businessId,
        noteText: noteText.trim(),
        ...(noteUrl.trim() ? { url: noteUrl.trim() } : {}),
      }),
    onSuccess: () => {
      setNoteText('');
      setNoteUrl('');
      onBanner({ kind: 'success', text: 'Manual observation saved as immutable evidence.' });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add manual observation',
      });
    },
  });

  const handleAddNote = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    addNoteMutation.mutate();
  };

  const filteredEvidence =
    kindFilter === 'all' ? evidence : evidence.filter((ev) => ev.kind === kindFilter);

  return (
    <div className="space-y-6">
      {/* Checked Website Candidates & Ownership Breakdown */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">
            Inspected Websites & Candidate Domains ({websites.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={websites.length === 0 || runPsiMutation.isPending}
              onClick={() => runPsiMutation.mutate(false)}
              className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-slate-700 disabled:opacity-40"
            >
              {runPsiMutation.isPending ? 'Running PSI...' : 'Run Mobile PSI'}
            </button>
            <button
              type="button"
              disabled={websites.length === 0 || runJsRenderMutation.isPending}
              onClick={() => runJsRenderMutation.mutate()}
              className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-slate-700 disabled:opacity-40"
            >
              {runJsRenderMutation.isPending ? 'Rendering SPA...' : 'Run JS Render + Screenshot'}
            </button>
          </div>
        </div>

        {websites.length === 0 ? (
          <p className="text-xs text-slate-400">
            No domain candidates checked yet. Run Website Research above or inspect raw sources.
          </p>
        ) : (
          <div className="space-y-3">
            {websites.map((site) => {
              const chip = getWebsiteClassChip(site.classification);
              const breakdown = parseOwnershipBreakdown(site.ownershipSignalsJson);
              return (
                <div
                  key={site.id}
                  className="rounded border border-slate-800 bg-slate-950/60 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-semibold text-slate-100">{site.domain}</code>
                      <StatusBadge label={chip.label} tone={chip.tone} />
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                        origin: {site.sourceOrigin}
                      </span>
                    </div>
                    <div className="font-mono text-slate-200">
                      Ownership Score: <strong>{site.ownershipScore}</strong>/100
                    </div>
                  </div>

                  <div className="mt-2 grid grid-cols-1 gap-2 text-[11px] text-slate-400 sm:grid-cols-2">
                    <div className="break-all">URL: {site.finalUrl ?? site.url}</div>
                    <div>
                      HTTP Status: {site.httpStatus ?? '—'} · Attempts: {site.attemptCount} · Last
                      Checked:{' '}
                      {site.lastCheckedAt
                        ? new Date(site.lastCheckedAt).toLocaleString()
                        : 'Never'}
                    </div>
                  </div>

                  {site.nextRecheckAt && (
                    <div className="mt-1.5 text-[11px] text-amber-300">
                      Next qualifying recheck (&gt;= 6h window):{' '}
                      {new Date(site.nextRecheckAt).toLocaleString()}
                    </div>
                  )}

                  {breakdown && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-sky-400">
                        View Ownership Score Signals ({breakdown.rawScore} raw /{' '}
                        {breakdown.clampedScore} clamped)
                      </summary>
                      <div className="mt-2 space-y-1 rounded bg-slate-900/90 p-2.5">
                        {breakdown.rules.map((r) => (
                          <div
                            key={r.rule}
                            className="flex items-start justify-between gap-3 text-[11px]"
                          >
                            <span className={r.matched ? 'text-slate-100' : 'text-slate-500'}>
                              {r.detail}
                            </span>
                            <span
                              className={`shrink-0 font-mono ${
                                r.points > 0
                                  ? 'text-emerald-300'
                                  : r.points < 0
                                    ? 'text-rose-300'
                                    : 'text-slate-500'
                              }`}
                            >
                              {r.points > 0 ? `+${r.points}` : r.points}
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mobile PSI Speed Card (Observational Only) */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              PageSpeed Insights (Mobile Speed — Observational Only)
            </h3>
            <p className="text-[11px] text-slate-400">
              Cached 30 days per domain. Measured performance never modifies website classification or Phase 4 lead scoring.
            </p>
          </div>
          {psi && (
            <button
              type="button"
              disabled={runPsiMutation.isPending}
              onClick={() => runPsiMutation.mutate(true)}
              className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              Refresh PSI
            </button>
          )}
        </div>

        {!psi ? (
          <p className="text-slate-400">No PSI mobile check stored for this business yet.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 rounded border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-6">
            <div>
              <div className="text-[10px] uppercase text-slate-400">Performance</div>
              <div className="text-base font-bold text-white">
                {psi.performanceScore !== null ? `${psi.performanceScore}/100` : psi.status}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">FCP</div>
              <div className="font-mono text-slate-200">
                {psi.metrics.fcpMs !== null && psi.metrics.fcpMs !== undefined
                  ? `${(psi.metrics.fcpMs / 1000).toFixed(2)}s`
                  : 'unknown'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">LCP</div>
              <div className="font-mono text-slate-200">
                {psi.metrics.lcpMs !== null && psi.metrics.lcpMs !== undefined
                  ? `${(psi.metrics.lcpMs / 1000).toFixed(2)}s`
                  : 'unknown'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">CLS</div>
              <div className="font-mono text-slate-200">
                {psi.metrics.cls !== null && psi.metrics.cls !== undefined
                  ? String(psi.metrics.cls)
                  : 'unknown'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">TBT</div>
              <div className="font-mono text-slate-200">
                {psi.metrics.tbtMs !== null && psi.metrics.tbtMs !== undefined
                  ? `${Math.round(psi.metrics.tbtMs)} ms`
                  : 'unknown'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Measured</div>
              <div className="text-[11px] text-slate-300">
                {new Date(psi.fetchedAt).toLocaleDateString()}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Multi-Signal Tech & Feature Detectors */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Technology & Stack Detectors (CMS / Booking / E-Commerce / Payment)
          </h3>
          {detectorBundle && (
            <span className="text-[11px] text-slate-400">
              Observed {new Date(detectorBundle.observedAt).toLocaleString()}
            </span>
          )}
        </div>
        {!detectorBundle ? (
          <p className="text-slate-400">
            No multi-signal detector snapshot stored yet. Re-run research or JS render to inspect headers, scripts, iframes, and forms.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetectorRowCard title="CMS / Builder" cat={detectorBundle.cms} />
            <DetectorRowCard title="Online Booking" cat={detectorBundle.booking} />
            <DetectorRowCard title="E-Commerce" cat={detectorBundle.ecommerce} />
            <DetectorRowCard title="Payment Providers" cat={detectorBundle.payment} />
          </div>
        )}
      </section>

      {/* JS Render & Screenshot Artifacts */}
      {(latestJsRender || screenshotRecords.length > 0) && (
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
          <h3 className="text-sm font-semibold text-white">
            Sandboxed JS Render & Screenshots ({screenshotRecords.length})
          </h3>
          {latestJsRender && (
            <div className="rounded border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-300">
              Latest SPA DOM render at {new Date(latestJsRender.observedAt).toLocaleString()} ·{' '}
              <code>{latestJsRender.id}</code>
            </div>
          )}
          {screenshotRecords.map((sc) => {
            const meta = parseScreenshotMeta(sc);
            return (
              <div
                key={sc.id}
                className="rounded border border-slate-800 bg-slate-950/60 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-100">Viewport Screenshot</span>{' '}
                    <span className="text-[11px] text-slate-400">
                      ({new Date(sc.observedAt).toLocaleString()})
                    </span>
                  </div>
                  {sc.artifactPath ? (
                    <button
                      type="button"
                      disabled={deleteScreenshotMutation.isPending}
                      onClick={() => deleteScreenshotMutation.mutate(sc.id)}
                      className="rounded border border-rose-700/60 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/40 disabled:opacity-40"
                    >
                      Delete Screenshot File
                    </button>
                  ) : (
                    <StatusBadge label="Screenshot deleted (metadata preserved)" tone="warning" />
                  )}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  URL: {sc.url ?? 'unknown'} · Size: {meta.fileSizeBytes ?? '—'} bytes · SHA-256:{' '}
                  <code>{meta.sha256Hash ? meta.sha256Hash.slice(0, 16) : '—'}</code>
                </div>
                {sc.artifactPath && <ScreenshotThumbnail evidenceId={sc.id} />}
              </div>
            );
          })}
        </section>
      )}

      {/* Manual Observation Note Form */}
      <form
        onSubmit={handleAddNote}
        className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs"
      >
        <h3 className="text-sm font-semibold text-white">Add Manual Evidence Note</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            placeholder="Optional observed URL (https://...)"
            value={noteUrl}
            onChange={(e) => setNoteUrl(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <input
            type="text"
            required
            placeholder="What did you directly observe? (saved as manual_note evidence)"
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            className="sm:col-span-2 rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={addNoteMutation.isPending}
            className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-60"
          >
            {addNoteMutation.isPending ? 'Saving...' : 'Record Evidence Note'}
          </button>
        </div>
      </form>

      {/* Immutable Evidence Timeline */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">
            Observation Timeline ({filteredEvidence.length})
          </h3>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {[
              'all',
              'http_check',
              'html_signal',
              'detector',
              'psi_mobile',
              'js_render',
              'screenshot',
              'dns_mx',
              'ct_lookup',
              'osm_tag',
              'manual_note',
            ].map(
              (kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setKindFilter(kind)}
                  className={`rounded border px-2 py-0.5 ${
                    kindFilter === kind
                      ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {kind}
                </button>
              ),
            )}
          </div>
        </div>

        {filteredEvidence.length === 0 ? (
          <p className="text-xs text-slate-400">No evidence observations match this filter.</p>
        ) : (
          <div className="space-y-2.5">
            {filteredEvidence.map((ev) => (
              <div
                key={ev.id}
                className="rounded border border-slate-800 bg-slate-950/60 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge label={ev.kind} tone="info" />
                    <code className="text-[11px] text-slate-400">{ev.id}</code>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {new Date(ev.observedAt).toLocaleString()} · {ev.collectorVersion}
                  </span>
                </div>
                {ev.url && (
                  <p className="mt-1.5 break-all font-mono text-[11px] text-slate-300">
                    URL: {ev.url}
                  </p>
                )}
                <details className="mt-2">
                  <summary className="cursor-pointer text-sky-400">View Stored Evidence JSON</summary>
                  <pre className="mt-2 max-h-56 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-300">
                    {safePrettyJson(ev.valueJson)}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
