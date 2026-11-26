import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { PlaybookRules } from '../../../shared/schemas';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

type EditorMode = 'form' | 'json';

export function PlaybooksPage() {
  const queryClient = useQueryClient();
  const [selectedCategory, setSelectedCategory] = useState<string>('dental');
  const [mode, setMode] = useState<EditorMode>('form');
  const [draftRules, setDraftRules] = useState<PlaybookRules | null>(null);
  const [rawJsonText, setRawJsonText] = useState('');
  const [validationMessages, setValidationMessages] = useState<string[]>([]);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });

  const playbooksQuery = useQuery({
    queryKey: ['playbooks'],
    queryFn: () => window.buddy.catalog.listPlaybooks(),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => window.buddy.services.list(),
  });

  const categories = categoriesQuery.data?.categories ?? [];
  const categoryErrors = categoriesQuery.data?.errors ?? [];
  const playbooks = playbooksQuery.data?.playbooks ?? [];
  const playbookErrors = playbooksQuery.data?.errors ?? [];
  const services = servicesQuery.data ?? [];

  const activePlaybook = playbooks.find((p) => p.categoryCode === selectedCategory) ?? playbooks[0];

  useEffect(() => {
    if (activePlaybook) {
      setSelectedCategory(activePlaybook.categoryCode);
      setDraftRules(structuredClone(activePlaybook.rules));
      setRawJsonText(JSON.stringify(activePlaybook.rules, null, 2));
      setValidationMessages(activePlaybook.validationErrors);
    }
  }, [activePlaybook]);

  const validateMutation = useMutation({
    mutationFn: (input: { categoryCode: string; rawJson: string }) =>
      window.buddy.catalog.validatePlaybook(input),
    onSuccess: (res) => {
      if (res.valid && res.parsed) {
        setValidationMessages([]);
        setDraftRules(res.parsed);
        setBanner({ kind: 'success', text: 'Playbook JSON and service references are valid.' });
      } else {
        setValidationMessages(res.errors);
        setBanner({ kind: 'error', text: 'Playbook validation failed. Review the errors below.' });
      }
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Validation failed',
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activePlaybook) {
        throw new Error('No playbook selected');
      }
      if (mode === 'json') {
        const check = await window.buddy.catalog.validatePlaybook({
          categoryCode: activePlaybook.categoryCode,
          rawJson: rawJsonText,
        });
        if (!check.valid || !check.parsed) {
          setValidationMessages(check.errors);
          throw new Error(check.errors[0] ?? 'Playbook JSON validation failed');
        }
        return window.buddy.catalog.updatePlaybook({
          categoryCode: activePlaybook.categoryCode,
          rules: check.parsed,
        });
      }

      if (!draftRules) {
        throw new Error('Playbook state is empty');
      }
      return window.buddy.catalog.updatePlaybook({
        categoryCode: activePlaybook.categoryCode,
        rules: draftRules,
      });
    },
    onSuccess: (updated) => {
      setValidationMessages(updated.validationErrors);
      setDraftRules(structuredClone(updated.rules));
      setRawJsonText(JSON.stringify(updated.rules, null, 2));
      setBanner({
        kind: 'success',
        text: `Saved "${updated.categoryCode}" playbook (v${updated.version}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['playbooks'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save playbook',
      });
    },
  });

  const resetMutation = useMutation({
    mutationFn: (categoryCode: string) => window.buddy.catalog.resetPlaybook(categoryCode),
    onSuccess: (resetRecord) => {
      setResetConfirmOpen(false);
      setDraftRules(structuredClone(resetRecord.rules));
      setRawJsonText(JSON.stringify(resetRecord.rules, null, 2));
      setValidationMessages(resetRecord.validationErrors);
      setBanner({
        kind: 'success',
        text: `Reset "${resetRecord.categoryCode}" playbook to shipped defaults.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['playbooks'] });
    },
    onError: (err) => {
      setResetConfirmOpen(false);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to reset playbook',
      });
    },
  });

  const switchMode = (nextMode: EditorMode) => {
    if (nextMode === 'json' && draftRules) {
      setRawJsonText(JSON.stringify(draftRules, null, 2));
    }
    setMode(nextMode);
  };

  if (categoriesQuery.isLoading || playbooksQuery.isLoading) {
    return <LoadingState label="Loading categories and playbooks..." />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Category Playbooks</h2>
          <p className="mt-1 text-xs text-slate-400">
            Signal → Opportunity → Service → Angle mappings. Playbooks are configuration data;
            inferred opportunities stay separate from verified facts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => switchMode('form')}
              className={`rounded px-3 py-1.5 font-medium ${
                mode === 'form' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Form Editor
            </button>
            <button
              type="button"
              onClick={() => switchMode('json')}
              className={`rounded px-3 py-1.5 font-medium ${
                mode === 'json' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              JSON View
            </button>
          </div>
        </div>
      </div>

      {categoryErrors.length > 0 && (
        <ErrorBanner title="Category Definition Errors" message={categoryErrors.join(' | ')} />
      )}
      {playbookErrors.length > 0 && (
        <ErrorBanner
          title="Playbook Reference Warnings"
          message={playbookErrors.map((e) => `${e.source}: ${e.message}`).join(' | ')}
        />
      )}
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {playbooks.length === 0 ? (
        <EmptyState
          title="No playbooks available"
          description="Check data/categories.json and data/playbooks/*.json for configuration errors."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          <div className="space-y-2">
            {categories.map((cat) => {
              const pb = playbooks.find((p) => p.categoryCode === cat.code);
              const isSelected = activePlaybook?.categoryCode === cat.code;
              const hasErrors = (pb?.validationErrors.length ?? 0) > 0;
              return (
                <button
                  key={cat.code}
                  type="button"
                  onClick={() => setSelectedCategory(cat.code)}
                  className={`w-full rounded-lg border px-3.5 py-3 text-left transition-colors ${
                    isSelected
                      ? 'border-sky-500/60 bg-sky-500/10 text-white'
                      : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{cat.name}</span>
                    <StatusBadge
                      label={hasErrors ? 'invalid' : 'valid'}
                      tone={hasErrors ? 'danger' : 'success'}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{cat.description}</p>
                </button>
              );
            })}
          </div>

          <div className="space-y-4 lg:col-span-3">
            {validationMessages.length > 0 && (
              <ErrorBanner
                title="Validation Issues"
                message={validationMessages.join(' | ')}
              />
            )}

            {activePlaybook && draftRules && mode === 'form' && (
              <div className="space-y-5 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      {draftRules.categoryCode} (v{draftRules.version})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Updated {new Date(activePlaybook.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setResetConfirmOpen(true)}
                      className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      Reset Default
                    </button>
                    <button
                      type="button"
                      disabled={saveMutation.isPending}
                      onClick={() => saveMutation.mutate()}
                      className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {saveMutation.isPending ? 'Saving...' : 'Save Playbook'}
                    </button>
                  </div>
                </div>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Playbook Description
                  <textarea
                    rows={2}
                    value={draftRules.description}
                    onChange={(e) =>
                      setDraftRules({ ...draftRules, description: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <div>
                  <p className="text-xs font-medium text-slate-300">
                    Associated Services (from Service Catalog)
                  </p>
                  {services.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">
                      No services in catalog yet. Add services in Catalog → Services to link them
                      here.
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {services.map((svc) => {
                        const checked = draftRules.associatedServiceCodes.includes(svc.code);
                        return (
                          <label
                            key={svc.id}
                            className={`inline-flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 text-xs ${
                              checked
                                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                                : 'border-slate-800 bg-slate-950 text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...draftRules.associatedServiceCodes, svc.code]
                                  : draftRules.associatedServiceCodes.filter((c) => c !== svc.code);
                                setDraftRules({ ...draftRules, associatedServiceCodes: next });
                              }}
                              className="h-3.5 w-3.5"
                            />
                            {svc.name} ({svc.code})
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Rules (Signal → Opportunity → Service → Angle)
                  </h4>
                  {draftRules.rules.map((rule, idx) => (
                    <div
                      key={rule.code}
                      className="space-y-3 rounded border border-slate-800 bg-slate-950/60 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-sky-300">{rule.code}</span>
                        <span className="text-slate-400">
                          Signal: <code className="text-slate-200">{rule.signalCode}</code> ·
                          Inferred by default
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-xs text-slate-300">
                          Opportunity Title
                          <input
                            type="text"
                            value={rule.opportunityTitle}
                            onChange={(e) => {
                              const nextRules = [...draftRules.rules];
                              nextRules[idx] = { ...rule, opportunityTitle: e.target.value };
                              setDraftRules({ ...draftRules, rules: nextRules });
                            }}
                            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                          />
                        </label>

                        <label className="flex flex-col gap-1 text-xs text-slate-300">
                          Mapped Service
                          <select
                            value={rule.serviceCode ?? ''}
                            onChange={(e) => {
                              const nextRules = [...draftRules.rules];
                              nextRules[idx] = {
                                ...rule,
                                serviceCode: e.target.value ? e.target.value : null,
                              };
                              setDraftRules({ ...draftRules, rules: nextRules });
                            }}
                            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            <option value="">Unassigned (configure later)</option>
                            {services.map((svc) => (
                              <option key={svc.id} value={svc.code}>
                                {svc.name} ({svc.code})
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-xs text-slate-300">
                          Outreach Angle
                          <select
                            value={rule.angle}
                            onChange={(e) => {
                              const nextRules = [...draftRules.rules];
                              nextRules[idx] = { ...rule, angle: e.target.value };
                              setDraftRules({ ...draftRules, rules: nextRules });
                            }}
                            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            {draftRules.outreachAngles.map((angle) => (
                              <option key={angle.code} value={angle.code}>
                                {angle.title} ({angle.code})
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex flex-col gap-1 text-xs text-slate-300">
                          Confidence Hint
                          <select
                            value={rule.confidenceHint}
                            onChange={(e) => {
                              const nextRules = [...draftRules.rules];
                              nextRules[idx] = {
                                ...rule,
                                confidenceHint: e.target.value as 'low' | 'medium' | 'high',
                              };
                              setDraftRules({ ...draftRules, rules: nextRules });
                            }}
                            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            <option value="low">low</option>
                            <option value="medium">medium</option>
                            <option value="high">high</option>
                          </select>
                        </label>
                      </div>

                      <label className="flex flex-col gap-1 text-xs text-slate-300">
                        Problem Summary
                        <textarea
                          rows={2}
                          value={rule.problemSummary}
                          onChange={(e) => {
                            const nextRules = [...draftRules.rules];
                            nextRules[idx] = { ...rule, problemSummary: e.target.value };
                            setDraftRules({ ...draftRules, rules: nextRules });
                          }}
                          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activePlaybook && mode === 'json' && (
              <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      {activePlaybook.categoryCode}.json
                    </h3>
                    <p className="text-xs text-slate-400">
                      Validate JSON syntax and service references before saving to SQLite.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={validateMutation.isPending}
                      onClick={() =>
                        validateMutation.mutate({
                          categoryCode: activePlaybook.categoryCode,
                          rawJson: rawJsonText,
                        })
                      }
                      className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      Validate JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetConfirmOpen(true)}
                      className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      Reset Default
                    </button>
                    <button
                      type="button"
                      disabled={saveMutation.isPending}
                      onClick={() => saveMutation.mutate()}
                      className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {saveMutation.isPending ? 'Saving...' : 'Save JSON'}
                    </button>
                  </div>
                </div>

                <textarea
                  rows={22}
                  value={rawJsonText}
                  onChange={(e) => setRawJsonText(e.target.value)}
                  spellCheck={false}
                  aria-label="Playbook JSON editor"
                  className="w-full rounded border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reset Playbook to Default"
        message={`Reset "${activePlaybook?.categoryCode ?? ''}" playbook to its shipped JSON defaults? Your custom edits for this playbook will be replaced.`}
        confirmLabel="Reset Playbook"
        isPending={resetMutation.isPending}
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          if (activePlaybook) {
            resetMutation.mutate(activePlaybook.categoryCode);
          }
        }}
      />
    </div>
  );
}
