import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { AppStatus, JobRecord } from '../shared/schemas';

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

function StatusBadge({ status }: { status: JobRecord['status'] }) {
  const styles: Record<JobRecord['status'], string> = {
    queued: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    running: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dead: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };

  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${styles[status]}`}>
      {status}
    </span>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('Phase 0 Persistence Check');
  const [delayMs, setDelayMs] = useState(500);
  const [shouldFailOnce, setShouldFailOnce] = useState(false);
  const [liveStatus, setLiveStatus] = useState<AppStatus | null>(null);

  const sandboxChecks = getSandboxChecks();

  const statusQuery = useQuery({
    queryKey: ['app-status'],
    queryFn: () => window.buddy.app.getStatus(),
    refetchInterval: 3000,
  });

  const jobsQuery = useQuery({
    queryKey: ['recent-jobs'],
    queryFn: () => window.buddy.jobs.listRecent({ limit: 25 }),
    refetchInterval: 1000,
  });

  useEffect(() => {
    const unsubscribe = window.buddy.events.onStatusUpdate((nextStatus) => {
      setLiveStatus(nextStatus);
      queryClient.setQueryData(['app-status'], nextStatus);
      void queryClient.invalidateQueries({ queryKey: ['recent-jobs'] });
    });
    return unsubscribe;
  }, [queryClient]);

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

  const status = liveStatus ?? statusQuery.data;
  const jobs = jobsQuery.data ?? [];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    enqueueMutation.mutate();
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white">My Buddy AI</h1>
            <p className="text-xs text-slate-400">
              Phase 0 Desktop Foundation — Secure Electron + SQLite + Utility Worker
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`rounded border px-2.5 py-1 font-medium ${
                sandboxChecks.nodeDisabled
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {sandboxChecks.nodeDisabled ? 'Node Isolated' : 'Node Exposed!'}
            </span>
            <span
              className={`rounded border px-2.5 py-1 font-medium ${
                sandboxChecks.hasBuddyApi
                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {sandboxChecks.hasBuddyApi ? 'Typed Preload OK' : 'Preload Missing'}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-6">
        <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <h2 className="text-sm font-semibold text-slate-200">
            Durable Background Job Queue (SQLite + Utility Worker)
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Queue a dummy job to verify Zod IPC validation, worker leasing, retry backoff, and persistence across app restarts.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 flex flex-wrap items-end gap-4">
            <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs text-slate-300">
              Job Label
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                placeholder="Enter job label"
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

          {enqueueMutation.isError && (
            <p className="mt-3 text-xs text-rose-400">
              Error: {enqueueMutation.error instanceof Error ? enqueueMutation.error.message : 'Failed to enqueue job'}
            </p>
          )}
        </section>

        <section className="flex-1 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-200">Recent Persisted Jobs</h2>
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
                        <StatusBadge status={job.status} />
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
      </main>

      <footer className="border-t border-slate-800 bg-slate-900/90 px-6 py-2.5 text-xs text-slate-300">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Worker:{' '}
              <strong className={status?.workerState === 'running' ? 'text-emerald-300' : 'text-amber-300'}>
                {status?.workerState ?? 'loading...'}
              </strong>
              {status?.workerPid ? ` (PID ${status.workerPid})` : ''}
            </span>
            <span>
              Memory Guard:{' '}
              <strong className={status?.memoryGuardPaused ? 'text-rose-300' : 'text-emerald-300'}>
                {status?.memoryGuardPaused ? 'PAUSED' : 'OK'}
              </strong>
            </span>
            <span>
              RAM: Main {status?.mainRssMB ?? '—'} MB · Worker {status?.workerRssMB ?? '—'} MB · Free{' '}
              {status?.freeSystemMB ?? '—'}/{status?.totalSystemMB ?? '—'} MB
            </span>
          </div>
          <div className="flex items-center gap-4 text-slate-400">
            <span>Startup: {status ? `${status.startupMs} ms` : '—'}</span>
            <span>Migrations: {status?.appliedMigrations.join(', ') || '—'}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
