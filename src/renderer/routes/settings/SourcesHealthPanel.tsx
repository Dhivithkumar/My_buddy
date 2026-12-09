import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

function getStatusPill(status: string, enabled: boolean): { label: string; cls: string } {
  if (!enabled || status === 'disabled') {
    return {
      label: 'Disabled',
      cls: 'border-slate-700 bg-slate-800/80 text-slate-300',
    };
  }
  switch (status) {
    case 'healthy':
      return {
        label: 'Ready',
        cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
      };
    case 'needs_setup':
      return {
        label: 'Needs Local File / Setup',
        cls: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
      };
    case 'degraded':
    case 'unavailable':
      return {
        label: 'Issue Detected',
        cls: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
      };
    default:
      return {
        label: 'Idle',
        cls: 'border-slate-700 bg-slate-900 text-slate-300',
      };
  }
}

export function SourcesHealthPanel() {
  const queryClient = useQueryClient();
  const [newNiche, setNewNiche] = useState('');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const healthQuery = useQuery({
    queryKey: ['sources-health'],
    queryFn: () => window.buddy.sources.listHealth(),
  });

  const categoriesQuery = useQuery({
    queryKey: ['extended-categories'],
    queryFn: () => window.buddy.catalog.listExtendedCategories(),
  });

  const toggleMutation = useMutation({
    mutationFn: (vars: {
      sourceCode:
        | 'osm_overpass'
        | 'overture'
        | 'foursquare_os'
        | 'wikidata'
        | 'csv_import'
        | 'url_list';
      enabled: boolean;
    }) => window.buddy.sources.setEnabled(vars),
    onSuccess: (updated) => {
      setBanner({
        kind: 'success',
        text: `${updated.displayName} ${updated.enabled ? 'enabled' : 'disabled'}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['sources-health'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update source setting',
      });
    },
  });

  const addNicheMutation = useMutation({
    mutationFn: (phrase: string) => window.buddy.catalog.findOrCreateNiche({ phrase }),
    onSuccess: (created) => {
      setNewNiche('');
      setBanner({
        kind: 'success',
        text: `Industry "${created.name}" ready for searches and opportunity matching.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['extended-categories'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog-categories'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to create custom industry',
      });
    },
  });

  const sources = healthQuery.data ?? [];
  const customCategories = (categoriesQuery.data ?? []).filter((c) => c.source === 'custom');

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <div>
          <h3 className="text-base font-semibold text-white">Discovery Sources & Availability</h3>
          <p className="mt-1 text-xs text-slate-400">
            Free, attribution-tracked discovery sources used by Find Clients. Overture Maps and
            Foursquare OS read from local `.parquet` extracts only (never unverified auto-downloads).
          </p>
        </div>

        {banner?.kind === 'success' && (
          <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
        )}
        {banner?.kind === 'error' && (
          <ErrorBanner title="Sources" message={banner.text} onDismiss={() => setBanner(null)} />
        )}

        {healthQuery.isLoading ? (
          <LoadingState label="Checking discovery sources..." />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {sources.map((src) => {
              const pill = getStatusPill(src.status, src.enabled);
              const canToggle =
                src.sourceCode === 'osm_overpass' ||
                src.sourceCode === 'overture' ||
                src.sourceCode === 'foursquare_os' ||
                src.sourceCode === 'wikidata';
              return (
                <div
                  key={src.sourceCode}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-white">{src.displayName}</div>
                      <div className="text-[11px] text-slate-400">{src.licenceLabel}</div>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] ${pill.cls}`}>
                      {pill.label}
                    </span>
                  </div>

                  {src.lastError && src.enabled && (
                    <div className="text-[11px] text-amber-300">{src.lastError}</div>
                  )}

                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                    <span>
                      {src.lastSuccessAt
                        ? `Last verified: ${new Date(src.lastSuccessAt).toLocaleString()}`
                        : 'Not run yet'}
                    </span>
                    {canToggle && (
                      <button
                        type="button"
                        disabled={toggleMutation.isPending}
                        onClick={() =>
                          toggleMutation.mutate({
                            sourceCode: src.sourceCode as
                              | 'osm_overpass'
                              | 'overture'
                              | 'foursquare_os'
                              | 'wikidata',
                            enabled: !src.enabled,
                          })
                        }
                        className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
                      >
                        {src.enabled ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">Custom Business Industries</h3>
            <p className="mt-1 text-xs text-slate-400">
              Add any niche (e.g., Furniture Stores, Jewellery Shops, Yoga Studios) for discovery,
              scoring, and outreach.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newNiche.trim()) {
              addNicheMutation.mutate(newNiche.trim());
            }
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            value={newNiche}
            onChange={(e) => setNewNiche(e.target.value)}
            placeholder="Type an industry name (e.g. Furniture Stores)"
            className="min-w-64 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <button
            type="submit"
            disabled={addNicheMutation.isPending || newNiche.trim().length < 2}
            className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            {addNicheMutation.isPending ? 'Adding...' : 'Add Custom Industry'}
          </button>
        </form>

        {customCategories.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-2">
            {customCategories.map((cat) => (
              <span
                key={cat.code}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
              >
                <strong className="text-white">{cat.name}</strong>{' '}
                <span className="text-slate-500">({cat.osmTags.slice(0, 2).join(', ')})</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No custom industries saved yet. Searching any new industry in Find Clients adds it here automatically.
          </p>
        )}
      </section>
    </div>
  );
}
