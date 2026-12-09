import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BackupValidationDto } from '../../../shared/types';
import { ErrorBanner, SuccessBanner } from '../../components/FeedbackBanner';

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupRetentionPanel({
  section = 'all',
}: {
  section?: 'all' | 'backup' | 'privacy';
} = {}) {
  const showBackup = section === 'all' || section === 'backup';
  const showPrivacy = section === 'all' || section === 'privacy';
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [selectedValidation, setSelectedValidation] = useState<{
    backupRef: string;
    validation: BackupValidationDto;
  } | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [retentionReason, setRetentionReason] = useState('Scheduled 12-month data retention cleanup');
  const [retentionConfirmChecked, setRetentionConfirmChecked] = useState(false);

  const backupQuery = useQuery({
    queryKey: ['maintenance-backup-status'],
    queryFn: () => window.buddy.maintenance.getBackupStatus(),
  });

  const retentionPreviewQuery = useQuery({
    queryKey: ['maintenance-retention-preview'],
    queryFn: () => window.buddy.maintenance.previewRetention(),
  });

  const deletionHistoryQuery = useQuery({
    queryKey: ['maintenance-deletion-requests'],
    queryFn: () => window.buddy.maintenance.listDeletionRequests(),
  });

  const updatePolicyQuery = useQuery({
    queryKey: ['maintenance-update-policy'],
    queryFn: () => window.buddy.maintenance.getAutoUpdatePolicy(),
  });

  const createBackupMutation = useMutation({
    mutationFn: () => window.buddy.maintenance.createBackup(),
    onSuccess: (info) => {
      setBanner({
        kind: 'success',
        text: `Verified SQLite backup created via VACUUM INTO: ${info.fileName} (${formatBytes(info.sizeBytes)}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['maintenance-backup-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Backup failed',
      });
    },
  });

  const selectValidateMutation = useMutation({
    mutationFn: () => window.buddy.maintenance.selectAndValidateBackup(),
    onSuccess: (res) => {
      if (res.cancelled || !res.validation) {
        return;
      }
      if (!res.validation.valid || !res.backupRef) {
        setSelectedValidation(null);
        setBanner({
          kind: 'error',
          text: res.validation.error ?? 'Selected backup file failed integrity checks.',
        });
        return;
      }
      setRestoreConfirmText('');
      setSelectedValidation({ backupRef: res.backupRef, validation: res.validation });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to validate backup file',
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      window.buddy.maintenance.confirmRestoreBackup({
        backupRef: selectedValidation!.backupRef,
        confirmationText: 'RESTORE',
      }),
    onSuccess: (res) => {
      setSelectedValidation(null);
      setRestoreConfirmText('');
      setBanner({
        kind: 'success',
        text: `Database restored from ${res.restoredFrom}. Pre-restore safety snapshot saved as ${res.safetyBackupFile}.`,
      });
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Database restore failed cleanly via rollback',
      });
    },
  });

  const retentionSweepMutation = useMutation({
    mutationFn: () =>
      window.buddy.maintenance.executeRetentionSweep({
        reason: retentionReason.trim() || '12-month data retention policy',
        confirmSweep: true,
      }),
    onSuccess: (res) => {
      setRetentionConfirmChecked(false);
      setBanner({
        kind: 'success',
        text: `Retention cleanup completed: ${res.scrubbedBusinesses} expired prospect(s), ${res.scrubbedContacts} contact point(s), ${res.artifactsRemoved} artifact(s) removed. Suppression & audit logs preserved.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['maintenance-retention-preview'] });
      void queryClient.invalidateQueries({ queryKey: ['maintenance-deletion-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
      void queryClient.invalidateQueries({ queryKey: ['prospects'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Retention cleanup failed',
      });
    },
  });

  const status = backupQuery.data;
  const preview = retentionPreviewQuery.data;
  const policy = updatePolicyQuery.data;

  return (
    <div className="space-y-6">
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Maintenance Error" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {/* SQLite Backup & Restore */}
      {showBackup && (
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              SQLite Database Backup &amp; Verified Restore (VACUUM INTO)
            </h3>
            <p className="mt-1 text-slate-400">
              Backups run safely alongside active WAL connections and verify <code>PRAGMA quick_check</code> before committing. Restores always create a pre-restore safety backup first.
            </p>
          </div>
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
            {status?.lastBackupAt
              ? `Last backup: ${new Date(status.lastBackupAt).toLocaleString()}`
              : 'No backup yet'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 rounded border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-3">
          <div>
            <span className="text-slate-400">Latest File:</span>{' '}
            <code className="text-slate-200">{status?.lastBackupFile ?? '—'}</code>
          </div>
          <div>
            <span className="text-slate-400">Latest Size:</span>{' '}
            <span className="font-mono text-slate-200">
              {formatBytes(status?.lastBackupSizeBytes ?? null)}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Backups Retained:</span>{' '}
            <span className="font-mono text-slate-200">{status?.backups.length ?? 0}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={createBackupMutation.isPending}
            onClick={() => createBackupMutation.mutate()}
            className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {createBackupMutation.isPending ? 'Creating Backup...' : 'Create Backup Now'}
          </button>
          <button
            type="button"
            disabled={selectValidateMutation.isPending}
            onClick={() => selectValidateMutation.mutate()}
            className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            {selectValidateMutation.isPending ? 'Validating...' : 'Choose & Validate Backup to Restore...'}
          </button>
        </div>

        {selectedValidation && (
          <div className="space-y-3 rounded border border-amber-600/50 bg-amber-950/20 p-4">
            <div className="font-semibold text-amber-200">
              Verified Restore Candidate: {selectedValidation.validation.fileName}
            </div>
            <div className="text-[11px] text-slate-300">
              Integrity check: OK · Foreign keys: OK · Migrations:{' '}
              {selectedValidation.validation.migrationCount} · Businesses:{' '}
              {selectedValidation.validation.businessCount} · Size:{' '}
              {formatBytes(selectedValidation.validation.sizeBytes)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={restoreConfirmText}
                onChange={(e) => setRestoreConfirmText(e.target.value)}
                placeholder="Type RESTORE to confirm"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                disabled={restoreConfirmText !== 'RESTORE' || restoreMutation.isPending}
                onClick={() => restoreMutation.mutate()}
                className="rounded bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {restoreMutation.isPending ? 'Restoring...' : 'Confirm & Restore Database'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedValidation(null);
                  setRestoreConfirmText('');
                }}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Data Retention & Deletion */}
      {showPrivacy && (
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Data Retention (12 Months for Not-Qualified &amp; Lost Prospects)
            </h3>
            <p className="mt-1 text-slate-400">
              Scrubs personal contact details on expired <code>Lost</code> and never-qualified{' '}
              <code>Discovered</code> records &ge; 12 months old. Active prospects, opt-out suppressions, and non-PII audit logs remain preserved.
            </p>
          </div>
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-amber-300">
            Eligible now: {preview?.totalBusinesses ?? 0} prospect(s)
          </span>
        </div>

        {preview && preview.candidates.length > 0 ? (
          <div className="space-y-2 rounded border border-slate-800 bg-slate-950/60 p-3">
            <div className="font-semibold text-slate-200">
              Preview: {preview.totalBusinesses} business(es), {preview.totalContacts} contact(s),{' '}
              {preview.totalArtifacts} artifact(s)
            </div>
            <ul className="max-h-36 space-y-1 overflow-auto text-[11px] text-slate-400">
              {preview.candidates.slice(0, 20).map((c) => (
                <li key={c.businessId}>
                  {c.displayName} ({c.status} · {c.category} · last touched {c.cutoffDateUsed.slice(0, 10)})
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <input
                type="text"
                value={retentionReason}
                onChange={(e) => setRetentionReason(e.target.value)}
                className="min-w-[240px] flex-1 rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={retentionConfirmChecked}
                  onChange={(e) => setRetentionConfirmChecked(e.target.checked)}
                />
                Confirm irreversible PII removal
              </label>
              <button
                type="button"
                disabled={!retentionConfirmChecked || retentionSweepMutation.isPending}
                onClick={() => retentionSweepMutation.mutate()}
                className="rounded bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {retentionSweepMutation.isPending ? 'Cleaning...' : 'Run Confirmed Retention Cleanup'}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-slate-400">
            No Not-Qualified or Lost prospects have reached the 12-month expiration threshold. (Individual deletion requests remain available per-prospect in Business Detail → CRM &amp; Activity.)
          </p>
        )}

        {(deletionHistoryQuery.data?.length ?? 0) > 0 && (
          <div className="text-[11px] text-slate-400">
            Recent retention/deletion audit events:{' '}
            {deletionHistoryQuery.data!
              .slice(0, 3)
              .map(
                (r) =>
                  `${r.scope} (${r.affectedRecords.businessCount} cleaned on ${r.createdAt.slice(0, 10)})`,
              )
              .join(' · ')}
          </div>
        )}
      </section>
      )}

      {/* Auto-Update Policy Verification */}
      {policy && section === 'all' && (
        <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Application Update Policy</h3>
            <span className="rounded bg-emerald-900/40 px-2.5 py-1 font-mono text-[11px] text-emerald-200">
              Auto-Updates: Disabled
            </span>
          </div>
          <p className="mt-1.5 text-slate-400">{policy.policyNote}</p>
        </section>
      )}
    </div>
  );
}
