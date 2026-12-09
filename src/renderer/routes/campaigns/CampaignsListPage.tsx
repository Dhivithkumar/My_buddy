import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { CampaignRecord } from '../../../shared/schemas';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

export function CampaignsListPage({
  onNewCampaign,
  onEditCampaign,
  onOpenTemplates,
  onOpenMonitor,
}: {
  onNewCampaign: () => void;
  onEditCampaign: (campaign: CampaignRecord) => void;
  onOpenTemplates: () => void;
  onOpenMonitor: (campaignId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CampaignRecord | null>(null);
  const [templateSource, setTemplateSource] = useState<CampaignRecord | null>(null);
  const [templateName, setTemplateName] = useState('');

  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => window.buddy.campaigns.duplicate({ id }),
    onSuccess: (dup) => {
      setBanner({
        kind: 'success',
        text: `Duplicated campaign as draft "${dup.name}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to duplicate campaign',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => window.buddy.campaigns.delete(id),
    onSuccess: () => {
      const deletedName = deleteTarget?.name ?? 'Campaign';
      setDeleteTarget(null);
      setBanner({
        kind: 'success',
        text: `Deleted campaign "${deletedName}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete campaign',
      });
    },
  });

  const saveTemplateMutation = useMutation({
    mutationFn: (input: { name: string; campaign: CampaignRecord }) =>
      window.buddy.templates.create({
        name: input.name,
        config: input.campaign.config,
      }),
    onSuccess: (created) => {
      setTemplateSource(null);
      setTemplateName('');
      setBanner({
        kind: 'success',
        text: `Saved template "${created.name}".`,
      });
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save template',
      });
    },
  });

  const handleSaveTemplateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!templateSource || !templateName.trim()) {
      return;
    }
    saveTemplateMutation.mutate({
      name: templateName.trim(),
      campaign: templateSource,
    });
  };

  const campaigns = campaignsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Saved Searches &amp; Campaigns</h2>
          <p className="mt-1 text-xs text-slate-400">
            Open an existing search to monitor discovery, check websites, or start from a template.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenTemplates}
            className="rounded-md border border-slate-700 px-3.5 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            From Template
          </button>
          <button
            type="button"
            onClick={onNewCampaign}
            className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
          >
            New Campaign
          </button>
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {campaignsQuery.isLoading ? (
        <LoadingState label="Loading campaigns..." />
      ) : campaignsQuery.isError ? (
        <ErrorBanner
          title="Could not load campaigns"
          message={
            campaignsQuery.error instanceof Error
              ? campaignsQuery.error.message
              : 'Unknown error'
          }
        />
      ) : campaigns.length === 0 ? (
        <EmptyState
          title="No campaigns created yet"
          description="Use the 4-step Campaign Builder to configure locations, categories, services, and filtering rules."
          action={
            <button
              type="button"
              onClick={onNewCampaign}
              className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
            >
              Create Your First Campaign
            </button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3 font-medium">Campaign</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Locations</th>
                <th className="px-4 py-3 font-medium">Categories</th>
                <th className="px-4 py-3 font-medium">Target</th>
                <th className="px-4 py-3 font-medium">Updated</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {campaigns.map((campaign) => (
                <tr key={campaign.id} className="hover:bg-slate-900/80">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-100">{campaign.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      Filter: {campaign.config.websiteFilter} · Min score: {campaign.config.minScore}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge label={campaign.status} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {campaign.config.locations
                      .map((l) => [l.city, l.state, l.country].filter(Boolean).join(', '))
                      .join(' · ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {campaign.config.categoryCodes.join(', ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {campaign.config.targetCount}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {new Date(campaign.updatedAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenMonitor(campaign.id)}
                        className="rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
                      >
                        Discover / Monitor
                      </button>
                      {campaign.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => onEditCampaign(campaign)}
                          className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={duplicateMutation.isPending}
                        onClick={() => duplicateMutation.mutate(campaign.id)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTemplateSource(campaign);
                          setTemplateName(`${campaign.name} Template`);
                        }}
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Save Template
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(campaign)}
                        className="rounded border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/15"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Campaign"
        message={`Delete campaign "${deleteTarget?.name ?? ''}"? Only this campaign configuration is removed; no future prospect records are affected.`}
        confirmLabel="Delete Campaign"
        isPending={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget.id);
          }
        }}
      />

      {templateSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-tmpl-title"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 id="save-tmpl-title" className="text-base font-semibold text-white">
              Save Campaign as Template
            </h3>
            <form onSubmit={handleSaveTemplateSubmit} className="mt-4 space-y-4">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Template Name *
                <input
                  type="text"
                  required
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </label>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTemplateSource(null)}
                  className="rounded border border-slate-700 px-3.5 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveTemplateMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {saveTemplateMutation.isPending ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
