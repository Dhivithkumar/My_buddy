import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { classifyEmailQuality } from '../../../core/contacts/verify-rules';
import type { LeadsQuickFilter, ListProspectsInput } from '../../../shared/schemas';
import type { ProspectListItem } from '../../../shared/types';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { ExportDialog } from '../businesses/ExportDialog';
import { MergeReviewPage } from '../businesses/MergeReviewPage';
import { getVerificationBadgeProps, getWebsiteClassChip } from '../businesses/website-badge';

interface LeadsPageProps {
  initialQuickFilter?: LeadsQuickFilter | null;
  initialCampaignId?: string | null;
  onSelectLead: (businessId: string) => void;
  onOpenCsvImport: () => void;
}

const PAGE_SIZE = 30;

const QUICK_FILTER_CHIPS: Array<{ id: LeadsQuickFilter | 'all'; label: string }> = [
  { id: 'no_website_with_email', label: 'No Website + Email' },
  { id: 'all', label: 'All Leads' },
  { id: 'best_opportunities', label: 'Best Opportunities' },
  { id: 'no_website', label: 'No Website' },
  { id: 'outdated_website', label: 'Outdated Website' },
  { id: 'website_problems', label: 'Website Problems' },
  { id: 'verified_email', label: 'Verified Email' },
  { id: 'phone_or_whatsapp', label: 'Phone / WhatsApp' },
  { id: 'high_score', label: 'High Score (65+)' },
  { id: 'not_contacted', label: 'Not Contacted' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'replied', label: 'Replied' },
  { id: 'followup_due', label: 'Follow-Up Due' },
];

function formatScoreBadge(score: number | null): { label: string; tone: 'success' | 'info' | 'warning' | 'neutral' } {
  if (score === null) return { label: 'Not scored yet', tone: 'neutral' };
  if (score >= 70) return { label: `${score}/100 · Great Fit`, tone: 'success' };
  if (score >= 45) return { label: `${score}/100 · Good Fit`, tone: 'info' };
  return { label: `${score}/100 · Low Fit`, tone: 'warning' };
}

function getEmailQualityBadge(
  bestContactValue: string | null,
  bestContactType: ProspectListItem['bestContactType'],
): { label: string; tone: 'success' | 'info' | 'danger' } | null {
  if (!bestContactValue || bestContactType !== 'email') {
    return null;
  }
  const quality = classifyEmailQuality(bestContactValue);
  if (quality === 'disposable') {
    return { label: 'Disposable Email', tone: 'danger' };
  }
  if (quality === 'role') {
    return { label: 'Role Inbox', tone: 'info' };
  }
  return { label: 'Direct Email', tone: 'success' };
}

function getContactSourceHint(item: ProspectListItem): string | null {
  if (!item.bestContactValue || !item.bestContactType) {
    return null;
  }
  if (item.bestContactType === 'email') {
    if (item.bestContactVerification === 'published_on_official_site') {
      return 'Source: Official Site';
    }
    if (item.bestContactVerification === 'human_confirmed') {
      return 'Source: Human Confirmed';
    }
    return 'Source: Listing / Snippet';
  }
  if (item.bestContactType === 'whatsapp') {
    return 'Channel: WhatsApp';
  }
  if (item.bestContactType === 'phone') {
    return 'Channel: Phone';
  }
  return null;
}

