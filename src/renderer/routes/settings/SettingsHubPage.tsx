import { useEffect, useState } from 'react';
import type { AppStatus } from '../../../shared/schemas';
import { PlaybooksPage } from '../catalog/PlaybooksPage';
import { ServicesPage } from '../catalog/ServicesPage';
import { SystemDiagnosticsPage } from '../system/SystemDiagnosticsPage';
import { BackupRetentionPanel } from './BackupRetentionPanel';
import { DailyLeadDropSettingsPanel } from './DailyLeadDropSettingsPanel';
import { OutreachIntegrationsPanel } from './OutreachIntegrationsPanel';
import { ProfileSettingsPage } from './ProfileSettingsPage';
import { SourcesHealthPanel } from './SourcesHealthPanel';

export type SettingsTabId =
  | 'business'
  | 'sources'
  | 'ai'
  | 'gmail'
  | 'rules'
  | 'privacy'
  | 'backup'
  | 'diagnostics';

const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string }> = [
  { id: 'business', label: 'My Business & Services' },
  { id: 'sources', label: 'Search Sources' },
  { id: 'ai', label: 'AI Providers' },
  { id: 'gmail', label: 'Gmail Connection' },
  { id: 'rules', label: 'Sending Rules' },
  { id: 'privacy', label: 'Privacy & Data' },
  { id: 'backup', label: 'Backup & Restore' },
  { id: 'diagnostics', label: 'Advanced Diagnostics' },
];

export function SettingsHubPage({
  initialTab = 'business',
  appStatus,
}: {
  initialTab?: SettingsTabId;
  appStatus: AppStatus | null;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [showIndustryRules, setShowIndustryRules] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-white">Settings</h2>
        <p className="mt-1 text-sm text-slate-400">
          Manage your business details, services, integrations, sending limits, privacy, and backups.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3 text-xs">
        {SETTINGS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`rounded-lg px-3.5 py-2 font-medium transition-colors ${
              activeTab === t.id
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'business' && (
        <div className="space-y-8">
          <ProfileSettingsPage section="profile" />
          <div className="border-t border-slate-800 pt-6">
            <ServicesPage />
          </div>
        </div>
      )}

      {activeTab === 'sources' && (
        <div className="space-y-6">
          <SourcesHealthPanel />
          <ProfileSettingsPage section="sources" />
          <OutreachIntegrationsPanel section="psi" />
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">Industry Opportunity Rules (Advanced)</h3>
                <p className="text-xs text-slate-400">
                  Customize how My Buddy AI matches website issues to opportunities for built-in categories.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIndustryRules((v) => !v)}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
              >
                {showIndustryRules ? 'Hide Playbooks Editor' : 'Customize Playbooks'}
              </button>
            </div>
            {showIndustryRules && (
              <div className="mt-5 border-t border-slate-800 pt-5">
                <PlaybooksPage />
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'ai' && <OutreachIntegrationsPanel section="ai" />}

      {activeTab === 'gmail' && <OutreachIntegrationsPanel section="gmail" />}

      {activeTab === 'rules' && (
        <div className="space-y-6">
          <OutreachIntegrationsPanel section="rules" />
          <DailyLeadDropSettingsPanel />
        </div>
      )}

      {activeTab === 'privacy' && <BackupRetentionPanel section="privacy" />}

      {activeTab === 'backup' && <BackupRetentionPanel section="backup" />}

      {activeTab === 'diagnostics' && (
        <div className="space-y-6">
          {appStatus && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs sm:grid-cols-4">
              <div>
                <div className="text-slate-400">Worker Process</div>
                <div className="mt-1 font-mono text-white">
                  {appStatus.workerState} (PID {appStatus.workerPid ?? '—'})
                </div>
              </div>
              <div>
                <div className="text-slate-400">RAM Usage</div>
                <div className="mt-1 font-mono text-white">
                  Main {appStatus.mainRssMB} MB · Worker {appStatus.workerRssMB} MB
                </div>
              </div>
              <div>
                <div className="text-slate-400">Free System RAM</div>
                <div className="mt-1 font-mono text-white">
                  {appStatus.freeSystemMB} / {appStatus.totalSystemMB} MB
                </div>
              </div>
              <div>
                <div className="text-slate-400">Startup &amp; Migrations</div>
                <div className="mt-1 font-mono text-white">
                  {appStatus.startupMs} ms · {appStatus.appliedMigrations.length} applied
                </div>
              </div>
            </div>
          )}
          <SystemDiagnosticsPage />
        </div>
      )}
    </div>
  );
}
