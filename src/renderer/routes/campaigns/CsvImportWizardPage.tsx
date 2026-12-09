import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CsvMappableField } from '../../../core/discovery/csv';
import type { CsvSelectionResponse, CsvValidationSummary } from '../../../shared/ipc-contract';
import type { BatchIngestStats } from '../../../shared/types';
import { ErrorBanner, SuccessBanner } from '../../components/FeedbackBanner';

const MAPPABLE_FIELDS: Array<{ key: CsvMappableField; label: string; required?: boolean }> = [
  { key: 'businessName', label: 'Business Name', required: true },
  { key: 'category', label: 'Category' },
  { key: 'address', label: 'Address' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'country', label: 'Country' },
  { key: 'latitude', label: 'Latitude' },
  { key: 'longitude', label: 'Longitude' },
  { key: 'website', label: 'Website' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'sourceUrl', label: 'Source URL' },
  { key: 'externalSourceId', label: 'External Source ID' },
  { key: 'notes', label: 'Notes' },
];

export function CsvImportWizardPage({
  defaultCampaignId,
  onDone,
}: {
  defaultCampaignId?: string | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [selection, setSelection] = useState<CsvSelectionResponse | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<CsvMappableField, string>>>({});
  const [defaultCategoryCode, setDefaultCategoryCode] = useState('textile-manufacturing');
  const [defaultCountryCode, setDefaultCountryCode] = useState('IN');
  const [attribution, setAttribution] = useState('');
  const [campaignId, setCampaignId] = useState(defaultCampaignId ?? '');
  const [validation, setValidation] = useState<CsvValidationSummary | null>(null);
  const [importResult, setImportResult] = useState<BatchIngestStats | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });
  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const selectMutation = useMutation({
    mutationFn: () => window.buddy.imports.selectCsvFile(),
    onSuccess: (res) => {
      setErrorMsg(null);
      setValidation(null);
      setImportResult(null);
      if (res.cancelled || !res.headers) return;
      setSelection(res);

      // Best-effort initial column auto-suggestion based on header names
      const autoMap: Partial<Record<CsvMappableField, string>> = {};
      for (const h of res.headers) {
        const lower = h.toLowerCase();
        if (!autoMap.businessName && (lower === 'name' || lower.includes('business'))) autoMap.businessName = h;
        else if (!autoMap.category && lower.includes('categ')) autoMap.category = h;
        else if (!autoMap.address && lower.includes('addr')) autoMap.address = h;
        else if (!autoMap.city && lower === 'city') autoMap.city = h;
        else if (!autoMap.state && lower === 'state') autoMap.state = h;
        else if (!autoMap.country && lower === 'country') autoMap.country = h;
        else if (!autoMap.latitude && (lower === 'lat' || lower === 'latitude')) autoMap.latitude = h;
        else if (!autoMap.longitude && (lower === 'lon' || lower === 'lng' || lower === 'longitude')) autoMap.longitude = h;
        else if (!autoMap.website && lower.includes('web')) autoMap.website = h;
        else if (!autoMap.phone && (lower.includes('phone') || lower === 'tel')) autoMap.phone = h;
        else if (!autoMap.email && lower.includes('email')) autoMap.email = h;
        else if (!autoMap.externalSourceId && lower.includes('id')) autoMap.externalSourceId = h;
        else if (!autoMap.notes && lower.includes('note')) autoMap.notes = h;
      }
      setMapping(autoMap);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Failed to open CSV'),
  });

  const validateMutation = useMutation({
    mutationFn: () => {
      if (!selection?.sessionId) throw new Error('Select a CSV file first');
      return window.buddy.imports.validateCsvMapping({
        sessionId: selection.sessionId,
        mapping,
        defaultCategoryCode,
        defaultCountryCode: defaultCountryCode.trim() || null,
        attribution: attribution.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setValidation(res);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Validation failed'),
  });

  const confirmMutation = useMutation({
    mutationFn: () => {
      if (!selection?.sessionId) throw new Error('Select a CSV file first');
      return window.buddy.imports.confirmCsvImport({
        sessionId: selection.sessionId,
        campaignId: campaignId || null,
        mapping,
        defaultCategoryCode,
        defaultCountryCode: defaultCountryCode.trim() || null,
        attribution: attribution.trim() || undefined,
      });
    },
    onSuccess: (stats) => {
      setErrorMsg(null);
      setImportResult(stats);
      setSelection(null);
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : 'Import failed'),
  });

  const categories = categoriesQuery.data?.categories ?? [];
  const campaigns = campaignsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold text-white">CSV Business Import</h2>
          <p className="mt-1 text-xs text-slate-400">
            Import referrals or manual lists through the same raw-record, normalization, and
            deduplication pipeline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => selectMutation.mutate()}
          disabled={selectMutation.isPending}
          className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
        >
          {selectMutation.isPending ? 'Opening...' : 'Select CSV File'}
        </button>
      </div>

      {errorMsg && <ErrorBanner message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      {importResult && (
        <SuccessBanner
          message={`CSV import complete: ${importResult.created} created, ${importResult.duplicatesLinked} duplicates linked, ${importResult.mergeReviewQueued} queued for merge review, ${importResult.skipped} skipped.`}
          onDismiss={onDone}
        />
      )}

      {selection && selection.headers && (
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
            <h3 className="text-sm font-semibold text-white">
              File: {selection.fileName} ({selection.totalEstimatedRows} rows)
            </h3>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Default Category *
                <select
                  value={defaultCategoryCode}
                  onChange={(e) => setDefaultCategoryCode(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  {categories.map((cat) => (
                    <option key={cat.code} value={cat.code}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Default Country (ISO-2)
                <input
                  type="text"
                  maxLength={2}
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value.toUpperCase())}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Attach to Campaign (optional)
                <select
                  value={campaignId}
                  onChange={(e) => setCampaignId(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value="">Standalone (no campaign)</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Source Attribution (optional)
                <input
                  type="text"
                  value={attribution}
                  onChange={(e) => setAttribution(e.target.value)}
                  placeholder="e.g. Referral list Nov 2026"
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                />
              </label>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {MAPPABLE_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>
                    {field.label} {field.required ? '*' : ''}
                  </span>
                  <select
                    value={mapping[field.key] ?? ''}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        [field.key]: e.target.value || undefined,
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
                  >
                    <option value="">-- Not mapped --</option>
                    {selection.headers!.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={validateMutation.isPending}
                onClick={() => validateMutation.mutate()}
                className="rounded bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
              >
                {validateMutation.isPending ? 'Validating...' : 'Validate Mapping'}
              </button>
            </div>
          </section>

          {selection.previewRows && selection.previewRows.length > 0 && (
            <section className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/40 p-4">
              <h4 className="mb-2 text-xs font-semibold uppercase text-slate-400">
                First {selection.previewRows.length} Preview Rows
              </h4>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    {selection.headers.map((h) => (
                      <th key={h} className="px-2 py-1.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {selection.previewRows.map((row, idx) => (
                    <tr key={idx}>
                      {selection.headers!.map((h) => (
                        <td key={h} className="px-2 py-1.5 text-slate-300">
                          {row[h] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {validation && (
            <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/60 p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="text-sm text-slate-200">
                  Ready to import <strong>{validation.validCount}</strong> valid row(s) out of{' '}
                  <strong>{validation.totalRows}</strong>. Invalid rows (
                  <strong>{validation.rowErrors.length}</strong>) will be skipped.
                </div>
                <button
                  type="button"
                  disabled={validation.validCount === 0 || confirmMutation.isPending}
                  onClick={() => confirmMutation.mutate()}
                  className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {confirmMutation.isPending ? 'Importing...' : 'Confirm & Import Valid Rows'}
                </button>
              </div>

              {validation.rowErrors.length > 0 && (
                <div className="max-h-44 overflow-y-auto rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  {validation.rowErrors.map((err, i) => (
                    <div key={i}>
                      Row {err.rowNumber}: {err.message}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