export function LeadsPage({
  initialQuickFilter = null,
  initialCampaignId = null,
  onSelectLead,
  onOpenCsvImport,
}: LeadsPageProps) {
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [quickFilter, setQuickFilter] = useState<LeadsQuickFilter | 'all'>(
    initialQuickFilter ?? 'no_website_with_email',
  );
  const [search, setSearch] = useState('');
  const [campaignId, setCampaignId] = useState(initialCampaignId ?? '');
  const [sortBy, setSortBy] = useState<NonNullable<ListProspectsInput['sortBy']>>('score_desc');
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPreset, setExportPreset] = useState<'no_website_email' | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [manualForm, setManualForm] = useState({
    displayName: '',
    categoryCode: 'restaurant',
    city: '',
    state: '',
    country: '',
    address: '',
    phone: '',
    email: '',
    website: '',
    notes: '',
  });

  useEffect(() => {
    if (initialQuickFilter) {
      setQuickFilter(initialQuickFilter);
      setPageIndex(0);
    }
  }, [initialQuickFilter]);

  useEffect(() => {
    if (initialCampaignId) {
      setCampaignId(initialCampaignId);
      setPageIndex(0);
    }
  }, [initialCampaignId]);

  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });

  const mergeQuery = useQuery({
    queryKey: ['merge-candidates', 'pending'],
    queryFn: () => window.buddy.entities.listMergeCandidates('pending'),
  });

  const activeFilters: Partial<ListProspectsInput> = {
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(campaignId ? { campaignId } : {}),
    ...(quickFilter !== 'all' ? { quickFilter } : {}),
    sortBy,
  };

  const prospectsQuery = useQuery({
    queryKey: ['prospects', { ...activeFilters, pageIndex }],
    queryFn: () =>
      window.buddy.intel.listProspects({
        ...activeFilters,
        limit: PAGE_SIZE,
        offset: pageIndex * PAGE_SIZE,
      }),
  });

  const quickQualifyMutation = useMutation({
    mutationFn: (businessId: string) =>
      window.buddy.crm.transitionStage({ businessId, toStage: 'Qualified' }),
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Lead marked as Qualified!' });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update lead status',
      });
    },
  });

  const manualMutation = useMutation({
    mutationFn: () =>
      window.buddy.imports.manualCreate({
        displayName: manualForm.displayName,
        categoryCode: manualForm.categoryCode,
        city: manualForm.city || undefined,
        state: manualForm.state || undefined,
        country: manualForm.country || undefined,
        address: manualForm.address || undefined,
        phone: manualForm.phone || undefined,
        email: manualForm.email || undefined,
        website: manualForm.website || undefined,
        notes: manualForm.notes || undefined,
      }),
    onSuccess: (stats) => {
      setManualOpen(false);
      setManualForm({
        displayName: '',
        categoryCode: 'restaurant',
        city: '',
        state: '',
        country: '',
        address: '',
        phone: '',
        email: '',
        website: '',
        notes: '',
      });
      setBanner({
        kind: 'success',
        text:
          stats.created > 0
            ? 'Business added to your Leads.'
            : 'Matched existing business cleanly (duplicate avoided).',
      });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save business',
      });
    },
  });

  const categories = categoriesQuery.data?.categories ?? [];
  const campaigns = campaignsQuery.data ?? [];
  const pendingMergeCount = mergeQuery.data?.length ?? 0;
  const items: ProspectListItem[] = prospectsQuery.data?.items ?? [];
  const totalCount = prospectsQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const handleManualSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    manualMutation.mutate();
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Leads</h2>
          <p className="mt-1 text-sm text-slate-400">
            Browse researched businesses, inspect why they need help, verify contacts, and export your list.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`rounded-md px-3 py-1 font-medium ${
                viewMode === 'cards' ? 'bg-sky-600 text-white' : 'text-slate-300'
              }`}
            >
              Lead Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-md px-3 py-1 font-medium ${
                viewMode === 'table' ? 'bg-sky-600 text-white' : 'text-slate-300'
              }`}
            >
              Table
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setExportPreset('no_website_email');
              setExportOpen(true);
            }}
            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 font-medium text-amber-200 hover:bg-amber-500/25"
          >
            Export No-Website + Email
          </button>
          <button
            type="button"
            onClick={() => {
              setExportPreset(null);
              setExportOpen(true);
            }}
            disabled={totalCount === 0}
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
          >
            Export Excel / CSV
          </button>
          <button
            type="button"
            onClick={onOpenCsvImport}
            className="rounded-lg border border-slate-700 px-3 py-2 text-slate-200 hover:bg-slate-800"
          >
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="rounded-lg bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-500"
          >
            + Add Lead
          </button>
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Action Error" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {pendingMergeCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-200">
          <span>
            <strong>{pendingMergeCount}</strong> possible duplicate listing(s) waiting for your quick review so your list stays clean.
          </span>
          <button
            type="button"
            onClick={() => setShowDuplicates((v) => !v)}
            className="rounded border border-amber-400/50 px-3 py-1 font-medium hover:bg-amber-500/20"
          >
            {showDuplicates ? 'Hide Duplicate Check' : 'Check Duplicates'}
          </button>
        </div>
      )}

      {showDuplicates && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <MergeReviewPage />
        </div>
      )}

      {/* Search, Campaign, Sort + 11 Plain-English Quick Filter Chips */}
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPageIndex(0);
            }}
            placeholder="Search business name, city, domain, or contact..."
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />

          <select
            value={campaignId}
            onChange={(e) => {
              setCampaignId(e.target.value);
              setPageIndex(0);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          >
            <option value="">All Searches &amp; Imports</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as NonNullable<ListProspectsInput['sortBy']>);
              setPageIndex(0);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          >
            <option value="score_desc">Best Leads First (Highest Score)</option>
            <option value="opportunity">Strongest Opportunity First</option>
            <option value="name_asc">Business Name (A–Z)</option>
            <option value="score_asc">Lowest Score First</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_FILTER_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setQuickFilter(chip.id);
                setPageIndex(0);
              }}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                quickFilter === chip.id
                  ? 'border-sky-500 bg-sky-600/25 text-sky-100'
                  : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {/* Results */}
      {prospectsQuery.isLoading ? (
        <LoadingState label="Loading your leads..." />
      ) : prospectsQuery.isError ? (
        <ErrorBanner
          message={
            prospectsQuery.error instanceof Error
              ? prospectsQuery.error.message
              : 'Could not load leads'
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No leads match this filter yet"
          description="Try switching to All Leads, or start a new search in Find Clients."
        />
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {items.map((item) => {
            const b = item.business;
            const siteChip = item.websiteClassification
              ? getWebsiteClassChip(item.websiteClassification)
              : null;
            const contactBadge = item.bestContactVerification
              ? getVerificationBadgeProps(item.bestContactVerification)
              : null;
            const emailQualityBadge = getEmailQualityBadge(
              item.bestContactValue,
              item.bestContactType,
            );
            const contactSourceHint = getContactSourceHint(item);
            const scoreBadge = formatScoreBadge(item.scoreDisplayed);
            const checked = selectedIds.includes(b.id);

            return (
              <div
                key={b.id}
                className="flex flex-col justify-between space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs hover:border-slate-700"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedIds((prev) =>
                            e.target.checked
                              ? prev.includes(b.id)
                                ? prev
                                : [...prev, b.id]
                              : prev.filter((id) => id !== b.id),
                          );
                        }}
                        className="mt-1"
                      />
                      <div>
                        <h3 className="text-sm font-semibold text-white">{b.displayName}</h3>
                        <p className="text-[11px] text-slate-400">
                          {b.categoryCode} · {[b.city, b.state, b.countryCode].filter(Boolean).join(', ') || 'Location unknown'}
                        </p>
                      </div>
                    </label>
                    <StatusBadge label={scoreBadge.label} tone={scoreBadge.tone} />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {siteChip ? (
                      <StatusBadge label={siteChip.label} tone={siteChip.tone} />
                    ) : (
                      <StatusBadge label="Website not checked yet" tone="neutral" />
                    )}
                    <StatusBadge label={`Stage: ${item.stage ?? b.status}`} tone="neutral" />
                  </div>
                  {item.websiteUrl && (
                    <div className="truncate font-mono text-[11px] text-sky-300" title={item.websiteUrl}>
                      {item.websiteUrl}
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                    <div className="text-[11px] text-slate-400">Why they may need help</div>
                    <div className="mt-0.5 text-slate-100">
                      {item.topOpportunityTitle ?? 'Run website research and scoring to spot opportunities.'}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
                    <div className="min-w-0">
                      <span className="text-slate-400">Best Contact: </span>
                      <span className="font-mono text-slate-100">
                        {item.bestContactValue ?? 'None found yet'}
                      </span>
                      {contactSourceHint && (
                        <span className="ml-2 text-[10px] text-slate-400">({contactSourceHint})</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {emailQualityBadge && (
                        <StatusBadge label={emailQualityBadge.label} tone={emailQualityBadge.tone} />
                      )}
                      {contactBadge && (
                        <StatusBadge label={contactBadge.label} tone={contactBadge.tone} />
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
                  <span className="text-[11px] text-slate-500">
                    Updated {new Date(b.updatedAt).toLocaleDateString()}
                  </span>
                  <div className="flex items-center gap-2">
                    {(item.stage ?? b.status) === 'Discovered' && (
                      <button
                        type="button"
                        disabled={quickQualifyMutation.isPending}
                        onClick={() => quickQualifyMutation.mutate(b.id)}
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                      >
                        Mark Qualified
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectLead(b.id)}
                      className="rounded-md bg-sky-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                    >
                      Open Lead Profile
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="px-3 py-3">Select</th>
                <th className="px-3 py-3">Business</th>
                <th className="px-3 py-3">Website</th>
                <th className="px-3 py-3">Best Contact</th>
                <th className="px-3 py-3">Opportunity</th>
                <th className="px-3 py-3">Score</th>
                <th className="px-3 py-3">Stage</th>
                <th className="px-3 py-3 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((item) => {
                const b = item.business;
                const siteChip = item.websiteClassification
                  ? getWebsiteClassChip(item.websiteClassification)
                  : null;
                const contactBadge = item.bestContactVerification
                  ? getVerificationBadgeProps(item.bestContactVerification)
                  : null;
                const emailQualityBadge = getEmailQualityBadge(
                  item.bestContactValue,
                  item.bestContactType,
                );
                const contactSourceHint = getContactSourceHint(item);
                return (
                  <tr key={b.id} className="hover:bg-slate-900/80">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(b.id)}
                        onChange={(e) => {
                          setSelectedIds((prev) =>
                            e.target.checked
                              ? prev.includes(b.id)
                                ? prev
                                : [...prev, b.id]
                              : prev.filter((id) => id !== b.id),
                          );
                        }}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-white">{b.displayName}</div>
                      <div className="text-[11px] text-slate-400">
                        {b.categoryCode} · {[b.city, b.countryCode].filter(Boolean).join(', ')}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {siteChip ? (
                        <StatusBadge label={siteChip.label} tone={siteChip.tone} />
                      ) : (
                        <span className="text-slate-500">Unchecked</span>
                      )}
                      {item.websiteUrl && (
                        <div className="mt-1 max-w-[180px] truncate font-mono text-[11px] text-sky-300" title={item.websiteUrl}>
                          {item.websiteUrl}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-mono text-slate-200">
                        {item.bestContactValue ?? <span className="text-slate-500">None</span>}
                      </div>
                      {(emailQualityBadge || contactBadge || contactSourceHint) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {emailQualityBadge && (
                            <StatusBadge
                              label={emailQualityBadge.label}
                              tone={emailQualityBadge.tone}
                            />
                          )}
                          {contactBadge && (
                            <StatusBadge label={contactBadge.label} tone={contactBadge.tone} />
                          )}
                          {contactSourceHint && (
                            <span className="text-[10px] text-slate-400">{contactSourceHint}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs truncate px-3 py-2.5 text-slate-300">
                      {item.topOpportunityTitle ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-sky-300">
                      {item.scoreDisplayed !== null ? `${item.scoreDisplayed}/100` : '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge label={item.stage ?? b.status} tone="neutral" />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectLead(b.id)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>
            Showing {pageIndex * PAGE_SIZE + 1}–{Math.min((pageIndex + 1) * PAGE_SIZE, totalCount)}{' '}
            of {totalCount} lead(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageIndex === 0}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              className="rounded border border-slate-700 px-3 py-1 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {pageIndex + 1} of {totalPages}
            </span>
            <button
              type="button"
              disabled={pageIndex + 1 >= totalPages}
              onClick={() => setPageIndex((p) => p + 1)}
              className="rounded border border-slate-700 px-3 py-1 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Add Manual Lead Modal */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-slate-950 p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-white">Add Business Lead Manually</h3>
            <form onSubmit={handleManualSubmit} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Business Name *"
                  value={manualForm.displayName}
                  onChange={(e) => setManualForm({ ...manualForm, displayName: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
                <select
                  value={manualForm.categoryCode}
                  onChange={(e) => setManualForm({ ...manualForm, categoryCode: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                >
                  {categories.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="City"
                  value={manualForm.city}
                  onChange={(e) => setManualForm({ ...manualForm, city: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
                <input
                  type="text"
                  placeholder="State"
                  value={manualForm.state}
                  onChange={(e) => setManualForm({ ...manualForm, state: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
                <input
                  type="text"
                  placeholder="Country (e.g. US, GB, IN)"
                  value={manualForm.country}
                  onChange={(e) => setManualForm({ ...manualForm, country: e.target.value.toUpperCase() })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Phone (optional)"
                  value={manualForm.phone}
                  onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
                <input
                  type="email"
                  placeholder="Email (optional)"
                  value={manualForm.email}
                  onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
                <input
                  type="text"
                  placeholder="Website URL (https://...)"
                  value={manualForm.website}
                  onChange={(e) => setManualForm({ ...manualForm, website: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Notes (optional)"
                value={manualForm.notes}
                onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="rounded border border-slate-700 px-3.5 py-1.5 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={manualMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500"
                >
                  {manualMutation.isPending ? 'Saving...' : 'Save Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ExportDialog
        open={exportOpen}
        totalFilteredCount={totalCount}
        selectedBusinessIds={selectedIds}
        activeFilters={activeFilters}
        initialPreset={exportPreset}
        onClose={() => {
          setExportOpen(false);
          setExportPreset(null);
        }}
        onResult={(res) => setBanner(res)}
      />
    </div>
  );
}
