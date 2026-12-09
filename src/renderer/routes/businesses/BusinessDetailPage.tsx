import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { ContactsTab } from './ContactsTab';
import { CrmActivityTab } from './CrmActivityTab';
import { EvidenceTab } from './EvidenceTab';
import { FactsTab } from './FactsTab';
import { OpportunitiesTab } from './OpportunitiesTab';
import { OutreachDraftsTab } from './OutreachDraftsTab';
import { ScoreTab } from './ScoreTab';
import { getWebsiteClassChip } from './website-badge';

type DetailTab =
  | 'evidence'
  | 'opportunities'
  | 'score'
  | 'contacts'
  | 'facts'
  | 'crm'
  | 'outreach'
  | 'sources';

export function BusinessDetailPage({
  businessId,
  onBack,
  onSelectBusiness,
}: {
  businessId: string;
  onBack: () => void;
  onSelectBusiness: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<DetailTab>('evidence');
  const [reverseTargetId, setReverseTargetId] = useState<string | null>(null);
  const [confirmNoSiteOpen, setConfirmNoSiteOpen] = useState(false);
  const [manualUrlInput, setManualUrlInput] = useState('');
  const [enableProbe, setEnableProbe] = useState(false);
  const [enableCt, setEnableCt] = useState(false);
  const [legalKindInput, setLegalKindInput] = useState<'company' | 'sole_trader' | 'unknown'>('company');
  const [legalNoteInput, setLegalNoteInput] = useState('');
  const [countryExceptionNote, setCountryExceptionNote] = useState('');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const detailsQuery = useQuery({
    queryKey: ['business-details', businessId],
    queryFn: () => window.buddy.businesses.getDetails(businessId),
  });

  const researchQuery = useQuery({
    queryKey: ['business-research', businessId],
    queryFn: () => window.buddy.research.getBusinessBundle(businessId),
  });

  const intelQuery = useQuery({
    queryKey: ['business-intel', businessId],
    queryFn: () => window.buddy.intel.getBusinessBundle({ businessId }),
  });

  const countryExceptionQuery = useQuery({
    queryKey: ['country-exception', businessId],
    queryFn: () => window.buddy.compliance.getException(businessId),
  });

  const setLegalVerificationMutation = useMutation({
    mutationFn: (verifiedByHuman: boolean) =>
      window.buddy.businesses.setLegalVerification({
        businessId,
        legalKind: legalKindInput,
        verifiedByHuman,
        verificationNote: legalNoteInput.trim(),
      }),
    onSuccess: (updated) => {
      setLegalNoteInput('');
      setBanner({
        kind: 'success',
        text: `Updated legal status: ${updated.entityLegalKind} (human verified: ${updated.entityLegalVerifiedByHuman ? 'yes' : 'no'}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['business-details', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update legal verification',
      });
    },
  });

  const grantCountryExceptionMutation = useMutation({
    mutationFn: () =>
      window.buddy.compliance.grantException({
        businessId,
        verificationNote: countryExceptionNote.trim(),
      }),
    onSuccess: () => {
      setCountryExceptionNote('');
      setBanner({
        kind: 'success',
        text: 'Manual country approval exception recorded for this business.',
      });
      void queryClient.invalidateQueries({ queryKey: ['country-exception', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to grant manual country exception',
      });
    },
  });

  const revokeCountryExceptionMutation = useMutation({
    mutationFn: () => window.buddy.compliance.revokeException(businessId),
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Manual country approval revoked.' });
      void queryClient.invalidateQueries({ queryKey: ['country-exception', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
  });

  const recalcIntelMutation = useMutation({
    mutationFn: () => window.buddy.intel.runBusiness({ businessId }),
    onSuccess: () => {
      setBanner({
        kind: 'success',
        text: 'Queued opportunity matching & deterministic score recalculation.',
      });
      void queryClient.invalidateQueries({ queryKey: ['business-intel', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to enqueue scoring recalculation',
      });
    },
  });

  const reverseMutation = useMutation({
    mutationFn: (loserId: string) => window.buddy.entities.reverseMerge(loserId),
    onSuccess: () => {
      setReverseTargetId(null);
      setBanner({ kind: 'success', text: 'Merge reversed and original provenance restored.' });
      void queryClient.invalidateQueries({ queryKey: ['business-details', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
    },
    onError: (err) => {
      setReverseTargetId(null);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to reverse merge',
      });
    },
  });

  const runResearchMutation = useMutation({
    mutationFn: (overrideUrl?: string) =>
      window.buddy.research.researchBusiness({
        businessId,
        ...(overrideUrl ? { manualCandidateUrl: overrideUrl } : {}),
        enableCandidateProbe: enableProbe,
        enableCtLookup: enableCt,
      }),
    onSuccess: () => {
      setBanner({
        kind: 'success',
        text: 'Queued website intelligence & contact verification job in background worker.',
      });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to queue website research',
      });
    },
  });

  const overrideMutation = useMutation({
    mutationFn: (input: { mode: 'official_url' | 'no_website'; url?: string }) =>
      window.buddy.research.setWebsiteOverride({
        businessId,
        mode: input.mode,
        ...(input.url ? { url: input.url } : {}),
      }),
    onSuccess: (_res, vars) => {
      setConfirmNoSiteOpen(false);
      setManualUrlInput('');
      setBanner({
        kind: 'success',
        text:
          vars.mode === 'no_website'
            ? 'Recorded human verification: No website found in checked sources.'
            : 'Saved human-verified official website URL.',
      });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['research-summaries'] });
    },
    onError: (err) => {
      setConfirmNoSiteOpen(false);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save website override',
      });
    },
  });

  const handleManualOfficialSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!manualUrlInput.trim()) return;
    overrideMutation.mutate({ mode: 'official_url', url: manualUrlInput.trim() });
  };

  if (detailsQuery.isLoading) {
    return <LoadingState label="Loading business provenance..." />;
  }
  if (detailsQuery.isError || !detailsQuery.data) {
    return (
      <ErrorBanner
        message={
          detailsQuery.error instanceof Error
            ? detailsQuery.error.message
            : 'Business not found'
        }
      />
    );
  }

  const { business, sources, mergedChildren } = detailsQuery.data;
  const bundle = researchQuery.data;
  const intelBundle = intelQuery.data;
  const activeOppsCount =
    intelBundle?.opportunities.filter((o) => o.status === 'active').length ?? 0;
  const currentScore = intelBundle?.currentScore ?? null;
  const overallChip = bundle ? getWebsiteClassChip(bundle.overallClassification) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-white">{business.displayName}</h2>
            <StatusBadge label={business.status} />
            {overallChip && <StatusBadge label={overallChip.label} tone={overallChip.tone} />}
            <StatusBadge
              label={
                currentScore
                  ? `Score: ${currentScore.displayedTotal}/100 (${currentScore.weightsVersion})`
                  : 'Not scored yet'
              }
              tone={currentScore ? 'info' : 'neutral'}
            />
            {business.mergedIntoId && <StatusBadge label="merged" tone="warning" />}
          </div>
          <p className="mt-1 font-mono text-xs text-slate-400">
            ID: {business.id} · Normalized: {business.nameNorm}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={recalcIntelMutation.isPending}
            onClick={() => recalcIntelMutation.mutate()}
            className="rounded border border-sky-500/40 bg-sky-500/10 px-3.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"
          >
            {recalcIntelMutation.isPending
              ? 'Recalculating...'
              : 'Recalculate Opportunities & Score'}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            Back to Leads
          </button>
        </div>
      </div>

      {/* Research & Human Website Override Bar */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium text-slate-200">
              Website Research Status:{' '}
              <span className="text-sky-300">
                {bundle?.displayStatusText ?? 'Loading research summary...'}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Verified facts require stored evidence or explicit human confirmation. Unknown remains unknown.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={enableProbe}
                onChange={(e) => setEnableProbe(e.target.checked)}
              />
              Probe candidate domains (.in/.com)
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={enableCt}
                onChange={(e) => setEnableCt(e.target.checked)}
              />
              Query crt.sh CT logs
            </label>
            <button
              type="button"
              disabled={runResearchMutation.isPending}
              onClick={() => runResearchMutation.mutate(undefined)}
              className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-60"
            >
              {runResearchMutation.isPending ? 'Queueing...' : 'Run Website Check'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmNoSiteOpen(true)}
              className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Mark No Website
            </button>
          </div>
        </div>

        <form onSubmit={handleManualOfficialSubmit} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            placeholder="Enter verified official website URL (https://...)"
            value={manualUrlInput}
            onChange={(e) => setManualUrlInput(e.target.value)}
            className="min-w-72 flex-1 rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          />
          <button
            type="submit"
            disabled={overrideMutation.isPending || !manualUrlInput.trim()}
            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            Confirm Official Website
          </button>
          <button
            type="button"
            disabled={runResearchMutation.isPending || !manualUrlInput.trim()}
            onClick={() => runResearchMutation.mutate(manualUrlInput.trim())}
            className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            Probe URL Only
          </button>
        </form>
      </section>

      {/* Recipient Timezone & Country / Legal Verification Bar (Progressive Disclosure) */}
      <details className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
        <summary className="cursor-pointer font-medium text-slate-300">
          Compliance &amp; Timezone Verification ({business.countryCode ?? 'Country Unknown'} ·{' '}
          {business.timezoneConfidence === 'high' && business.ianaTimezone
            ? business.ianaTimezone
            : 'Timezone manual check'})
        </summary>
        <div className="mt-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium text-slate-200">
              Recipient Timezone &amp; Compliance Verification
            </div>
            <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-400">
              <span>
                Country:{' '}
                <strong className="text-white">{business.countryCode ?? 'Unknown (Blocked)'}</strong>
              </span>
              <span>
                Timezone (coord lookup):{' '}
                <strong className="text-white">
                  {business.timezoneConfidence === 'high' && business.ianaTimezone
                    ? business.ianaTimezone
                    : 'Unknown (manual review required)'}
                </strong>
              </span>
              <span>
                Legal Entity:{' '}
                <strong className="text-white">
                  {business.entityLegalKind ?? 'unknown'}{' '}
                  {business.entityLegalVerifiedByHuman ? '(Human Verified)' : '(Unverified)'}
                </strong>
              </span>
            </div>
          </div>
          {countryExceptionQuery.data && (
            <div className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-950/30 px-2.5 py-1 text-[11px] text-emerald-200">
              <span>Manual country exception active</span>
              <button
                type="button"
                onClick={() => revokeCountryExceptionMutation.mutate()}
                className="underline hover:text-white"
              >
                Revoke
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-950/60 p-2.5">
            <select
              value={legalKindInput}
              onChange={(e) =>
                setLegalKindInput(e.target.value as 'company' | 'sole_trader' | 'unknown')
              }
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
            >
              <option value="company">Company (Incorporated)</option>
              <option value="sole_trader">Sole Trader</option>
              <option value="unknown">Unknown</option>
            </select>
            <input
              type="text"
              placeholder="Verification proof note (required for UK company)"
              value={legalNoteInput}
              onChange={(e) => setLegalNoteInput(e.target.value)}
              className="min-w-44 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
            />
            <button
              type="button"
              disabled={setLegalVerificationMutation.isPending}
              onClick={() => setLegalVerificationMutation.mutate(legalKindInput === 'company')}
              className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-200 hover:bg-sky-500/20"
            >
              Save Legal Status
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-950/60 p-2.5">
            <input
              type="text"
              placeholder="Manual country approval note (e.g. AE/SG/NZ/ZA verification)"
              value={countryExceptionNote}
              onChange={(e) => setCountryExceptionNote(e.target.value)}
              className="min-w-48 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
            />
            <button
              type="button"
              disabled={
                grantCountryExceptionMutation.isPending || countryExceptionNote.trim().length < 3
              }
              onClick={() => grantCountryExceptionMutation.mutate()}
              className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
            >
              Grant Manual Country Approval
            </button>
          </div>
        </div>
        </div>
      </details>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {business.mergedIntoId && (
        <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <span>
            This record was merged into{' '}
            <button
              type="button"
              onClick={() => onSelectBusiness(business.mergedIntoId!)}
              className="underline"
            >
              {business.mergedIntoId}
            </button>
            .
          </span>
          <button
            type="button"
            onClick={() => setReverseTargetId(business.id)}
            className="rounded border border-amber-400/50 px-3 py-1 text-xs font-medium hover:bg-amber-500/20"
          >
            Reverse Merge
          </button>
        </div>
      )}

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
          <dt className="text-slate-400">Category & Location</dt>
          <dd className="mt-1 text-slate-100">
            {business.categoryCode} · {[business.city, business.state, business.countryCode].filter(Boolean).join(', ') || '—'}
          </dd>
          <dd className="mt-1 font-mono text-[11px] text-slate-400">
            Coords: {business.lat ?? '—'}, {business.lon ?? '—'} · Geohash7: {business.geohash7 ?? '—'}
          </dd>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
          <dt className="text-slate-400">Phone & Email (Imported / Raw)</dt>
          <dd className="mt-1 font-mono text-slate-100">
            E.164: {business.primaryPhoneE164 ?? 'Unverified / none'}
          </dd>
          <dd className="mt-1 text-slate-400">Raw phone: {business.primaryPhoneRaw ?? '—'}</dd>
          <dd className="mt-1 text-slate-400">Raw email: {business.emailRaw ?? '—'}</dd>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
          <dt className="text-slate-400">Website & Domain</dt>
          <dd className="mt-1 font-mono text-slate-100">
            Domain: {business.registrableDomain ?? 'None / excluded'}
          </dd>
          <dd className="mt-1 break-all text-slate-400">Raw URL: {business.websiteRaw ?? '—'}</dd>
        </div>
      </dl>

      {/* Prospect Detail Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-2 text-xs">
        {(
          [
            { id: 'evidence', label: `Evidence (${bundle?.evidence.length ?? 0})` },
            { id: 'opportunities', label: `Opportunities (${activeOppsCount})` },
            {
              id: 'score',
              label: `Score (${currentScore ? currentScore.displayedTotal : '—'})`,
            },
            { id: 'contacts', label: `Contacts (${bundle?.contacts.length ?? 0})` },
            {
              id: 'facts',
              label: `Facts (${bundle?.facts.filter((f) => f.status === 'observed' || f.status === 'verified').length ?? 0})${bundle && bundle.conflictKeys.length > 0 ? ` · ${bundle.conflictKeys.length} Conflict` : ''}`,
            },
            { id: 'crm', label: 'CRM & Activity' },
            { id: 'outreach', label: 'Outreach Drafts' },
            { id: 'sources', label: `Source Provenance (${sources.length})` },
          ] as Array<{ id: DetailTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-t border px-3.5 py-1.5 font-medium ${
              activeTab === tab.id
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'evidence' && bundle && (
        <EvidenceTab
          businessId={businessId}
          websites={bundle.websites}
          evidence={bundle.evidence}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'opportunities' && intelBundle && (
        <OpportunitiesTab
          opportunities={intelBundle.opportunities}
          onInspectFacts={() => setActiveTab('facts')}
          onInspectEvidence={() => setActiveTab('evidence')}
        />
      )}

      {activeTab === 'score' && intelBundle && (
        <ScoreTab
          currentScore={intelBundle.currentScore}
          scoreHistory={intelBundle.scoreHistory}
        />
      )}

      {activeTab === 'contacts' && bundle && (
        <ContactsTab
          businessId={businessId}
          contacts={bundle.contacts}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'facts' && bundle && (
        <FactsTab
          businessId={businessId}
          facts={bundle.facts}
          conflictKeys={bundle.conflictKeys}
          staleFactCount={bundle.staleFactCount}
          onBanner={setBanner}
        />
      )}

      {activeTab === 'crm' && (
        <CrmActivityTab businessId={businessId} onBanner={setBanner} />
      )}

      {activeTab === 'outreach' && <OutreachDraftsTab businessId={businessId} />}

      {activeTab === 'sources' && (
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="text-sm font-semibold text-white">
            Source Provenance & Raw Records ({sources.length})
          </h3>
          <div className="space-y-3">
            {sources.map((src) => (
              <div
                key={src.rawRecordId}
                className="rounded border border-slate-800 bg-slate-950/60 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge label={src.sourceCode} tone="info" />
                    <code className="text-slate-200">{src.sourceRef}</code>
                  </div>
                  <span className="text-slate-400">
                    Match: {src.matchMethod} ({src.matchConfidence.toFixed(2)}) ·{' '}
                    {new Date(src.fetchedAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-2 text-slate-300">
                  Licence: <strong>{src.recordLicence ?? src.sourceLicence}</strong> ·{' '}
                  {src.attributionText}
                </p>
                <details className="mt-2">
                  <summary className="cursor-pointer text-sky-400">View Raw Payload JSON</summary>
                  <pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
                    {src.payloadJson}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        </section>
      )}

      {mergedChildren.length > 0 && (
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="text-sm font-semibold text-white">
            Merged Child Records ({mergedChildren.length})
          </h3>
          <div className="space-y-2 text-xs">
            {mergedChildren.map((child) => (
              <div
                key={child.id}
                className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <span>
                  {child.displayName} (<code className="text-slate-400">{child.id}</code>)
                </span>
                <button
                  type="button"
                  onClick={() => setReverseTargetId(child.id)}
                  className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                >
                  Reverse Merge
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={reverseTargetId !== null}
        title="Reverse Business Merge"
        message="Restore this merged business back to its own standalone entity and restore its original source links?"
        confirmLabel="Reverse Merge"
        isPending={reverseMutation.isPending}
        onCancel={() => setReverseTargetId(null)}
        onConfirm={() => {
          if (reverseTargetId) reverseMutation.mutate(reverseTargetId);
        }}
      />

      <ConfirmDialog
        open={confirmNoSiteOpen}
        title="Confirm No Official Website"
        message={`Mark ${business.displayName} as "No website found in checked sources."?`}
        confirmLabel="Mark No Website Found"
        isPending={overrideMutation.isPending}
        onCancel={() => setConfirmNoSiteOpen(false)}
        onConfirm={() => overrideMutation.mutate({ mode: 'no_website' })}
      />
    </div>
  );
}
