import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { CampaignTemplateRecord } from '../../../shared/schemas';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';

export function TemplatesPage({
  onCampaignCreated,
}: {
  onCampaignCreated: () => void;
}) {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CampaignTemplateRecord | null>(null);
  const [renameTarget, setRenameTarget] = useState<CampaignTemplateRecord | null>(null);
  const [renameText, setRenameText] = useState('');
  const [applyTarget, setApplyTarget] = useState<CampaignTemplateRecord | null>(null);
  const [newCampaignName, setNewCampaignName] = useState('');

  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: () => window.buddy.templates.list(),
  });

  const renameMutation = useMutation({
    mutationFn: (input: { id: string; name: string }) => window.buddy.templates.update(input),
    onSuccess: (updated) => {
      setRenameTarget(null);
      setBanner({ kind: 'success', text: `Renamed template to "${updated.name}".` });
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to rename template',
      });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => window.buddy.templates.duplicate({ id }),
    onSuccess: (dup) => {
      setBanner({ kind: 'success', text: `Duplicated template as "${dup.name}".` });
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to duplicate template',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => window.buddy.templates.delete(id),
    onSuccess: () => {
      const removed = deleteTarget?.name ?? 'Template';
      setDeleteTarget(null);
      setBanner({ kind: 'success', text: `Deleted template "${removed}".` });
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete template',
      });
    },
  });

  const createCampaignMutation = useMutation({
    mutationFn: (input: { templateId: string; campaignName: string }) =>
      window.buddy.templates.createCampaignFromTemplate(input),
    onSuccess: () => {
      setApplyTarget(null);
      setNewCampaignName('');
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      onCampaignCreated();
    },
    onError: (err) => {
      setApplyTarget(null);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to create campaign from template',
      });
    },
  });

  const handleRenameSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!renameTarget || !renameText.trim()) return;
    renameMutation.mutate({ id: renameTarget.id, name: renameText.trim() });
  };

  const handleApplySubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!applyTarget || !newCampaignName.trim()) return;
    createCampaignMutation.mutate({
      templateId: applyTarget.id,
      campaignName: newCampaignName.trim(),
    });
  };

  const templates = templatesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Campaign Templates</h2>
        <p className="mt-1 text-xs text-slate-400">
          Reusable campaign configurations without execution history. Applying a template validates
          active services and playbooks before creating a draft campaign.
        </p>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {templatesQuery.isLoading ? (
        <LoadingState label="Loading templates..." />
      ) : templatesQuery.isError ? (
        <ErrorBanner
          title="Could not load templates"
          message={
            templatesQuery.error instanceof Error
              ? templatesQuery.error.message
              : 'Unknown error'
          }
        />
      ) : templates.length === 0 ? (
        <EmptyState
          title="No templates saved yet"
          description='Save any campaign from the Campaigns list or Campaign Builder using "Save as Template" to reuse it here.'
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3 font-medium">Template</th>
                <th className="px-4 py-3 font-medium">Locations</th>
                <th className="px-4 py-3 font-medium">Categories</th>
                <th className="px-4 py-3 font-medium">Services</th>
                <th className="px-4 py-3 font-medium">Updated</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {templates.map((tmpl) => (
                <tr key={tmpl.id} className="hover:bg-slate-900/80">
                  <td className="px-4 py-3 font-medium text-slate-100">{tmpl.name}</td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {tmpl.config.locations
                      .map((l) => [l.city, l.country].filter(Boolean).join(', '))
                      .join(' · ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {tmpl.config.categoryCodes.join(', ')}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">
                    {tmpl.config.serviceCodes.join(', ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {new Date(tmpl.updatedAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setApplyTarget(tmpl);
                          setNewCampaignName(tmpl.name.replace(/\s+Template$/i, ''));
                        }}
                        className="rounded bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500"
                      >
                        Create Campaign
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(tmpl);
                          setRenameText(tmpl.name);
                        }}
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        disabled={duplicateMutation.isPending}
                        onClick={() => duplicateMutation.mutate(tmpl.id)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(tmpl)}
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
        title="Delete Template"
        message={`Delete template "${deleteTarget?.name ?? ''}"? Existing campaigns created from it will not be affected.`}
        confirmLabel="Delete Template"
        isPending={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />

      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-white">Rename Template</h3>
            <form onSubmit={handleRenameSubmit} className="mt-4 space-y-4">
              <input
                type="text"
                required
                value={renameText}
                onChange={(e) => setRenameText(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setRenameTarget(null)}
                  className="rounded border border-slate-700 px-3.5 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renameMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500"
                >
                  Save Name
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {applyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-white">
              Create Draft Campaign from Template
            </h3>
            <form onSubmit={handleApplySubmit} className="mt-4 space-y-4">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                New Campaign Name *
                <input
                  type="text"
                  required
                  value={newCampaignName}
                  onChange={(e) => setNewCampaignName(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </label>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setApplyTarget(null)}
                  className="rounded border border-slate-700 px-3.5 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createCampaignMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500"
                >
                  {createCampaignMutation.isPending ? 'Creating...' : 'Create Draft Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
