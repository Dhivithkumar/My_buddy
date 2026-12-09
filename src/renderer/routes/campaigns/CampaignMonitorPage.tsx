import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { CampaignRecord } from '../../../shared/schemas';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

const STAGES = [
  'validate',
  'resolve_area',
  'overture_query',
  'fsq_query',
  'osm_topup',
  'wikidata_query',
  'qualify_batch',
  'completed',
] as const;

export function CampaignMonitorPage({
  campaignId,
  onBack,
  onOpenBusinesses,
  onOpenMergeReview,
  onOpenCsvImport,
}: {
  campaignId: string | null;
  onBack: () => void;
  onOpenBusinesses: (campaignId: string) => void;
  onOpenMergeReview: () => void;
  onOpenCsvImport: (campaignId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(campaignId ?? '');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [manualBboxOpen, setManualBboxOpen] = useState(false);
  const [recheckStaleOnly, setRecheckStaleOnly] = useState(false);
  const [enableProbe, setEnableProbe] = useState(false);
  const [enableCt, setEnableCt] = useState(false);
  const [bboxForm, setBboxForm] = useState({
    displayName: '',
    minLon: '',
    minLat: '',
    maxLon: '',
    maxLat: '',
  });

  useEffect(() => {
    if (campaignId) setSelectedCampaignId(campaignId);
  }, [campaignId]);

  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const campaigns = campaignsQuery.data ?? [];
  const activeCampaign: CampaignRecord | undefined =
    campaigns.find((c) => c.id === selectedCampaignId) ?? campaigns[0];
  const resolvedId = activeCampaign?.id ?? '';

  const researchMutation = useMutation({
    mutationFn: () =>
      window.buddy.research.startCampaign({
        campaignId: resolvedId,
        recheckStaleOnly,
        enableCandidateProbe: enableProbe,
        enableCtLookup: enableCt,
      }),
    onSuccess: (job) => {
      setBanner({
        kind: 'success',
        text: `Queued website research job (${job.id}) in background worker.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['research-summaries'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to start website research',
      });
    },
  });

  const intelMutation = useMutation({
    mutationFn: () =>
      window.buddy.intel.runCampaign({
        campaignId: resolvedId,
      }),
    onSuccess: (res) => {
      setBanner({
        kind: 'success',
        text: `Queued opportunity matching (${res.matchJob.id}) and lead scoring (${res.scoreJob.id}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to queue opportunity/scoring jobs',
      });
    },
  });

  const generateDraftsMutation = useMutation({
    mutationFn: () =>
      window.buddy.drafts.generateBatch({
        campaignId: resolvedId,
        limit: 10,
      }),
    onSuccess: (res) => {
      setBanner({
        kind: 'success',
        text: `Generated ${res.drafts.length} outreach draft(s) (${res.cacheHits} cache hits, ${res.fallbackCount} fallback). Open Outbox to review & approve.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to generate campaign drafts',
      });
    },
  });

  const statusQuery = useQuery({
    queryKey: ['discovery-status', resolvedId],
    queryFn: () => window.buddy.discovery.getStatus(resolvedId),
    enabled: Boolean(resolvedId),
    refetchInterval: 1500,
  });

  useEffect(() => {
    const unsub = window.buddy.events.onDiscoveryProgress((payload) => {
      if (payload.campaignId === resolvedId) {
        void queryClient.invalidateQueries({ queryKey: ['discovery-status', resolvedId] });
        void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      }
    });
    return unsub;
  }, [queryClient, resolvedId]);

  const actionMutation = useMutation({
    mutationFn: async (action: 'start' | 'pause' | 'resume' | 'cancel' | 'retry') => {
      if (!resolvedId) throw new Error('Select a campaign first');
      switch (action) {
        case 'start':
          return window.buddy.discovery.start(resolvedId);
        case 'pause':
          return window.buddy.discovery.pause(resolvedId);
        case 'resume':
          return window.buddy.discovery.resume(resolvedId);
        case 'cancel':
          return window.buddy.discovery.cancel(resolvedId);
        case 'retry':
          return window.buddy.discovery.retryFailed(resolvedId);
      }
    },
    onSuccess: (run) => {
      setBanner({ kind: 'success', text: `Discovery state: ${run.state}.` });
      void queryClient.invalidateQueries({ queryKey: ['discovery-status', resolvedId] });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Discovery control failed',
      });
    },
  });

  const saveManualBboxMutation = useMutation({
    mutationFn: () => {
      if (!activeCampaign || activeCampaign.config.locations.length === 0) {
        throw new Error('Campaign has no location configured');
      }
      const loc = activeCampaign.config.locations[0]!;
      return window.buddy.areas.saveManual({
        country: loc.country,
        state: loc.state,
        city: loc.city,
        displayName: bboxForm.displayName.trim() || `${loc.city}, ${loc.country}`,
        minLon: Number(bboxForm.minLon),
        minLat: Number(bboxForm.minLat),
        maxLon: Number(bboxForm.maxLon),
        maxLat: Number(bboxForm.maxLat),
      });
    },
    onSuccess: (area) => {
      setManualBboxOpen(false);
      setBanner({ kind: 'success', text: `Saved bounding box for "${area.displayName}".` });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save bounding box',
      });
    },
  });

  const handleBboxSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    saveManualBboxMutation.mutate();
  };

  if (campaignsQuery.isLoading) {
    return <LoadingState label="Loading campaigns..." />;
  }

  const run = statusQuery.data?.run ?? null;
  const events = statusQuery.data?.events ?? [];
  const counters = run?.counters ?? {
    retrieved: 0,
    created: 0,
    duplicates: 0,
    mergeReviews: 0,
    skipped: 0,
    failedRequests: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Campaign Discovery Monitor</h2>
          <p className="mt-1 text-xs text-slate-400">
            Resumable worker pipeline: Overture Parquet → Foursquare OS → OSM Overpass top-up.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {campaigns.length > 0 && (
            <select
              value={resolvedId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              aria-label="Select campaign"
              className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white"
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.status})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onBack}
            className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            All Campaigns
          </button>
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {!activeCampaign ? (
        <ErrorBanner
          title="No campaigns available"
          message="Create a campaign first in Campaign Builder before starting discovery."
        />
      ) : (
        <>
          <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h3 className="text-base font-semibold text-white">{activeCampaign.name}</h3>
                  <StatusBadge label={run?.state ?? activeCampaign.status} />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  City:{' '}
                  {activeCampaign.config.locations
                    .map((l) => [l.city, l.state, l.country].filter(Boolean).join(', '))
                    .join(' · ')}{' '}
                  · Categories: {activeCampaign.config.categoryCodes.join(', ')} · Target:{' '}
                  {activeCampaign.config.targetCount}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(!run || run.state === 'completed' || run.state === 'cancelled') && (
                  <button
                    type="button"
                    disabled={actionMutation.isPending}
                    onClick={() => actionMutation.mutate('start')}
                    className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    Start Discovery
                  </button>
                )}
                {(run?.state === 'running' || run?.state === 'queued') && (
                  <button
                    type="button"
                    disabled={actionMutation.isPending}
                    onClick={() => actionMutation.mutate('pause')}
                    className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                  >
                    Pause
                  </button>
                )}
                {run?.state === 'paused' && (
                  <button
                    type="button"
                    disabled={actionMutation.isPending}
                    onClick={() => actionMutation.mutate('resume')}
                    className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    Resume
                  </button>
                )}
                {run?.state === 'failed' && (
                  <button
                    type="button"
                    disabled={actionMutation.isPending}
                    onClick={() => actionMutation.mutate('retry')}
                    className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    Retry Failed
                  </button>
                )}
                {run && (run.state === 'running' || run.state === 'queued' || run.state === 'paused') && (
                  <button
                    type="button"
                    disabled={actionMutation.isPending}
                    onClick={() => actionMutation.mutate('cancel')}
                    className="rounded border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/15"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setManualBboxOpen((v) => !v)}
                  className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  Manual Area BBox
                </button>
              </div>
            </div>

            {run?.lastError && (
              <div className="mt-4">
                <ErrorBanner title="Last Discovery Error" message={run.lastError} />
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {STAGES.map((stage) => {
                const isCurrent = run?.currentStage === stage;
                const doneIdx = run ? STAGES.indexOf(run.currentStage) : -1;
                const stageIdx = STAGES.indexOf(stage);
                const isPassed = run?.state === 'completed' || stageIdx < doneIdx;
                return (
                  <div
                    key={stage}
                    className={`rounded border px-3 py-2 text-xs ${
                      isCurrent
                        ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                        : isPassed
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400'
                    }`}
                  >
                    <div className="font-mono text-[11px]">{stage}</div>
                  </div>
                );
              })}
            </div>

            {run && (
              <div className="mt-4 space-y-3">
                {activeCampaign?.pipelineMode === 'full_pipeline' && (
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-sky-500/30 bg-sky-950/25 px-4 py-3 text-xs">
                    <div>
                      <span className="text-slate-300">Matching Qualified Leads: </span>
                      <strong className="text-base text-white">
                        {run.qualifiedMatchedCount} /{' '}
                        {activeCampaign.goalQualifiedCount ?? activeCampaign.config.targetCount}
                      </strong>
                    </div>
                    <div className="text-slate-400">
                      Businesses Checked & Researched:{' '}
                      <strong className="text-slate-200">{run.rawCheckedCount}</strong>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                  <span>
                    Overture: <strong className="text-white">{run.checkpoint.overtureStatus}</strong>
                  </span>
                  <span>
                    Foursquare OS: <strong className="text-white">{run.checkpoint.fsqStatus}</strong>
                  </span>
                  <span>
                    OSM Overpass: <strong className="text-white">{run.checkpoint.osmStatus}</strong>
                  </span>
                  <span>
                    Wikidata:{' '}
                    <strong className="text-white">
                      {run.checkpoint.wikidataStatus ?? 'pending'}
                    </strong>
                  </span>
                </div>

                {Object.keys(run.sourceCoverage ?? {}).length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {Object.entries(run.sourceCoverage).map(([sourceCode, stats]) => (
                      <span
                        key={sourceCode}
                        className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300"
                      >
                        <strong className="text-white">{sourceCode}</strong>: {stats.retrieved} found
                        {activeCampaign?.pipelineMode === 'full_pipeline'
                          ? `, ${stats.qualified} qualified`
                          : ''}{' '}
                        ({stats.status})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {manualBboxOpen && (
            <form
              onSubmit={handleBboxSubmit}
              className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-5"
            >
              <h4 className="text-sm font-semibold text-white">
                Manual Bounding Box Fallback (cached in SQLite area_cache)
              </h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                <input
                  type="text"
                  placeholder="Display Name"
                  value={bboxForm.displayName}
                  onChange={(e) => setBboxForm({ ...bboxForm, displayName: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="minLon (west)"
                  value={bboxForm.minLon}
                  onChange={(e) => setBboxForm({ ...bboxForm, minLon: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="minLat (south)"
                  value={bboxForm.minLat}
                  onChange={(e) => setBboxForm({ ...bboxForm, minLat: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="maxLon (east)"
                  value={bboxForm.maxLon}
                  onChange={(e) => setBboxForm({ ...bboxForm, maxLon: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="maxLat (north)"
                  value={bboxForm.maxLat}
                  onChange={(e) => setBboxForm({ ...bboxForm, maxLat: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={saveManualBboxMutation.isPending}
                className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                Save Bounding Box
              </button>
            </form>
          )}

          <section className="grid grid-cols-2 gap-4 sm:grid-cols-6">
            {[
              { label: 'Retrieved', value: counters.retrieved },
              { label: 'Created', value: counters.created },
              { label: 'Duplicates', value: counters.duplicates },
              { label: 'Merge Review', value: counters.mergeReviews },
              { label: 'Skipped', value: counters.skipped },
              { label: 'Failed Calls', value: counters.failedRequests },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg border border-slate-800 bg-slate-900/50 p-4"
              >
                <div className="text-xs text-slate-400">{stat.label}</div>
                <div className="mt-1 text-xl font-semibold text-white">{stat.value}</div>
              </div>
            ))}
          </section>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onOpenBusinesses(resolvedId)}
              className="rounded border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              View Campaign Businesses
            </button>
            <button
              type="button"
              onClick={onOpenMergeReview}
              className="rounded border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              Open Merge Review ({counters.mergeReviews})
            </button>
            <button
              type="button"
              onClick={() => onOpenCsvImport(resolvedId)}
              className="rounded border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              Import CSV into Campaign
            </button>
          </div>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Phase 3: Website Intelligence & Contact Verification
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Runs SSRF-safe HTTP/DNS/TLS/HTML signal checks, ownership scoring, and MX verification in the background worker.
              </p>
              <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-300">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={recheckStaleOnly}
                    onChange={(e) => setRecheckStaleOnly(e.target.checked)}
                  />
                  Recheck due (6h) / stale (&gt;30d) only
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={enableProbe}
                    onChange={(e) => setEnableProbe(e.target.checked)}
                  />
                  Enable candidate-domain probe
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={enableCt}
                    onChange={(e) => setEnableCt(e.target.checked)}
                  />
                  Enable crt.sh CT lookup
                </label>
              </div>
            </div>
            <button
              type="button"
              disabled={!resolvedId || researchMutation.isPending}
              onClick={() => researchMutation.mutate()}
              className="rounded bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {researchMutation.isPending ? 'Queueing...' : 'Run Website Research'}
            </button>
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Phase 4: Opportunity Matching &amp; Deterministic Lead Scoring
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Evaluates playbook rules against active Phase 3 facts and computes explainable 0–100 ranking scores (v1).
              </p>
            </div>
            <button
              type="button"
              disabled={!resolvedId || intelMutation.isPending}
              onClick={() => intelMutation.mutate()}
              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {intelMutation.isPending ? 'Queueing...' : 'Run Opportunities & Scoring'}
            </button>
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Phase 5: Generate AI Outreach Drafts (Human Review Required)
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Batches up to 10 top scored prospects per request grounded only in active facts; never auto-approves or auto-sends.
              </p>
            </div>
            <button
              type="button"
              disabled={!resolvedId || generateDraftsMutation.isPending}
              onClick={() => generateDraftsMutation.mutate()}
              className="rounded border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
            >
              {generateDraftsMutation.isPending
                ? 'Generating Drafts...'
                : 'Generate Batch Drafts (Top 10)'}
            </button>
          </section>

          <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
            <h3 className="text-sm font-semibold text-slate-200">
              Recent Activity Log (last {events.length} events)
            </h3>
            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto text-xs">
              {events.length === 0 ? (
                <p className="text-slate-500">No discovery events recorded yet.</p>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start justify-between gap-3 rounded border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                  >
                    <div>
                      <span
                        className={`mr-2 font-mono uppercase ${
                          ev.level === 'error'
                            ? 'text-rose-300'
                            : ev.level === 'warn'
                              ? 'text-amber-300'
                              : 'text-sky-300'
                        }`}
                      >
                        [{ev.stage}]
                      </span>
                      <span className="text-slate-200">{ev.message}</span>
                    </div>
                    <span className="shrink-0 text-slate-500">
                      {new Date(ev.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
