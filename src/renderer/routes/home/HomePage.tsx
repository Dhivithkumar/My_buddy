import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { SERVICE_PRESETS } from '../../../core/catalog/service-presets';
import type { LeadsQuickFilter } from '../../../shared/schemas';
import type { CrmReminderRecord } from '../../../shared/types';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

interface HomePageProps {
  onFindClients: (campaignId?: string) => void;
  onViewLeads: (quickFilter?: LeadsQuickFilter) => void;
  onOpenLead: (businessId: string) => void;
  onOpenOutreach: () => void;
  onOpenSettings: (tab?: 'business' | 'sources' | 'ai' | 'gmail' | 'rules' | 'privacy' | 'backup' | 'diagnostics') => void;
}

function formatDueRelative(dueAtIso: string): string {
  const dueMs = Date.parse(dueAtIso);
  if (!Number.isFinite(dueMs)) return dueAtIso;
  return new Date(dueMs).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function addDaysLocalDatetime(days: number): string {
  const dt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  dt.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function HomePage({
  onFindClients,
  onViewLeads,
  onOpenLead,
  onOpenOutreach,
  onOpenSettings,
}: HomePageProps) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [selectedPresets, setSelectedPresets] = useState<string[]>([
    'business_website',
    'website_redesign',
    'lead_gen_enquiries',
  ]);
  const [quickName, setQuickName] = useState('');
  const [quickBusiness, setQuickBusiness] = useState('');
  const [quickAddress, setQuickAddress] = useState('');
  const [quickContactEmail, setQuickContactEmail] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState<CrmReminderRecord | null>(null);
  const [rescheduleLocalValue, setRescheduleLocalValue] = useState('');
  const [lookupBusinessName, setLookupBusinessName] = useState('');
  const [lookupCity, setLookupCity] = useState('');
  const [lookupCountry, setLookupCountry] = useState('US');

  const summaryQuery = useQuery({
    queryKey: ['home-summary'],
    queryFn: () => window.buddy.home.getSummary(),
    refetchInterval: 4000,
  });

  const remindersQuery = useQuery({
    queryKey: ['today-reminders'],
    queryFn: () => window.buddy.reminders.listToday(),
  });

  const quickServicesMutation = useMutation({
    mutationFn: () => window.buddy.services.quickAddPresets({ presetCodes: selectedPresets }),
    onSuccess: (added) => {
      setBanner({
        kind: 'success',
        text: `Added ${added.length} service(s) to your profile. You are ready to find clients!`,
      });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save services',
      });
    },
  });

  const quickSetupMutation = useMutation({
    mutationFn: async () => {
      if (quickName.trim() && quickBusiness.trim() && quickAddress.trim()) {
        await window.buddy.settings.updateProfile({
          yourName: quickName.trim(),
          businessName: quickBusiness.trim(),
          physicalAddress: quickAddress.trim(),
          phone: '',
          email: quickContactEmail.trim(),
          emailSignature: '',
          writingTone: 'consultative',
          defaultLanguage: 'en',
          writingStyleSamples: [],
        });
      }
      if (quickContactEmail.trim()) {
        await window.buddy.governor.updateSettings({
          nominatimContactEmail: quickContactEmail.trim(),
          nominatimMinIntervalMs: 1000,
          overpassMinIntervalMs: 5000,
          overpassEndpoint: 'https://overpass-api.de/api/interpreter',
          overpassFallbackEndpoint: '',
          requestTimeoutMs: 60000,
        });
      }
    },
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Business details and search email saved.' });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['profile-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['governor-settings'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save quick setup details',
      });
    },
  });

  const completeReminderMutation = useMutation({
    mutationFn: (reminderId: string) => window.buddy.reminders.complete({ reminderId }),
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Follow-up marked complete.' });
      void queryClient.invalidateQueries({ queryKey: ['today-reminders'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    },
  });

  const resumeSearchMutation = useMutation({
    mutationFn: (campaignId: string) => window.buddy.discovery.resume(campaignId),
    onSuccess: (_run, campaignId) => {
      setBanner({ kind: 'success', text: 'Previous search resumed from saved checkpoint.' });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      onFindClients(campaignId);
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not resume previous search',
      });
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: (input: { reminderId: string; dueAtIso: string; reason?: string }) =>
      window.buddy.reminders.reschedule(input),
    onSuccess: () => {
      setRescheduleTarget(null);
      setBanner({ kind: 'success', text: 'Follow-up rescheduled.' });
      void queryClient.invalidateQueries({ queryKey: ['today-reminders'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    },
  });

  const quickLookupMutation = useMutation({
    mutationFn: (input: { businessName: string; city: string; country: string }) =>
      window.buddy.search.quickLookup(input),
    onSuccess: (res) => {
      setBanner({
        kind: 'success',
        text: 'Quick Lookup started. Checking website and contact email...',
      });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      onFindClients(res.campaignId);
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not start Quick Lookup',
      });
    },
  });

  if (summaryQuery.isLoading) {
    return <LoadingState label="Loading your client workspace..." />;
  }

  const summary = summaryQuery.data;
  const remindersData = remindersQuery.data;
  const dueList = [...(remindersData?.overdue ?? []), ...(remindersData?.dueToday ?? [])];
  const needsOnboarding =
    summary &&
    (!summary.onboarding.hasProfile ||
      !summary.onboarding.hasGovernorEmail ||
      summary.onboarding.activeServiceCount === 0);

  const handleQuickSetupSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    quickSetupMutation.mutate();
  };

  const handleQuickLookupSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const businessName = lookupBusinessName.trim();
    const city = lookupCity.trim();
    const country = lookupCountry.trim().toUpperCase();
    if (!businessName || !city || country.length !== 2) {
      setBanner({
        kind: 'error',
        text: 'Enter a business name, city, and 2-letter country code (e.g. US, GB, CA).',
      });
      return;
    }
    quickLookupMutation.mutate({ businessName, city, country });
  };

  return (
    <div className="space-y-6">
      {/* Header + 4 Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Welcome back to My Buddy AI</h2>
          <p className="mt-1 text-sm text-slate-400">
            Find businesses without websites worldwide, discover their contact emails, and manage outreach in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onFindClients()}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
          >
            Find Businesses Without Websites &amp; Emails
          </button>
          <button
            type="button"
            onClick={() => onViewLeads('no_website_with_email')}
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25"
          >
            No Website + Email Leads
          </button>
          <button
            type="button"
            onClick={() => onViewLeads('best_opportunities')}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800"
          >
            View Best Leads
          </button>
          <button
            type="button"
            onClick={onOpenOutreach}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800"
          >
            Review Emails
            {summary && summary.pendingDraftsCount > 0 ? ` (${summary.pendingDraftsCount})` : ''}
          </button>
          {summary?.latestSearch && (
            <button
              type="button"
              onClick={() => onFindClients(summary.latestSearch!.campaignId)}
              className="rounded-lg border border-sky-500/40 bg-sky-950/40 px-3.5 py-2 text-sm font-medium text-sky-200 hover:bg-sky-900/50"
            >
              Continue Previous Search
            </button>
          )}
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Action Needed" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {/* Instant Quick Lookup Bar */}
      <section className="rounded-xl border border-sky-500/30 bg-slate-900/75 p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Instant Quick Lookup</h3>
            <p className="text-xs text-slate-400">
              Look up a specific business by name and city to check its website status and find a contact email.
            </p>
          </div>
        </div>
        <form
          onSubmit={handleQuickLookupSubmit}
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-12"
        >
          <input
            type="text"
            placeholder="Business Name (e.g. Acme Dental)"
            value={lookupBusinessName}
            onChange={(e) => setLookupBusinessName(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 sm:col-span-5"
          />
          <input
            type="text"
            placeholder="City (e.g. Austin)"
            value={lookupCity}
            onChange={(e) => setLookupCity(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 sm:col-span-3"
          />
          <input
            type="text"
            placeholder="Country (e.g. US)"
            maxLength={2}
            value={lookupCountry}
            onChange={(e) => setLookupCountry(e.target.value.toUpperCase())}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm uppercase text-white placeholder:text-slate-500 sm:col-span-1"
          />
          <button
            type="submit"
            disabled={quickLookupMutation.isPending}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50 sm:col-span-3"
          >
            {quickLookupMutation.isPending ? 'Checking...' : 'Check Website & Find Email'}
          </button>
        </form>
      </section>

      {/* Active Background Search / Research Banner */}
      {summary && summary.activeJobsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-950/30 px-5 py-3.5 text-sm">
          <div className="flex items-center gap-3">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-sky-400" />
            <div>
              <div className="font-medium text-white">
                {summary.activeJobSummary ?? 'Background search in progress'}
              </div>
              <div className="text-xs text-slate-300">
                You can keep browsing leads while My Buddy AI finishes checking records.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onFindClients(summary.latestSearch?.campaignId)}
            className="rounded-md border border-sky-500/50 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
          >
            View Live Progress
          </button>
        </div>
      )}

      {/* Continue Interrupted / Paused Search Banner */}
      {summary?.latestSearch &&
        summary.activeJobsCount === 0 &&
        (summary.latestSearch.runState === 'paused' ||
          summary.latestSearch.runState === 'failed' ||
          summary.latestSearch.runState === 'cancelled') && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/25 px-5 py-3.5 text-sm">
            <div>
              <div className="font-semibold text-white">
                Continue Previous Search: {summary.latestSearch.name}
              </div>
              <div className="text-xs text-slate-300">
                Saved progress ({summary.latestSearch.createdCount} of {summary.latestSearch.targetCount}{' '}
                target) is preserved — resume right where My Buddy AI left off without duplicate entries.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={resumeSearchMutation.isPending}
                onClick={() => resumeSearchMutation.mutate(summary.latestSearch!.campaignId)}
                className="rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {resumeSearchMutation.isPending ? 'Resuming...' : 'Resume Search'}
              </button>
              <button
                type="button"
                onClick={() => onFindClients(summary.latestSearch!.campaignId)}
                className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Open Monitor
              </button>
            </div>
          </div>
        )}

      {/* Guided First-Run Quick Setup (Only shown until basics are filled) */}
      {needsOnboarding && (
        <section className="space-y-4 rounded-xl border border-amber-500/35 bg-slate-900/75 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-white">Quick 2-Minute Setup</h3>
              <p className="text-xs text-slate-300">
                Complete these essentials once so live business search and compliant outreach work cleanly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenSettings('business')}
              className="text-xs text-sky-300 hover:underline"
            >
              Open Full Settings &rarr;
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Step 1: Business identity & contact email for map search */}
            <form
              onSubmit={handleQuickSetupSubmit}
              className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">1. Your Business &amp; Search Email</span>
                <span
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    summary.onboarding.hasProfile && summary.onboarding.hasGovernorEmail
                      ? 'bg-emerald-900/50 text-emerald-200'
                      : 'bg-amber-900/50 text-amber-200'
                  }`}
                >
                  {summary.onboarding.hasProfile && summary.onboarding.hasGovernorEmail
                    ? 'Ready ✓'
                    : 'Required'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Your Name *"
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                />
                <input
                  type="text"
                  placeholder="Your Business / Agency Name *"
                  value={quickBusiness}
                  onChange={(e) => setQuickBusiness(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
                />
              </div>
              <input
                type="email"
                placeholder="Your Email (for replies & public map lookup compliance) *"
                value={quickContactEmail}
                onChange={(e) => setQuickContactEmail(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
              />
              <input
                type="text"
                placeholder="Business Mailing Address (required in email footers) *"
                value={quickAddress}
                onChange={(e) => setQuickAddress(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white"
              />
              <button
                type="submit"
                disabled={quickSetupMutation.isPending}
                className="rounded bg-sky-600 px-3.5 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {quickSetupMutation.isPending ? 'Saving...' : 'Save Business Details'}
              </button>
            </form>

            {/* Step 2: 1-Click Service Presets */}
            <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">2. Services You Want to Sell</span>
                <span
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    summary.onboarding.activeServiceCount > 0
                      ? 'bg-emerald-900/50 text-emerald-200'
                      : 'bg-amber-900/50 text-amber-200'
                  }`}
                >
                  {summary.onboarding.activeServiceCount > 0
                    ? `${summary.onboarding.activeServiceCount} Active ✓`
                    : 'Pick at least 1'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {SERVICE_PRESETS.slice(0, 6).map((preset) => {
                  const checked = selectedPresets.includes(preset.code);
                  return (
                    <label
                      key={preset.code}
                      className={`flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 ${
                        checked
                          ? 'border-sky-500/60 bg-sky-500/10 text-white'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedPresets((prev) =>
                            checked ? prev.filter((c) => c !== preset.code) : [...prev, preset.code],
                          )
                        }
                      />
                      <span className="truncate">{preset.name}</span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={selectedPresets.length === 0 || quickServicesMutation.isPending}
                onClick={() => quickServicesMutation.mutate()}
                className="rounded bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {quickServicesMutation.isPending ? 'Adding...' : 'Enable Selected Services'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 8 Actionable Metrics Cards */}
      {summary && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => onViewLeads()}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Businesses Found</div>
            <div className="mt-1 text-2xl font-bold text-white">{summary.totalBusinesses}</div>
            <div className="mt-1 text-[11px] text-sky-300">+{summary.newTodayCount} added today</div>
          </button>

          <button
            type="button"
            onClick={() => onViewLeads('best_opportunities')}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Qualified Leads</div>
            <div className="mt-1 text-2xl font-bold text-emerald-300">{summary.qualifiedCount}</div>
            <div className="mt-1 text-[11px] text-slate-400">Ready for your pipeline</div>
          </button>

          <button
            type="button"
            onClick={() => onViewLeads('high_score')}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">High-Priority Leads</div>
            <div className="mt-1 text-2xl font-bold text-sky-300">{summary.highPriorityCount}</div>
            <div className="mt-1 text-[11px] text-slate-400">Lead score 65 or higher</div>
          </button>

          <button
            type="button"
            onClick={() => onViewLeads('verified_email')}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Verified Emails</div>
            <div className="mt-1 text-2xl font-bold text-white">{summary.verifiedEmailCount}</div>
            <div className="mt-1 text-[11px] text-slate-400">Published or confirmed</div>
          </button>

          <button
            type="button"
            onClick={onOpenOutreach}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Emails Sent</div>
            <div className="mt-1 text-2xl font-bold text-white">{summary.emailsSentCount}</div>
            <div className="mt-1 text-[11px] text-slate-400">
              {summary.pendingDraftsCount} awaiting your review
            </div>
          </button>

          <button
            type="button"
            onClick={() => onViewLeads('replied')}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Replies Logged</div>
            <div className="mt-1 text-2xl font-bold text-emerald-300">{summary.repliesReceivedCount}</div>
            <div className="mt-1 text-[11px] text-slate-400">Tracked via Outreach &amp; CRM</div>
          </button>

          <button
            type="button"
            onClick={() => onViewLeads('followup_due')}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Follow-Ups Due</div>
            <div
              className={`mt-1 text-2xl font-bold ${
                summary.followUpsDueCount > 0 ? 'text-amber-300' : 'text-white'
              }`}
            >
              {summary.followUpsDueCount}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">Overdue or due today</div>
          </button>

          <button
            type="button"
            onClick={() =>
              summary.latestSearch
                ? onFindClients(summary.latestSearch.campaignId)
                : onFindClients()
            }
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-700"
          >
            <div className="text-xs text-slate-400">Last Search</div>
            <div className="mt-1 truncate text-sm font-semibold text-white">
              {summary.latestSearch ? summary.latestSearch.name : 'None yet'}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {summary.latestSearch
                ? `${summary.latestSearch.createdCount} found (${summary.latestSearch.runState ?? summary.latestSearch.status})`
                : 'Start your first search'}
            </div>
          </button>
        </section>
      )}

      {/* Actionable Follow-Ups Due Today */}
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">Follow-Ups Due Now ({dueList.length})</h3>
            <p className="text-xs text-slate-400">
              Reminders scheduled on any Lead Profile show up here automatically.
            </p>
          </div>
          {summary && summary.pendingMergeReviewsCount > 0 && (
            <button
              type="button"
              onClick={() => onViewLeads()}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs text-amber-200 hover:bg-amber-500/20"
            >
              {summary.pendingMergeReviewsCount} potential duplicate(s) to check in Leads
            </button>
          )}
        </div>

        {dueList.length === 0 ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
            All caught up! No overdue or due-today follow-ups right now.
          </div>
        ) : (
          <div className="space-y-2.5">
            {dueList.map((rem) => (
              <div
                key={rem.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">
                      {rem.businessName ?? rem.businessId}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                      {rem.businessCity ?? 'Local'}
                    </span>
                    {rem.bucket === 'overdue' && (
                      <span className="rounded bg-rose-900/60 px-2 py-0.5 text-[10px] text-rose-200">
                        Overdue
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400">
                    Due {formatDueRelative(rem.dueAt)}
                    {rem.note ? ` · "${rem.note}"` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenLead(rem.businessId)}
                    className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                  >
                    Open Lead
                  </button>
                  <button
                    type="button"
                    onClick={() => completeReminderMutation.mutate(rem.id)}
                    className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
                  >
                    Mark Done
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRescheduleTarget(rem);
                      setRescheduleLocalValue(addDaysLocalDatetime(1));
                    }}
                    className="rounded border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
                  >
                    Reschedule
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-950 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">
              Reschedule Follow-Up — {rescheduleTarget.businessName}
            </h3>
            <div className="flex flex-wrap gap-2 text-xs">
              {[1, 3, 7].map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() =>
                    rescheduleMutation.mutate({
                      reminderId: rescheduleTarget.id,
                      dueAtIso: new Date(addDaysLocalDatetime(days)).toISOString(),
                    })
                  }
                  className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                >
                  +{days} Day{days > 1 ? 's' : ''}
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              value={rescheduleLocalValue}
              onChange={(e) => setRescheduleLocalValue(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!rescheduleLocalValue || rescheduleMutation.isPending}
                onClick={() =>
                  rescheduleMutation.mutate({
                    reminderId: rescheduleTarget.id,
                    dueAtIso: new Date(rescheduleLocalValue).toISOString(),
                  })
                }
                className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                Save New Time
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
