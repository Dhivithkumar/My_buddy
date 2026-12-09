import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { OutboxRowItem } from '../../../shared/types';
import { LoadingState } from '../../components/FeedbackBanner';
import { DraftEditorModal } from './DraftEditorModal';
import { SuppressionPanel } from './SuppressionPanel';

type OutboxTab =
  | 'awaiting_approval'
  | 'approved'
  | 'scheduled'
  | 'sent'
  | 'failed'
  | 'suppressed'
  | 'all';

const TABS: Array<{ id: OutboxTab; label: string }> = [
  { id: 'awaiting_approval', label: 'Awaiting Review' },
  { id: 'approved', label: 'Approved Ready' },
  { id: 'scheduled', label: 'Scheduled / Review' },
  { id: 'sent', label: 'Sent' },
  { id: 'failed', label: 'Failed' },
  { id: 'suppressed', label: 'Suppressed' },
  { id: 'all', label: 'All Drafts' },
];

export function OutboxPage() {
  const [tab, setTab] = useState<OutboxTab>('awaiting_approval');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSuppressions, setShowSuppressions] = useState(false);

  const outboxQuery = useQuery({
    queryKey: ['outbox', tab],
    queryFn: () => window.buddy.drafts.listOutbox({ tab }),
  });

  const limitsQuery = useQuery({
    queryKey: ['outreach-limits'],
    queryFn: () => window.buddy.outreach.getLimits(),
  });

  const gmailQuery = useQuery({
    queryKey: ['gmail-status'],
    queryFn: () => window.buddy.gmail.getStatus(),
  });

  const rows: OutboxRowItem[] = outboxQuery.data ?? [];
  const selectedItem = selectedId ? rows.find((r) => r.draft.id === selectedId) ?? null : null;
  const limits = limitsQuery.data;
  const gmail = gmailQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Outreach Outbox & Claim Approval</h2>
          <p className="mt-1 text-xs text-slate-400">
            Review every AI-assisted draft, verify cited evidence claims, approve explicitly, and send via Gmail.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="text-slate-400">Daily Cap:</span>{' '}
            <span className="font-mono text-white">
              {limits ? `${limits.sendsToday}/${limits.dailySendCap}` : '—'}
            </span>
          </div>
          <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="text-slate-400">Gmail:</span>{' '}
            <span className={gmail?.connected ? 'text-emerald-300' : 'text-amber-300'}>
              {gmail?.connected ? 'Connected (Send-Only)' : 'Not Connected'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowSuppressions((v) => !v)}
            className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            {showSuppressions ? 'Hide Suppression List' : 'Manage Suppression List'}
          </button>
        </div>
      </div>

      {showSuppressions && <SuppressionPanel />}

      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === t.id
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {outboxQuery.isLoading ? (
        <LoadingState label="Loading outreach drafts..." />
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
          No outreach drafts in this view yet. Generate drafts from Campaign Monitor or a Business Detail page.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/40">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Recipient</th>
                <th className="px-4 py-3">Subject</th>
                <th className="px-4 py-3">Claims</th>
                <th className="px-4 py-3">Lint</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map((row) => {
                const confirmedClaims = row.claims.filter((c) => c.approved).length;
                return (
                  <tr key={row.draft.id} className="hover:bg-slate-900/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{row.businessName}</div>
                      <div className="text-[11px] text-slate-400">
                        {row.businessCountryCode ?? 'Country Unknown'}
                        {row.alreadyContacted90Days ? ' • Contacted <90d' : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300">
                      {row.recipientEmail ?? <span className="text-amber-300">Missing</span>}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-200">
                      {row.draft.subject}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300">
                      {confirmedClaims}/{row.claims.length}
                    </td>
                    <td className="px-4 py-3">
                      {row.lint.passed ? (
                        <span className="text-emerald-300">Clean</span>
                      ) : (
                        <span className="text-rose-300">{row.lint.errors.length} error(s)</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                        {row.draft.status}
                      </span>
                      {row.scheduledSend && (
                        <span
                          className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] ${
                            row.scheduledSend.status === 'queued'
                              ? 'bg-emerald-900/60 text-emerald-200'
                              : row.scheduledSend.status === 'blocked_manual_review'
                                ? 'bg-amber-900/70 text-amber-200'
                                : row.scheduledSend.status === 'invalidated'
                                  ? 'bg-rose-900/70 text-rose-200'
                                  : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {row.scheduledSend.status === 'queued'
                            ? `Window: ${row.scheduledSend.recipientTimezone ?? 'TZ'}`
                            : `Schedule: ${row.scheduledSend.status}`}
                        </span>
                      )}
                      {row.complianceStatus?.requiresManualReview && !row.scheduledSend && (
                        <span className="ml-1.5 rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] text-amber-200">
                          Manual Review Needed
                        </span>
                      )}
                      {row.suppressedReason && (
                        <span className="ml-1.5 rounded bg-rose-900/70 px-1.5 py-0.5 text-[10px] text-rose-200">
                          {row.suppressedReason}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedId(row.draft.id)}
                        className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                      >
                        Review & Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedItem && (
        <DraftEditorModal item={selectedItem} onClose={() => setSelectedId(null)} />
      )}
    </div>
  );
}
