import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { AppStatus } from '../../shared/schemas';

export type AppRouteId =
  | 'home'
  | 'find-clients'
  | 'leads'
  | 'lead-detail'
  | 'outreach'
  | 'settings';

interface AppShellProps {
  activeRoute: AppRouteId;
  onNavigate: (route: AppRouteId) => void;
  appStatus: AppStatus | null;
  followUpsDueCount?: number;
  pendingDraftsCount?: number;
  activeJobsCount?: number;
  children: ReactNode;
}

interface PrimaryNavItem {
  id: AppRouteId;
  label: string;
  hint: string;
}

const PRIMARY_NAV: PrimaryNavItem[] = [
  { id: 'home', label: 'Home', hint: 'Overview & daily focus' },
  { id: 'find-clients', label: 'Find Clients', hint: 'Search or import businesses' },
  { id: 'leads', label: 'Leads', hint: 'Qualified prospects & research' },
  { id: 'outreach', label: 'Outreach', hint: 'Emails, WhatsApp & replies' },
  { id: 'settings', label: 'Settings', hint: 'Profile, sources & backups' },
];

export function AppShell({
  activeRoute,
  onNavigate,
  appStatus,
  followUpsDueCount = 0,
  pendingDraftsCount = 0,
  activeJobsCount = 0,
  children,
}: AppShellProps) {
  const queryClient = useQueryClient();
  const effectiveActive: AppRouteId = activeRoute === 'lead-detail' ? 'leads' : activeRoute;

  const pauseQuery = useQuery({
    queryKey: ['outreach-global-pause'],
    queryFn: () => window.buddy.outreach.getGlobalPause(),
    refetchInterval: 5000,
  });

  const pauseMutation = useMutation({
    mutationFn: (paused: boolean) => window.buddy.outreach.setGlobalPause({ paused }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['outreach-global-pause'] });
      void queryClient.invalidateQueries({ queryKey: ['autosend-status'] });
    },
  });

  const sendingPaused = pauseQuery.data?.paused ?? false;

  const renderStatusText = () => {
    if (!appStatus) return 'Connecting...';
    if (appStatus.memoryGuardPaused) return 'Paused to save computer memory';
    if (activeJobsCount > 0) return 'Working in background';
    if (appStatus.workerState === 'running') return 'Ready';
    return `Background service: ${appStatus.workerState}`;
  };

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/75">
          <div className="border-b border-slate-800 px-5 py-4">
            <h1 className="text-base font-semibold tracking-tight text-white">My Buddy AI</h1>
            <p className="mt-0.5 text-xs text-slate-400">Client Finder &amp; Outreach Desk</p>
          </div>

          <nav className="flex-1 space-y-1.5 overflow-y-auto px-3 py-4" aria-label="Main navigation">
            {PRIMARY_NAV.map((item) => {
              const isSelected = effectiveActive === item.id;
              const badgeCount =
                item.id === 'home'
                  ? followUpsDueCount
                  : item.id === 'outreach'
                    ? pendingDraftsCount
                    : item.id === 'find-clients'
                      ? activeJobsCount
                      : 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3.5 py-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-sky-600/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium">{item.label}</div>
                    <div className="text-[11px] text-slate-400">{item.hint}</div>
                  </div>
                  {badgeCount > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.id === 'home'
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'bg-sky-500/25 text-sky-200'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-800 px-4 py-3 text-xs">
            <div className="text-[11px] text-slate-400">Guided Workflow</div>
            <div className="mt-1 text-[11px] text-slate-300">
              Find &rarr; Research &rarr; Qualify &rarr; Contact
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-950/90 px-8 py-2.5 backdrop-blur">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              {sendingPaused ? (
                <span className="font-medium text-rose-300">
                  Emergency Pause Active — all scheduled &amp; automatic email sending is stopped.
                </span>
              ) : (
                <span>Safeguards active · Max 20 emails/day · Human approval required</span>
              )}
            </div>
            <button
              type="button"
              disabled={pauseMutation.isPending}
              onClick={() => pauseMutation.mutate(!sendingPaused)}
              className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                sendingPaused
                  ? 'border-emerald-500/50 bg-emerald-600/20 text-emerald-200 hover:bg-emerald-600/30'
                  : 'border-rose-500/40 bg-rose-600/15 text-rose-200 hover:bg-rose-600/25'
              }`}
            >
              {sendingPaused ? 'Resume Sending' : 'Pause All Sending'}
            </button>
          </div>
          <div className="mx-auto max-w-6xl px-8 py-6">{children}</div>
        </main>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 bg-slate-900/90 px-5 py-2 text-xs text-slate-400">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                appStatus?.memoryGuardPaused
                  ? 'bg-amber-400'
                  : appStatus?.workerState === 'running'
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
              }`}
            />
            <span>{renderStatusText()}</span>
          </span>
          {activeJobsCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('find-clients')}
              className="text-sky-300 hover:underline"
            >
              View progress &rarr;
            </button>
          )}
        </div>
        <div className="flex items-center gap-4 text-[11px]">
          <span>Local &amp; private on your PC</span>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="text-slate-400 hover:text-slate-200"
          >
            System settings
          </button>
        </div>
      </footer>
    </div>
  );
}
