import type { ReactNode } from 'react';
import type { AppStatus } from '../../shared/schemas';

export type AppRoute =
  | 'catalog-services'
  | 'catalog-playbooks'
  | 'campaigns-list'
  | 'campaigns-builder'
  | 'campaigns-templates'
  | 'settings-profile'
  | 'system-diagnostics';

interface NavGroup {
  groupLabel: string;
  items: Array<{ id: AppRoute; label: string }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupLabel: 'Catalog',
    items: [
      { id: 'catalog-services', label: 'Services' },
      { id: 'catalog-playbooks', label: 'Playbooks' },
    ],
  },
  {
    groupLabel: 'Campaigns',
    items: [
      { id: 'campaigns-list', label: 'All Campaigns' },
      { id: 'campaigns-builder', label: 'Campaign Builder' },
      { id: 'campaigns-templates', label: 'Templates' },
    ],
  },
  {
    groupLabel: 'Settings',
    items: [{ id: 'settings-profile', label: 'Profile & Signature' }],
  },
  {
    groupLabel: 'System',
    items: [{ id: 'system-diagnostics', label: 'Worker & Diagnostics' }],
  },
];

export function AppShell({
  activeRoute,
  onNavigate,
  status,
  children,
}: {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  status: AppStatus | null | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <div className="flex flex-1 overflow-hidden">
        <aside
          aria-label="Primary navigation"
          className="flex w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70"
        >
          <div className="border-b border-slate-800 px-4 py-4">
            <h1 className="text-base font-semibold tracking-tight text-white">My Buddy AI</h1>
            <p className="mt-0.5 text-[11px] text-slate-400">Phase 1 · Catalog & Campaigns</p>
          </div>

          <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
            {NAV_GROUPS.map((group) => (
              <div key={group.groupLabel}>
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {group.groupLabel}
                </p>
                <div className="mt-1.5 space-y-1">
                  {group.items.map((item) => {
                    const isActive = activeRoute === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onNavigate(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex w-full items-center rounded-md px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
                          isActive
                            ? 'bg-sky-500/15 font-medium text-sky-300'
                            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        <main className="flex-1 overflow-y-auto px-8 py-6">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/90 px-6 py-2 text-xs text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Worker:{' '}
              <strong
                className={
                  status?.workerState === 'running' ? 'text-emerald-300' : 'text-amber-300'
                }
              >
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
              RAM: Main {status?.mainRssMB ?? '—'} MB · Worker {status?.workerRssMB ?? '—'} MB ·
              Free {status?.freeSystemMB ?? '—'}/{status?.totalSystemMB ?? '—'} MB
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
