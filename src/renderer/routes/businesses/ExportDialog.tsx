import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ListProspectsInput } from '../../../shared/schemas';
import type { ExportProgressEvent } from '../../../shared/types';

interface ExportDialogProps {
  open: boolean;
  totalFilteredCount: number;
  selectedBusinessIds: string[];
  activeFilters: Partial<ListProspectsInput>;
  initialPreset?: 'no_website_email' | null;
  onClose: () => void;
  onResult: (banner: { kind: 'success' | 'error'; text: string }) => void;
}

export function ExportDialog({
  open,
  totalFilteredCount,
  selectedBusinessIds,
  activeFilters,
  initialPreset = null,
  onClose,
  onResult,
}: ExportDialogProps) {
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');
  const [preset, setPreset] = useState<'current' | 'no_website_email'>(
    initialPreset === 'no_website_email' ? 'no_website_email' : 'current',
  );
  const [emailFilter, setEmailFilter] = useState<'has_email' | 'sendable_email'>('has_email');
  const [mode, setMode] = useState<'filtered' | 'selected'>(
    initialPreset === 'no_website_email'
      ? 'filtered'
      : selectedBusinessIds.length > 0
        ? 'selected'
        : 'filtered',
  );
  const [progress, setProgress] = useState<ExportProgressEvent | null>(null);

  useEffect(() => {
    if (!open) return;
    const isPreset = initialPreset === 'no_website_email';
    setPreset(isPreset ? 'no_website_email' : 'current');
    setMode(isPreset ? 'filtered' : selectedBusinessIds.length > 0 ? 'selected' : 'filtered');
    setProgress(null);
  }, [open, initialPreset, selectedBusinessIds.length]);

  useEffect(() => {
    if (!open) return;
    return window.buddy.events.onExportProgress((evt) => {
      setProgress(evt);
    });
  }, [open]);

  const effectiveFilters: Partial<ListProspectsInput> =
    preset === 'no_website_email'
      ? {
          ...activeFilters,
          quickFilter: 'no_website_with_email',
          websiteClassification: 'NO_WEBSITE_FOUND',
          contactQuality: emailFilter,
        }
      : activeFilters;

  const exportMutation = useMutation({
    mutationFn: () =>
      window.buddy.exports.exportProspects({
        format,
        mode,
        ...(mode === 'filtered' ? { filters: effectiveFilters } : { selectedBusinessIds }),
      }),
    onSuccess: (res) => {
      if (res.cancelled) {
        onClose();
        return;
      }
      onResult({
        kind: 'success',
        text: `Exported ${res.rowCount} prospect(s) cleanly to "${res.fileName}".`,
      });
      onClose();
    },
    onError: (err) => {
      onResult({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Export failed',
      });
      onClose();
    },
  });

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-950 p-6 shadow-2xl">
        <h3 className="text-base font-semibold text-white">Export Prospects &amp; Attribution</h3>
        <p className="text-xs text-slate-400">
          Exports run streamed/batched in Main process with source provenance, contact verification, scores, CRM stage, and activity history.
        </p>

        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="font-medium text-slate-300">Quick Preset</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPreset('current')}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  preset === 'current'
                    ? 'border-sky-500 bg-sky-600/25 text-sky-100'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                Current View Filters
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreset('no_website_email');
                  setMode('filtered');
                }}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  preset === 'no_website_email'
                    ? 'border-amber-500 bg-amber-500/20 text-amber-100'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                No Website + Email Leads
              </button>
            </div>
            {preset === 'no_website_email' && (
              <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5 text-[11px] text-amber-200">
                <div>
                  Filters to <span className="font-mono">NO_WEBSITE_FOUND</span> businesses with an active email contact.
                </div>
                <div className="flex gap-3 pt-0.5">
                  <label className="flex items-center gap-1.5 text-slate-200">
                    <input
                      type="radio"
                      name="email-quality-preset"
                      checked={emailFilter === 'has_email'}
                      onChange={() => setEmailFilter('has_email')}
                    />
                    All emails (has_email)
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-200">
                    <input
                      type="radio"
                      name="email-quality-preset"
                      checked={emailFilter === 'sendable_email'}
                      onChange={() => setEmailFilter('sendable_email')}
                    />
                    Sendable only (sendable_email)
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="font-medium text-slate-300">Scope</div>
            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="radio"
                name="export-scope"
                checked={mode === 'filtered'}
                onChange={() => setMode('filtered')}
              />
              {preset === 'no_website_email'
                ? 'All No-Website + Email leads matching preset'
                : `All matching current filters (${totalFilteredCount} prospect(s))`}
            </label>
            <label
              className={`flex items-center gap-2 ${selectedBusinessIds.length === 0 ? 'text-slate-500' : 'text-slate-200'}`}
            >
              <input
                type="radio"
                name="export-scope"
                disabled={selectedBusinessIds.length === 0}
                checked={mode === 'selected'}
                onChange={() => setMode('selected')}
              />
              Selected rows on this page ({selectedBusinessIds.length} selected)
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="font-medium text-slate-300">Format</div>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 text-slate-200">
                <input
                  type="radio"
                  name="export-format"
                  checked={format === 'xlsx'}
                  onChange={() => setFormat('xlsx')}
                />
                Excel Workbook (.xlsx — 4 tabs)
              </label>
              <label className="flex items-center gap-2 text-slate-200">
                <input
                  type="radio"
                  name="export-format"
                  checked={format === 'csv'}
                  onChange={() => setFormat('csv')}
                />
                CSV (UTF-8 BOM)
              </label>
            </div>
          </div>

          {progress && (
            <div className="rounded border border-slate-800 bg-slate-900 p-2.5 text-[11px] text-sky-300">
              {progress.message ?? `${progress.stage}: ${progress.processed}/${progress.total}`}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={exportMutation.isPending}
            onClick={onClose}
            className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              exportMutation.isPending ||
              (preset === 'current' && mode === 'filtered' && totalFilteredCount === 0) ||
              (mode === 'selected' && selectedBusinessIds.length === 0)
            }
            onClick={() => exportMutation.mutate()}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            {exportMutation.isPending ? 'Exporting...' : 'Choose Save Location...'}
          </button>
        </div>
      </div>
    </div>
  );
}
