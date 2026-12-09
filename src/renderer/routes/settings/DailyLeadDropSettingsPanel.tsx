import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

export function DailyLeadDropSettingsPanel() {
  const queryClient = useQueryClient();

  const summaryQuery = useQuery({
    queryKey: ['daily-summary'],
    queryFn: () => window.buddy.daily.getSummary(),
  });
  const marketsQuery = useQuery({
    queryKey: ['markets-list'],
    queryFn: () => window.buddy.markets.list(),
  });
  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });
  const policyQuery = useQuery({
    queryKey: ['compliance-policy'],
    queryFn: () => window.buddy.compliance.getPolicy(),
  });

  const [countryInput, setCountryInput] = useState('IN');
  const [cityInput, setCityInput] = useState('');
  const [stateInput, setStateInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('');

  const [allowInput, setAllowInput] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [excludedInput, setExcludedInput] = useState('');
  const [ackLegalDisclaimer, setAckLegalDisclaimer] = useState(false);

  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const firstActive = categoriesQuery.data?.categories.find((c) => c.active);
    if (firstActive && !categoryInput) {
      setCategoryInput(firstActive.code);
    }
  }, [categoriesQuery.data, categoryInput]);

  useEffect(() => {
    if (policyQuery.data) {
      setAllowInput(policyQuery.data.allowDefault.join(', '));
      setManualInput(policyQuery.data.manualApproval.join(', '));
      setExcludedInput(policyQuery.data.excluded.join(', '));
    }
  }, [policyQuery.data]);

  const invalidateDailyAndMarkets = () => {
    void queryClient.invalidateQueries({ queryKey: ['daily-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['markets-list'] });
    void queryClient.invalidateQueries({ queryKey: ['compliance-policy'] });
  };

  const toggleDailyMutation = useMutation({
    mutationFn: (enabled: boolean) => window.buddy.daily.updateConfig({ enabled }),
    onSuccess: (summary) => {
      setBanner({
        kind: 'success',
        text: `Daily Lead Drop ${summary.config.enabled ? 'enabled' : 'disabled'}.`,
      });
      invalidateDailyAndMarkets();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update Daily Lead Drop setting',
      });
    },
  });

  const repairSchedulerMutation = useMutation({
    mutationFn: () => window.buddy.daily.repairScheduler(),
    onSuccess: (summary) => {
      setBanner({
        kind: summary.schedulerStatus.error ? 'error' : 'success',
        text:
          summary.schedulerStatus.error ??
          'Windows Task Scheduler entry synchronized with executable path.',
      });
      invalidateDailyAndMarkets();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update Task Scheduler',
      });
    },
  });

  const triggerDailyMutation = useMutation({
    mutationFn: () => window.buddy.daily.triggerNow(true),
    onSuccess: (res) => {
      setBanner({
        kind: res.started ? 'success' : 'error',
        text: res.started
          ? 'Started Daily Lead Drop cycle in background worker.'
          : (res.reason ?? 'Daily cycle could not start.'),
      });
      invalidateDailyAndMarkets();
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to trigger Daily Lead Drop',
      });
    },
  });

  const createMarketMutation = useMutation({
    mutationFn: (e: FormEvent) => {
      e.preventDefault();
      return window.buddy.markets.create({
        countryCode: countryInput.trim().toUpperCase(),
        city: cityInput.trim(),
        ...(stateInput.trim() ? { state: stateInput.trim() } : {}),
        categoryCode: categoryInput,
        enabled: true,
      });
    },
    onSuccess: (cell) => {
      setCityInput('');
      setStateInput('');
      setBanner({
        kind: 'success',
        text: `Added market cell: ${cell.countryCode} / ${cell.city} / ${cell.categoryCode}`,
      });
      invalidateDailyAndMarkets();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add market cell',
      });
    },
  });

  const toggleMarketMutation = useMutation({
    mutationFn: (args: { cellId: string; enabled: boolean }) =>
      window.buddy.markets.toggle(args),
    onSuccess: () => invalidateDailyAndMarkets(),
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update market cell',
      });
    },
  });

  const deleteMarketMutation = useMutation({
    mutationFn: (cellId: string) => window.buddy.markets.delete(cellId),
    onSuccess: () => invalidateDailyAndMarkets(),
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete market cell',
      });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => window.buddy.markets.reorder({ orderedIds }),
    onSuccess: () => invalidateDailyAndMarkets(),
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to reorder market cells',
      });
    },
  });

  const savePolicyMutation = useMutation({
    mutationFn: (e: FormEvent) => {
      e.preventDefault();
      if (!ackLegalDisclaimer) {
        throw new Error('Acknowledge the legal verification notice before saving country policy.');
      }
      const parseCodes = (raw: string) =>
        raw
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => /^[A-Z]{2}$/.test(s));
      return window.buddy.compliance.updatePolicy({
        allowDefault: parseCodes(allowInput),
        manualApproval: parseCodes(manualInput),
        excluded: parseCodes(excludedInput),
        acknowledgeLegalDisclaimer: true,
      });
    },
    onSuccess: () => {
      setAckLegalDisclaimer(false);
      setBanner({
        kind: 'success',
        text: 'Country compliance tiers saved and audited. Affected queued sends were invalidated for review.',
      });
      invalidateDailyAndMarkets();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save country compliance policy',
      });
    },
  });

  if (summaryQuery.isLoading || marketsQuery.isLoading) {
    return <LoadingState label="Loading Daily Lead Drop settings..." />;
  }

  const summary = summaryQuery.data;
  const cells = marketsQuery.data?.cells ?? [];
  const rotation = marketsQuery.data?.rotationState;
  const categories = categoriesQuery.data?.categories.filter((c) => c.active) ?? [];

  const moveCell = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= cells.length) return;
    const nextOrder = cells.map((c) => c.id);
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(target, 0, moved!);
    reorderMutation.mutate(nextOrder);
  };

  return (
    <div className="space-y-6">
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {/* Daily Lead Drop & Windows Task Scheduler */}
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="text-sm font-semibold text-white">
                Daily Lead Drop &amp; Windows Task Scheduler
              </h3>
              <StatusBadge
                label={summary?.config.enabled ? 'Enabled' : 'Disabled'}
                tone={summary?.config.enabled ? 'success' : 'neutral'}
              />
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Optional login-triggered discovery cycle targeting ~30 fresh qualified prospects and 10–20 drafts awaiting approval, then idling cleanly.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={toggleDailyMutation.isPending}
              onClick={() => toggleDailyMutation.mutate(!summary?.config.enabled)}
              className={`rounded px-3.5 py-1.5 text-xs font-medium text-white ${
                summary?.config.enabled
                  ? 'bg-rose-700 hover:bg-rose-600'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {summary?.config.enabled ? 'Disable Daily Lead Drop' : 'Enable Daily Lead Drop'}
            </button>
            <button
              type="button"
              disabled={triggerDailyMutation.isPending}
              onClick={() => triggerDailyMutation.mutate()}
              className="rounded border border-sky-500/50 bg-sky-500/10 px-3.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
            >
              {triggerDailyMutation.isPending ? 'Starting...' : 'Run Daily Cycle Now'}
            </button>
            <button
              type="button"
              disabled={repairSchedulerMutation.isPending}
              onClick={() => repairSchedulerMutation.mutate()}
              className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Verify / Repair Scheduler
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[11px] text-slate-400">OS Task Status</div>
            <div className="mt-1 font-medium text-white">
              {summary?.schedulerStatus.registered
                ? summary.schedulerStatus.enabledInOs
                  ? 'Registered & Active'
                  : 'Registered (Disabled)'
                : 'Not Registered'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {summary?.schedulerStatus.packaged ? 'Packaged build' : 'Dev mode (manual runs only)'}
            </div>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[11px] text-slate-400">Next Trigger</div>
            <div className="mt-1 font-medium text-slate-200">
              {summary?.config.enabled
                ? (summary.schedulerStatus.nextRunInfo ?? 'At next Windows login')
                : 'Off (manual only)'}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-400">
              Arg: --daily-lead-drop
            </div>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[11px] text-slate-400">Last Daily Cycle</div>
            <div className="mt-1 font-medium text-white">
              {summary?.latestRun
                ? `${summary.latestRun.runDateLocal} (${summary.latestRun.status})`
                : 'No runs recorded yet'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {summary?.latestRun
                ? `${summary.latestRun.freshQualifiedCount} fresh qualified • ${summary.latestRun.draftsPreparedCount} drafted`
                : 'Click Run Daily Cycle Now to test'}
            </div>
          </div>

          <div className="rounded border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[11px] text-slate-400">Rotation Cursor</div>
            <div className="mt-1 font-medium text-slate-200">
              Position #{rotation?.cursorSortOrder ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Full rotations completed: {rotation?.totalCycles ?? 0}
            </div>
          </div>
        </div>

        {(summary?.schedulerStatus.error || summary?.latestRun?.errorMessage) && (
          <div className="rounded border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200">
            {summary?.schedulerStatus.error && <div>Scheduler notice: {summary.schedulerStatus.error}</div>}
            {summary?.latestRun?.errorMessage && <div>Last run error: {summary.latestRun.errorMessage}</div>}
          </div>
        )}
      </section>

      {/* Market Rotation Cells */}
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div>
          <h3 className="text-sm font-semibold text-white">Market Rotation Configuration</h3>
          <p className="mt-1 text-xs text-slate-400">
            Configurable (Country, City, Category) cells stepped fairly in order. Excluded countries and invalid/disabled cells are skipped cleanly.
          </p>
        </div>

        <form onSubmit={(e) => createMarketMutation.mutate(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
          <input
            type="text"
            required
            maxLength={2}
            placeholder="Country (IN)"
            value={countryInput}
            onChange={(e) => setCountryInput(e.target.value.toUpperCase())}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            required
            placeholder="City (Bengaluru)"
            value={cityInput}
            onChange={(e) => setCityInput(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            placeholder="State (optional)"
            value={stateInput}
            onChange={(e) => setStateInput(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <select
            value={categoryInput}
            onChange={(e) => setCategoryInput(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            {categories.map((cat) => (
              <option key={cat.code} value={cat.code}>
                {cat.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={createMarketMutation.isPending || !cityInput.trim() || !categoryInput}
            className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            Add Market Cell
          </button>
        </form>

        {cells.length === 0 ? (
          <p className="text-xs text-slate-500">
            No market cells configured yet. Add at least one Country + City + Category cell above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">#</th>
                  <th className="py-2 pr-3">Market</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Last Outcome</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {cells.map((cell, idx) => (
                  <tr key={cell.id}>
                    <td className="py-2 pr-3 font-mono text-slate-400">{cell.sortOrder}</td>
                    <td className="py-2 pr-3 text-white">
                      {cell.city}
                      {cell.state ? `, ${cell.state}` : ''} ({cell.countryCode})
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-300">{cell.categoryCode}</td>
                    <td className="py-2 pr-3 text-slate-300">
                      <span>{cell.lastStatus}</span>
                      {cell.lastSkipReason && (
                        <span className="ml-1.5 text-[11px] text-amber-300">
                          ({cell.lastSkipReason})
                        </span>
                      )}
                    </td>
                    <td className="space-x-1.5 py-2 text-right">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveCell(idx, -1)}
                        className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 disabled:opacity-40"
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        disabled={idx === cells.length - 1}
                        onClick={() => moveCell(idx, 1)}
                        className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 disabled:opacity-40"
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          toggleMarketMutation.mutate({ cellId: cell.id, enabled: !cell.enabled })
                        }
                        className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                      >
                        {cell.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMarketMutation.mutate(cell.id)}
                        className="rounded border border-rose-700/60 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-950/40"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Country Compliance Policy (Blueprint 3-tier defaults) */}
      <form
        onSubmit={(e) => savePolicyMutation.mutate(e)}
        className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6"
      >
        <div>
          <h3 className="text-sm font-semibold text-white">Country Compliance Tiers (Audited)</h3>
          <p className="mt-1 text-xs text-slate-400">
            Operational defaults only — not legal advice. UK businesses remain blocked from auto-scheduling until human corporate verification; AU requires published official email + role relevance; unknown countries always block.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Allow by Default (IN, US, GB, AU)
            <input
              type="text"
              value={allowInput}
              onChange={(e) => setAllowInput(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Manual Approval per Lead (AE, SG, NZ, ZA)
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Excluded by Default (CA, DE, EU)
            <input
              type="text"
              value={excludedInput}
              onChange={(e) => setExcludedInput(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-amber-200">
            <input
              type="checkbox"
              checked={ackLegalDisclaimer}
              onChange={(e) => setAckLegalDisclaimer(e.target.checked)}
            />
            I confirm I have verified regional legal compliance rules before modifying country tiers.
          </label>
          <button
            type="submit"
            disabled={savePolicyMutation.isPending || !ackLegalDisclaimer}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            Save Audited Country Policy
          </button>
        </div>
      </form>
    </div>
  );
}
