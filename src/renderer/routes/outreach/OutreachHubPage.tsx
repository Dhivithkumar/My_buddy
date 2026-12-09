import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { InsightsPage } from '../insights/InsightsPage';
import { OutboxPage } from '../outbox/OutboxPage';
import { SuppressionPanel } from '../outbox/SuppressionPanel';
import { AutoSendControlPanel } from './AutoSendControlPanel';

interface OutreachHubPageProps {
  onOpenGmailSettings: () => void;
  onOpenSendingRules: () => void;
}

type OutreachSectionTab = 'emails' | 'modes' | 'suppression' | 'results';

export function OutreachHubPage({
  onOpenGmailSettings,
  onOpenSendingRules,
}: OutreachHubPageProps) {
  const [tab, setTab] = useState<OutreachSectionTab>('emails');

  const limitsQuery = useQuery({
    queryKey: ['outreach-limits'],
    queryFn: () => window.buddy.outreach.getLimits(),
  });

  const gmailQuery = useQuery({
    queryKey: ['gmail-status'],
    queryFn: () => window.buddy.gmail.getStatus(),
  });

  const limits = limitsQuery.data;
  const gmail = gmailQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Outreach</h2>
          <p className="mt-1 text-sm text-slate-400">
            Review personalized emails, send safely via Gmail, manage opt-outs, and track results.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
            <span className="text-slate-400">Today&apos;s Sends:</span>{' '}
            <strong className="font-mono text-white">
              {limits ? `${limits.sendsToday}/${limits.dailySendCap}` : '—'}
            </strong>
          </div>
          <button
            type="button"
            onClick={onOpenGmailSettings}
            className={`rounded-lg border px-3 py-2 font-medium ${
              gmail?.connected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
            }`}
          >
            {gmail?.connected ? 'Gmail Connected (Send-Only)' : 'Connect Gmail in Settings'}
          </button>
        </div>
      </div>

      {/* Outreach Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3 text-xs">
        {(
          [
            { id: 'emails', label: 'Emails & Approval Queue' },
            { id: 'modes', label: 'Sending Modes & Automation Rules' },
            { id: 'suppression', label: 'Do Not Contact List' },
            { id: 'results', label: 'Replies & Funnel Results' },
          ] as Array<{ id: OutreachSectionTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-4 py-2 font-medium transition-colors ${
              tab === t.id
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'emails' && <OutboxPage />}

      {tab === 'modes' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs">
              <div className="font-semibold text-white">Mode 1 · Draft Only</div>
              <p className="mt-1.5 text-slate-300">
                Creates personalized email, WhatsApp, and phone call scripts from verified facts. Nothing is queued or sent.
              </p>
              <span className="mt-3 inline-block rounded bg-emerald-900/50 px-2 py-0.5 text-[11px] text-emerald-200">
                Always Available
              </span>
            </div>

            <div className="rounded-xl border border-sky-500/40 bg-sky-950/20 p-5 text-xs">
              <div className="font-semibold text-sky-200">Mode 2 · Review &amp; Send (Active Default)</div>
              <p className="mt-1.5 text-slate-300">
                You confirm every factual claim, approve the email, and choose Send Now or Queue for the business&apos;s morning hours (09:30–11:30).
              </p>
              <span className="mt-3 inline-block rounded bg-sky-900/60 px-2 py-0.5 text-[11px] text-sky-200">
                Active Mode
              </span>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs">
              <div className="font-semibold text-white">Mode 3 · Authorized Auto-Send</div>
              <p className="mt-1.5 text-slate-300">
                Campaign-level scheduled automation &amp; stop-on-reply follow-up sequences with locked rules, test-batch approval, and emergency Pause All Sending.
              </p>
              <span className="mt-3 inline-block rounded bg-emerald-900/50 px-2 py-0.5 text-[11px] text-emerald-200">
                Ready Below
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-xs">
            <div>
              <div className="font-semibold text-white">Active Sending Safeguards</div>
              <p className="mt-1 text-slate-400">
                Daily hard limit: {limits?.dailySendCap ?? 20} emails/day · Minimum gap:{' '}
                {limits?.minSendIntervalSeconds ?? 120}s · Allowed countries:{' '}
                {limits?.allowedCountries.join(', ') ?? 'IN'}.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSendingRules}
              className="rounded-lg border border-slate-700 px-3.5 py-2 font-medium text-slate-200 hover:bg-slate-800"
            >
              Adjust Sending Rules
            </button>
          </div>

          <AutoSendControlPanel />
        </div>
      )}

      {tab === 'suppression' && <SuppressionPanel />}

      {tab === 'results' && <InsightsPage />}
    </div>
  );
}
