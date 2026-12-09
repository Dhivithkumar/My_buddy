import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CrmReminderRecord } from '../../../shared/types';
import { EmptyState, ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

interface TodayPageProps {
  onOpenProspect: (businessId: string) => void;
  onNavigateProspects: () => void;
}

function addDaysLocalDatetime(days: number): string {
  const dt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  dt.setHours(10, 0, 0, 0);
  return dt.toISOString();
}

function formatLocalDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function toDatetimeLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function TodayPage({ onOpenProspect, onNavigateProspects }: TodayPageProps) {
  const queryClient = useQueryClient();
  const [rescheduleTarget, setRescheduleTarget] = useState<CrmReminderRecord | null>(null);
  const [rescheduleLocalValue, setRescheduleLocalValue] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const todayQuery = useQuery({
    queryKey: ['today-reminders'],
    queryFn: () => window.buddy.reminders.listToday(),
  });
  const dailySummaryQuery = useQuery({
    queryKey: ['daily-summary'],
    queryFn: () => window.buddy.daily.getSummary(),
  });

  useEffect(() => {
    const unsub = window.buddy.events.onDailyProgress(() => {
      void queryClient.invalidateQueries({ queryKey: ['daily-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    });
    return unsub;
  }, [queryClient]);

  const runDailyMutation = useMutation({
    mutationFn: () => window.buddy.daily.triggerNow(true),
    onSuccess: (res) => {
      setBanner({
        kind: res.started ? 'success' : 'error',
        text: res.started
          ? 'Daily Lead Drop started.'
          : (res.reason ?? 'Daily cycle did not start.'),
      });
      void queryClient.invalidateQueries({ queryKey: ['daily-summary'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to start Daily Lead Drop',
      });
    },
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['today-reminders'] });
    void queryClient.invalidateQueries({ queryKey: ['business-reminders'] });
    void queryClient.invalidateQueries({ queryKey: ['crm-timeline'] });
  };

  const completeMutation = useMutation({
    mutationFn: (reminderId: string) => window.buddy.reminders.complete({ reminderId }),
    onSuccess: (updated) => {
      setBanner({
        kind: 'success',
        text: `Marked follow-up for "${updated.businessName ?? updated.businessId}" complete.`,
      });
      refreshAll();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to complete reminder',
      });
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: (input: { reminderId: string; dueAtIso: string; reason?: string }) =>
      window.buddy.reminders.reschedule(input),
    onSuccess: (updated) => {
      setRescheduleTarget(null);
      setRescheduleReason('');
      setBanner({
        kind: 'success',
        text: `Rescheduled follow-up for "${updated.businessName ?? updated.businessId}".`,
      });
      refreshAll();
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to reschedule reminder',
      });
    },
  });

  const openReschedule = (item: CrmReminderRecord) => {
    setRescheduleTarget(item);
    setRescheduleLocalValue(toDatetimeLocalInput(item.dueAt));
    setRescheduleReason('');
  };

  const renderSection = (
    title: string,
    accentClass: string,
    items: CrmReminderRecord[],
    emptyText: string,
  ) => (
    <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
      <div className="flex items-center justify-between">
        <h3 className={`text-sm font-semibold ${accentClass}`}>
          {title} ({items.length})
        </h3>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500">{emptyText}</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded border border-slate-800 bg-slate-950/70 p-3.5 text-xs"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white">
                    {item.businessName ?? item.businessId}
                  </span>
                  <StatusBadge label={item.businessStage ?? 'Discovered'} tone="info" />
                  {item.rescheduleCount > 0 && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      Rescheduled ×{item.rescheduleCount}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-sky-300">
                  Due: {formatLocalDateTime(item.dueAt)}
                </div>
                {item.note && <p className="text-slate-300">{item.note}</p>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenProspect(item.businessId)}
                  className="rounded border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  Open Prospect
                </button>
                <button
                  type="button"
                  disabled={completeMutation.isPending}
                  onClick={() => completeMutation.mutate(item.id)}
                  className="rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                >
                  Mark Complete
                </button>
                <button
                  type="button"
                  onClick={() => openReschedule(item)}
                  className="rounded border border-amber-500/40 px-2.5 py-1.5 text-xs text-amber-200 hover:bg-amber-950/40"
                >
                  Reschedule
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  if (todayQuery.isLoading) {
    return <LoadingState label="Loading Today follow-ups..." />;
  }
  if (todayQuery.isError || !todayQuery.data) {
    return (
      <ErrorBanner
        message={todayQuery.error instanceof Error ? todayQuery.error.message : 'Failed to load Today workspace'}
      />
    );
  }

  const data = todayQuery.data;
  const totalOpen = data.overdue.length + data.dueToday.length + data.upcoming.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-semibold text-white">Today — Follow-Ups &amp; Daily Focus</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                data.dueCount > 0 ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              {data.dueCount} due
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Stored in UTC SQLite, displayed in your local timezone. Overdue reminders remain highlighted until completed or cancelled.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateProspects}
          className="rounded border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
        >
          Browse Prospects Table
        </button>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {/* Daily Lead Drop Batch Summary Card */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-semibold text-white">Daily Lead Drop Summary</h3>
            <StatusBadge
              label={
                dailySummaryQuery.data?.latestRun
                  ? dailySummaryQuery.data.latestRun.status
                  : dailySummaryQuery.data?.config.enabled
                    ? 'ready'
                    : 'disabled'
              }
              tone={
                dailySummaryQuery.data?.latestRun?.status === 'completed'
                  ? 'success'
                  : dailySummaryQuery.data?.latestRun?.status === 'failed'
                    ? 'danger'
                    : 'neutral'
              }
            />
          </div>
          <button
            type="button"
            disabled={runDailyMutation.isPending}
            onClick={() => runDailyMutation.mutate()}
            className="rounded border border-sky-500/50 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
          >
            {runDailyMutation.isPending ? 'Starting...' : 'Run Daily Cycle'}
          </button>
        </div>

        {dailySummaryQuery.data?.latestRun ? (
          <>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Fresh Discovered</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-white">
                  {dailySummaryQuery.data.latestRun.freshDiscoveredCount}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Fresh Qualified</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-300">
                  {dailySummaryQuery.data.latestRun.freshQualifiedCount}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Duplicates Skipped</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-200">
                  {dailySummaryQuery.data.latestRun.duplicatesSkippedCount}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Rejected</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-amber-300">
                  {dailySummaryQuery.data.latestRun.rejectedCount}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Drafts Prepared / Waiting</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-sky-300">
                  {dailySummaryQuery.data.latestRun.draftsPreparedCount} /{' '}
                  {dailySummaryQuery.data.latestRun.draftsAwaitingApprovalCount}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-400">Markets Processed / Skipped</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-200">
                  {dailySummaryQuery.data.latestRun.marketsProcessedCount} /{' '}
                  {dailySummaryQuery.data.latestRun.marketsSkippedCount}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                Window queue: {dailySummaryQuery.data.scheduledQueueCounts.queued} queued •{' '}
                {dailySummaryQuery.data.scheduledQueueCounts.blockedManualReview} manual review •{' '}
                {dailySummaryQuery.data.scheduledQueueCounts.invalidated} invalidated
              </span>
              {Object.keys(dailySummaryQuery.data.latestRun.rejectionBreakdown).length > 0 && (
                <span>
                  Rejections:{' '}
                  {Object.entries(dailySummaryQuery.data.latestRun.rejectionBreakdown)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(', ')}
                </span>
              )}
            </div>

            {(dailySummaryQuery.data.latestRun.quotaOrPowerNotice ||
              dailySummaryQuery.data.latestRun.errorMessage) && (
              <div className="rounded border border-amber-500/30 bg-amber-950/25 px-3 py-2 text-[11px] text-amber-200">
                {dailySummaryQuery.data.latestRun.quotaOrPowerNotice ??
                  dailySummaryQuery.data.latestRun.errorMessage}
              </div>
            )}
          </>
        ) : (
          <p className="text-slate-400">
            Configure market cells in Settings → Profile &amp; Integrations and run Daily Lead Drop manually or at Windows login.
          </p>
        )}
      </section>

      {totalOpen === 0 ? (
        <EmptyState
          title="No follow-up reminders scheduled"
          description="Open any Prospect detail page to schedule a follow-up reminder or add CRM notes."
        />
      ) : (
        <div className="space-y-5">
          {renderSection(
            'Overdue Reminders',
            'text-rose-300',
            data.overdue,
            'No overdue follow-ups — great shape!',
          )}
          {renderSection(
            'Due Today',
            'text-amber-300',
            data.dueToday,
            'Nothing else due before end of day today.',
          )}
          {renderSection(
            'Upcoming Reminders',
            'text-sky-300',
            data.upcoming,
            'No future follow-ups queued yet.',
          )}
        </div>
      )}

      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-950 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">
              Reschedule Follow-Up — {rescheduleTarget.businessName}
            </h3>
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  rescheduleMutation.mutate({
                    reminderId: rescheduleTarget.id,
                    dueAtIso: addDaysLocalDatetime(1),
                    reason: 'Quick reschedule (+1 day)',
                  })
                }
                className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
              >
                +1 Day (10:00)
              </button>
              <button
                type="button"
                onClick={() =>
                  rescheduleMutation.mutate({
                    reminderId: rescheduleTarget.id,
                    dueAtIso: addDaysLocalDatetime(3),
                    reason: 'Quick reschedule (+3 days)',
                  })
                }
                className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
              >
                +3 Days (10:00)
              </button>
              <button
                type="button"
                onClick={() =>
                  rescheduleMutation.mutate({
                    reminderId: rescheduleTarget.id,
                    dueAtIso: addDaysLocalDatetime(7),
                    reason: 'Quick reschedule (+1 week)',
                  })
                }
                className="rounded border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
              >
                +1 Week (10:00)
              </button>
            </div>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Custom Date &amp; Time (Local)
              <input
                type="datetime-local"
                value={rescheduleLocalValue}
                onChange={(e) => setRescheduleLocalValue(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Reason (optional)
              <input
                type="text"
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="e.g. Clinic closed till Friday"
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rescheduleMutation.isPending || !rescheduleLocalValue}
                onClick={() =>
                  rescheduleMutation.mutate({
                    reminderId: rescheduleTarget.id,
                    dueAtIso: new Date(rescheduleLocalValue).toISOString(),
                    ...(rescheduleReason.trim() ? { reason: rescheduleReason.trim() } : {}),
                  })
                }
                className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                {rescheduleMutation.isPending ? 'Saving...' : 'Save Reschedule'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
