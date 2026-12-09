import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ListProspectsInput } from '../../../shared/schemas';
import type { ExportProgressEvent } from '../../../shared/types';

interface ExportDialogProps {
  open: boolean;
  totalFilteredCount: number;
  selectedBusinessIds: string[];
  activeFilters: Partial<ListProspectsInput>;
  onClose: () => void;
  onResult: (banner: { kind: 'success' | 'error'; text: string }) => void;
}

export function ExportDialog({
  open,
  totalFilteredCount,
  selectedBusinessIds,
  activeFilters,
  onClose,
  onResult,
}: ExportDialogProps) {
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');
  const [mode, setMode] = useState<'filtered' | 'selected'>(
    selectedBusinessIds.length > 0 ? 'selected' : 'filtered',
  );
  const [progress, setProgress] = useState<ExportProgressEvent | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(selectedBusinessIds.length > 0 ? 'selected' : 'filtered');
    setProgress(null);
  }, [open, selectedBusinessIds.length]);

  useEffect(() => {
    if (!open) return;
    return window.buddy.events.onExportProgress((evt) => {
      setProgress(evt);
    });
  }, [open]);

  const exportMutation = useMutation({
    mutationFn: () =>
      window.buddy.exports.exportProspects({
        format,
        mode,
        ...(mode === 'filtered' ? { filters: activeFilters } : { selectedBusinessIds }),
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
            <div className="font-medium text-slate-300">Scope</div>
            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="radio"
                name="export-scope"
                checked={mode === 'filtered'}
                onChange={() => setMode('filtered')}
              />
              All matching current filters ({totalFilteredCount} prospect(s))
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
              (mode === 'filtered' && totalFilteredCount === 0) ||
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
