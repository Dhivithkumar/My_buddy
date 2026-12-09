import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { ListProspectsInput } from '../../../shared/schemas';
import type { SharedCrmStage, SharedWebsiteClassification } from '../../../shared/types';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { ExportDialog } from './ExportDialog';
import { getVerificationBadgeProps, getWebsiteClassChip } from './website-badge';

const PAGE_SIZE = 50;

export function BusinessesListPage({
  initialCampaignId,
  onSelectBusiness,
  onOpenCsvImport,
}: {
  initialCampaignId?: string | null;
  onSelectBusiness: (id: string) => void;
  onOpenCsvImport: () => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [categoryCode, setCategoryCode] = useState('');
  const [websiteClassFilter, setWebsiteClassFilter] = useState<SharedWebsiteClassification | ''>('');
  const [contactQualityFilter, setContactQualityFilter] = useState<
    'sendable_email' | 'has_email' | 'phone_only' | 'social_only' | 'none' | ''
  >('');
  const [oppOrServiceFilter, setOppOrServiceFilter] = useState('');
  const [minScore, setMinScore] = useState('');
  const [maxScore, setMaxScore] = useState('');
  const [crmStageFilter, setCrmStageFilter] = useState<SharedCrmStage | ''>('');
  const [sortBy, setSortBy] = useState<NonNullable<ListProspectsInput['sortBy']>>('score_desc');
  const [campaignId, setCampaignId] = useState(initialCampaignId ?? '');
  const [includeMerged, setIncludeMerged] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [expandedScoreBizId, setExpandedScoreBizId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [manualForm, setManualForm] = useState({
    displayName: '',
    categoryCode: 'dental',
    address: '',
    city: '',
    state: '',
    country: 'IN',
    website: '',
    phone: '',
    email: '',
    notes: '',
  });

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });
  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });
  const parsedMin = minScore.trim() !== '' && Number.isFinite(Number(minScore)) ? Number(minScore) : undefined;
  const parsedMax = maxScore.trim() !== '' && Number.isFinite(Number(maxScore)) ? Number(maxScore) : undefined;

  const prospectsQuery = useQuery({
    queryKey: [
      'prospects',
      search,
      categoryCode,
      websiteClassFilter,
      contactQualityFilter,
      oppOrServiceFilter,
      minScore,
      maxScore,
      crmStageFilter,
      sortBy,
      campaignId,
      includeMerged,
      pageIndex,
    ],
    queryFn: () =>
      window.buddy.intel.listProspects({
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(categoryCode ? { categoryCode } : {}),
        ...(websiteClassFilter ? { websiteClassification: websiteClassFilter } : {}),
        ...(contactQualityFilter ? { contactQuality: contactQualityFilter } : {}),
        ...(oppOrServiceFilter.trim() ? { opportunityOrService: oppOrServiceFilter.trim() } : {}),
        ...(parsedMin !== undefined ? { minScore: parsedMin } : {}),
        ...(parsedMax !== undefined ? { maxScore: parsedMax } : {}),
        ...(crmStageFilter ? { crmStage: crmStageFilter } : {}),
        ...(campaignId ? { campaignId } : {}),
        sortBy,
        includeMerged,
        limit: PAGE_SIZE,
        offset: pageIndex * PAGE_SIZE,
      }),
  });

  const manualMutation = useMutation({
    mutationFn: () =>
      window.buddy.imports.manualCreate({
        displayName: manualForm.displayName,
        categoryCode: manualForm.categoryCode,
        address: manualForm.address || undefined,
        city: manualForm.city || undefined,
        state: manualForm.state || undefined,
        country: manualForm.country || undefined,
        website: manualForm.website || undefined,
        phone: manualForm.phone || undefined,
        email: manualForm.email || undefined,
        notes: manualForm.notes || undefined,
        campaignId: campaignId || null,
      }),
    onSuccess: (stats) => {
      setManualOpen(false);
      setManualForm({
        displayName: '',
        categoryCode: 'dental',
        address: '',
        city: '',
        state: '',
        country: 'IN',
        website: '',
        phone: '',
        email: '',
        notes: '',
      });
      setBanner({
        kind: 'success',
        text: `Manual entry processed (${stats.created} created, ${stats.duplicatesLinked} linked to existing, ${stats.mergeReviewQueued} queued for review).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add manual business',
      });
    },
  });

  const handleManualSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    manualMutation.mutate();
  };

  const items = prospectsQuery.data?.items ?? [];
  const totalCount = prospectsQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const categories = categoriesQuery.data?.categories ?? [];
  const campaigns = campaignsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Prospects &amp; Intelligence Table</h2>
          <p className="mt-1 text-xs text-slate-400">
            Paginated server-filtered view with evidence-backed website states, contacts, playbook
            opportunities, and deterministic ranking scores (0–100 sort order, not probability).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
          >
            Export CSV / XLSX{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
          </button>
          <button
            type="button"
            onClick={onOpenCsvImport}
            className="rounded border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
          >
            Add Manual Business
          </button>
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/40 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPageIndex(0);
            }}
            placeholder="Search name, city, domain, contact..."
            className="min-w-[200px] flex-1 rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          />
          <select
            value={campaignId}
            onChange={(e) => {
              setCampaignId(e.target.value);
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">All Campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={categoryCode}
            onChange={(e) => {
              setCategoryCode(e.target.value);
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={websiteClassFilter}
            onChange={(e) => {
              setWebsiteClassFilter(e.target.value as SharedWebsiteClassification | '');
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">All Website States</option>
            <option value="NO_WEBSITE_FOUND">No website found</option>
            <option value="WEBSITE_POSSIBLY_OUTDATED">Possibly outdated</option>
            <option value="WEBSITE_INACCESSIBLE">Inaccessible</option>
            <option value="WEBSITE_FOUND_BUT_UNVERIFIED">Found (Unverified)</option>
            <option value="CONFIRMED_OFFICIAL_WEBSITE">Confirmed official</option>
            <option value="INSUFFICIENT_EVIDENCE">Insufficient evidence</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            value={contactQualityFilter}
            onChange={(e) => {
              setContactQualityFilter(
                e.target.value as 'sendable_email' | 'has_email' | 'phone_only' | 'social_only' | 'none' | '',
              );
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">All Contact Tiers</option>
            <option value="sendable_email">Sendable Verified Email</option>
            <option value="has_email">Has Any Email (incl. No-Website)</option>
            <option value="phone_only">Phone / WhatsApp Only</option>
            <option value="social_only">Social Contact Only</option>
            <option value="none">No Usable Contact</option>
          </select>
          <input
            type="text"
            value={oppOrServiceFilter}
            onChange={(e) => {
              setOppOrServiceFilter(e.target.value);
              setPageIndex(0);
            }}
            placeholder="Filter opportunity or service code..."
            className="min-w-[190px] rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={minScore}
            onChange={(e) => {
              setMinScore(e.target.value);
              setPageIndex(0);
            }}
            placeholder="Min score"
            className="w-24 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={maxScore}
            onChange={(e) => {
              setMaxScore(e.target.value);
              setPageIndex(0);
            }}
            placeholder="Max score"
            className="w-24 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <select
            value={crmStageFilter}
            onChange={(e) => {
              setCrmStageFilter(e.target.value as SharedCrmStage | '');
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">All CRM Stages</option>
            <option value="Discovered">Discovered</option>
            <option value="Qualified">Qualified</option>
            <option value="Drafted">Drafted</option>
            <option value="Sent">Sent</option>
            <option value="Replied">Replied</option>
            <option value="Meeting">Meeting</option>
            <option value="Won">Won</option>
            <option value="Lost">Lost</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as NonNullable<ListProspectsInput['sortBy']>);
              setPageIndex(0);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="score_desc">Sort: Highest Score First</option>
            <option value="score_asc">Sort: Lowest Score First</option>
            <option value="opportunity">Sort: Best Opportunity Confidence</option>
            <option value="name_asc">Sort: Business Name (A–Z)</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeMerged}
              onChange={(e) => {
                setIncludeMerged(e.target.checked);
                setPageIndex(0);
              }}
            />
            Include merged
          </label>
        </div>
      </div>

      {prospectsQuery.isLoading ? (
        <LoadingState label="Loading paginated prospects..." />
      ) : prospectsQuery.isError ? (
        <ErrorBanner
          message={
            prospectsQuery.error instanceof Error
              ? prospectsQuery.error.message
              : 'Failed to load prospects'
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No matching prospects"
          description="Adjust your score/website/contact filters, run campaign discovery, or import a CSV file."
        />
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-3 font-medium">
                    <input
                      type="checkbox"
                      aria-label="Select all prospects on page"
                      checked={
                        items.length > 0 &&
                        items.every((item) => selectedIds.includes(item.business.id))
                      }
                      onChange={(e) => {
                        const pageIds = items.map((item) => item.business.id);
                        if (e.target.checked) {
                          setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                        } else {
                          const pageSet = new Set(pageIds);
                          setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
                        }
                      }}
                    />
                  </th>
                  <th className="px-3 py-3 font-medium">Business</th>
                  <th className="px-3 py-3 font-medium">Category</th>
                  <th className="px-3 py-3 font-medium">Area</th>
                  <th className="px-3 py-3 font-medium">Website</th>
                  <th className="px-3 py-3 font-medium">Best Contact</th>
                  <th className="px-3 py-3 font-medium">Top Opportunity</th>
                  <th className="px-3 py-3 font-medium">Score (0–100)</th>
                  <th className="px-3 py-3 font-medium">Stage</th>
                  <th className="px-3 py-3 text-right font-medium">Details</th>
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
                  const isExpanded = expandedScoreBizId === b.id;

                  return (
                    <tr key={b.id} className="align-top hover:bg-slate-900/80">
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${b.displayName}`}
                          checked={selectedIds.includes(b.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds((prev) =>
                                prev.includes(b.id) ? prev : [...prev, b.id],
                              );
                            } else {
                              setSelectedIds((prev) => prev.filter((id) => id !== b.id));
                            }
                          }}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5 font-medium text-slate-100">
                          <span>{b.displayName}</span>
                          {b.mergedIntoId && <StatusBadge label="merged" tone="warning" />}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {new Date(b.updatedAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-300">{b.categoryCode}</td>
                      <td className="px-3 py-3 text-xs text-slate-300">
                        {[b.city, b.countryCode].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="px-3 py-3">
                        {siteChip ? (
                          <StatusBadge label={siteChip.label} tone={siteChip.tone} />
                        ) : (
                          <StatusBadge label="Unchecked" tone="neutral" />
                        )}
                        {item.websiteUrl && (
                          <div className="mt-1 max-w-[180px] truncate font-mono text-[11px] text-sky-300" title={item.websiteUrl}>
                            {item.websiteUrl}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {item.bestContactValue ? (
                          <div className="space-y-1">
                            <div className="font-mono text-slate-200">{item.bestContactValue}</div>
                            {contactBadge && (
                              <StatusBadge label={contactBadge.label} tone={contactBadge.tone} />
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">None usable</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {item.topOpportunityTitle ? (
                          <div className="max-w-[220px] space-y-1">
                            <div className="truncate text-slate-200" title={item.topOpportunityTitle}>
                              {item.topOpportunityTitle}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              <StatusBadge
                                label={item.topOpportunityConfidence ?? 'low'}
                                tone={
                                  item.topOpportunityConfidence === 'high'
                                    ? 'success'
                                    : item.topOpportunityConfidence === 'med'
                                      ? 'info'
                                      : 'warning'
                                }
                              />
                              {item.topOpportunityInferred && (
                                <StatusBadge label="Possible need" tone="warning" />
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500">None matched</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {item.scoreDisplayed !== null ? (
                          <div className="space-y-1">
                            <button
                              type="button"
                              title={item.scoreSummaryReason ?? undefined}
                              onClick={() =>
                                setExpandedScoreBizId(isExpanded ? null : b.id)
                              }
                              className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-mono font-semibold text-sky-200 hover:bg-sky-500/25"
                            >
                              {item.scoreDisplayed}/100
                              <span className="text-[10px] text-slate-300">
                                ({item.scoreWeightsVersion})
                              </span>
                            </button>
                            {isExpanded && item.scoreSummaryReason && (
                              <div className="max-w-[230px] rounded border border-slate-700 bg-slate-950 p-2 text-[11px] text-slate-300">
                                {item.scoreSummaryReason}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="rounded border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-[11px] text-slate-400">
                            Not scored
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        <StatusBadge label={item.stage ?? b.status} tone="neutral" />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectBusiness(b.id)}
                          className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <span>
              Showing {pageIndex * PAGE_SIZE + 1}–
              {Math.min((pageIndex + 1) * PAGE_SIZE, totalCount)} of {totalCount} prospect(s)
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
        </div>
      )}

      {manualOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-white">Add Manual Business</h3>
            <form onSubmit={handleManualSubmit} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Business Name *
                  <input
                    type="text"
                    required
                    value={manualForm.displayName}
                    onChange={(e) =>
                      setManualForm({ ...manualForm, displayName: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Category *
                  <select
                    value={manualForm.categoryCode}
                    onChange={(e) =>
                      setManualForm({ ...manualForm, categoryCode: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white"
                  >
                    {categories.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="City"
                  value={manualForm.city}
                  onChange={(e) => setManualForm({ ...manualForm, city: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="State"
                  value={manualForm.state}
                  onChange={(e) => setManualForm({ ...manualForm, state: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Country (IN/US)"
                  value={manualForm.country}
                  onChange={(e) => setManualForm({ ...manualForm, country: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <input
                type="text"
                placeholder="Address"
                value={manualForm.address}
                onChange={(e) => setManualForm({ ...manualForm, address: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Phone (optional)"
                  value={manualForm.phone}
                  onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="email"
                  placeholder="Email (optional)"
                  value={manualForm.email}
                  onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Website URL"
                  value={manualForm.website}
                  onChange={(e) => setManualForm({ ...manualForm, website: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Notes (optional)"
                value={manualForm.notes}
                onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={manualMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  {manualMutation.isPending ? 'Saving...' : 'Save Business'}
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
        activeFilters={{
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(categoryCode ? { categoryCode } : {}),
          ...(websiteClassFilter ? { websiteClassification: websiteClassFilter } : {}),
          ...(contactQualityFilter ? { contactQuality: contactQualityFilter } : {}),
          ...(oppOrServiceFilter.trim() ? { opportunityOrService: oppOrServiceFilter.trim() } : {}),
          ...(parsedMin !== undefined ? { minScore: parsedMin } : {}),
          ...(parsedMax !== undefined ? { maxScore: parsedMax } : {}),
          ...(crmStageFilter ? { crmStage: crmStageFilter } : {}),
          ...(campaignId ? { campaignId } : {}),
          includeMerged,
        }}
        onClose={() => setExportOpen(false)}
        onResult={(resBanner) => setBanner(resBanner)}
      />
    </div>
  );
}
