import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { StatusBadge } from '../../components/StatusBadge';

function getSandboxChecks() {
  const win = window as unknown as Record<string, unknown>;
  const hasRequire = typeof win.require !== 'undefined';
  const hasProcess = typeof win.process !== 'undefined';
  const hasBuddyApi = typeof window.buddy?.app?.getStatus === 'function';
  return {
    nodeDisabled: !hasRequire && !hasProcess,
    hasBuddyApi,
  };
}

export function SystemDiagnosticsPage() {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('Phase 0 Persistence Check');
  const [delayMs, setDelayMs] = useState(500);
  const [shouldFailOnce, setShouldFailOnce] = useState(false);

  const sandboxChecks = getSandboxChecks();

  const jobsQuery = useQuery({
    queryKey: ['recent-jobs'],
    queryFn: () => window.buddy.jobs.listRecent({ limit: 25 }),
    refetchInterval: 1000,
  });

  const updatePolicyQuery = useQuery({
    queryKey: ['maintenance-update-policy'],
    queryFn: () => window.buddy.maintenance.getAutoUpdatePolicy(),
  });

  const backupStatusQuery = useQuery({
    queryKey: ['maintenance-backup-status'],
    queryFn: () => window.buddy.maintenance.getBackupStatus(),
  });

  const enqueueMutation = useMutation({
    mutationFn: () =>
      window.buddy.jobs.enqueueDummy({
        label,
        delayMs,
        shouldFailOnce,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    },
  });

  const jobs = jobsQuery.data ?? [];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    enqueueMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Worker & Security Diagnostics</h2>
          <p className="mt-1 text-xs text-slate-400">
            Preserved Phase 0 checks: renderer isolation, typed preload boundary, and durable
            SQLite job queue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <StatusBadge
            label={sandboxChecks.nodeDisabled ? 'Node Isolated' : 'Node Exposed!'}
            tone={sandboxChecks.nodeDisabled ? 'success' : 'danger'}
          />
          <StatusBadge
            label={sandboxChecks.hasBuddyApi ? 'Typed Preload OK' : 'Preload Missing'}
            tone={sandboxChecks.hasBuddyApi ? 'info' : 'danger'}
          />
          <StatusBadge
            label={
              updatePolicyQuery.data && !updatePolicyQuery.data.autoCheckEnabled
                ? 'Auto-Updates: Disabled'
                : 'Auto-Updates Policy'
            }
            tone="neutral"
          />
          <StatusBadge
            label={
              backupStatusQuery.data?.lastBackupAt
                ? `Last Backup: ${new Date(backupStatusQuery.data.lastBackupAt).toLocaleDateString()}`
                : 'No Backup Yet'
            }
            tone={backupStatusQuery.data?.lastBackupAt ? 'success' : 'warning'}
          />
        </div>
      </div>

      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <h3 className="text-sm font-semibold text-slate-200">
          Durable Background Job Queue (SQLite + Utility Worker)
        </h3>
        <form onSubmit={handleSubmit} className="mt-4 flex flex-wrap items-end gap-4">
          <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs text-slate-300">
            Job Label
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              required
            />
          </label>

          <label className="flex w-32 flex-col gap-1 text-xs text-slate-300">
            Delay (ms)
            <input
              type="number"
              min={0}
              max={30000}
              step={100}
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-2 pb-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={shouldFailOnce}
              onChange={(e) => setShouldFailOnce(e.target.checked)}
              className="h-4 w-4 rounded border-slate-700 bg-slate-950"
            />
            Fail once (test retry)
          </label>

          <button
            type="submit"
            disabled={enqueueMutation.isPending}
            className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {enqueueMutation.isPending ? 'Queuing...' : 'Queue Dummy Job'}
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200">Recent Persisted Jobs</h3>
          <span className="text-xs text-slate-400">{jobs.length} shown</span>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Payload</th>
                <th className="py-2 pr-3 font-medium">Attempts</th>
                <th className="py-2 pr-3 font-medium">Last Error / Result</th>
                <th className="py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {jobs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    No jobs queued yet.
                  </td>
                </tr>
              ) : (
                jobs.map((job) => (
                  <tr key={job.id} className="text-slate-200">
                    <td className="py-2.5 pr-3">
                      <StatusBadge label={job.status} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-300">
                      {job.payloadJson}
                    </td>
                    <td className="py-2.5 pr-3">
                      {job.attempts}/{job.maxAttempts}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">
                      {job.lastError ?? job.resultJson ?? '—'}
                    </td>
                    <td className="py-2.5 text-slate-400">
                      {new Date(job.updatedAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
