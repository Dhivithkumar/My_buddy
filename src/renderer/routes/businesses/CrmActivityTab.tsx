import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { MANUAL_REPLY_OUTCOMES, REPLY_OUTCOME_LABELS } from '../../../core/crm/reply-logging';
import type { ManualReplyOutcome, ReplyRecord, SharedCrmStage } from '../../../shared/types';
import { LoadingState } from '../../components/FeedbackBanner';

interface CrmActivityTabProps {
  businessId: string;
  onBanner: (banner: { kind: 'success' | 'error'; text: string } | null) => void;
}

function formatLocalTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function defaultTomorrow10AmLocal(): string {
  const dt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  dt.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function todayLocalDateInput(): string {
  const dt = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

export function CrmActivityTab({ businessId, onBanner }: CrmActivityTabProps) {
  const queryClient = useQueryClient();
  const [noteInput, setNoteInput] = useState('');
  const [dueLocal, setDueLocal] = useState(defaultTomorrow10AmLocal);
  const [reminderNote, setReminderNote] = useState('');
  const [lostModalOpen, setLostModalOpen] = useState(false);
  const [lostReasonInput, setLostReasonInput] = useState('');
  const [selectedSentMessageId, setSelectedSentMessageId] = useState('');
  const [replyOutcome, setReplyOutcome] = useState<ManualReplyOutcome>('interested');
  const [replyDateInput, setReplyDateInput] = useState(todayLocalDateInput);
  const [replyNotes, setReplyNotes] = useState('');
  const [correctingReply, setCorrectingReply] = useState<ReplyRecord | null>(null);
  const [correctOutcome, setCorrectOutcome] = useState<ManualReplyOutcome>('interested');
  const [correctDateInput, setCorrectDateInput] = useState(todayLocalDateInput);
  const [correctNotes, setCorrectNotes] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState('Prospect GDPR / personal data removal request');

  const timelineQuery = useQuery({
    queryKey: ['crm-timeline', businessId],
    queryFn: () => window.buddy.crm.getTimeline({ businessId, limit: 100, offset: 0 }),
  });

  const remindersQuery = useQuery({
    queryKey: ['business-reminders', businessId],
    queryFn: () => window.buddy.reminders.listBusiness(businessId),
  });

  const sentMessagesQuery = useQuery({
    queryKey: ['crm-sent-for-reply', businessId],
    queryFn: () => window.buddy.crm.listSentForReply(businessId),
  });

  const repliesQuery = useQuery({
    queryKey: ['crm-replies', businessId],
    queryFn: () => window.buddy.crm.listReplies(businessId),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['crm-timeline', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['business-reminders', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['crm-sent-for-reply', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['crm-replies', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['today-reminders'] });
    void queryClient.invalidateQueries({ queryKey: ['business-details', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['prospects'] });
    void queryClient.invalidateQueries({ queryKey: ['insights-dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['learning-summary'] });
  };

  const recordReplyMutation = useMutation({
    mutationFn: () => {
      const targetMsgId =
        selectedSentMessageId ||
        sentMessagesQuery.data?.find((m) => m.activeReply === null)?.messageId ||
        '';
      return window.buddy.crm.recordReply({
        businessId,
        outboundMessageId: targetMsgId,
        outcome: replyOutcome,
        replyDate: new Date(`${replyDateInput}T12:00:00Z`).toISOString(),
        notes: replyNotes.trim() || undefined,
      });
    },
    onSuccess: (created) => {
      setSelectedSentMessageId('');
      setReplyNotes('');
      onBanner({
        kind: 'success',
        text: `Reply logged (${REPLY_OUTCOME_LABELS[created.outcome]}). CRM timeline & funnel updated.`,
      });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to log reply',
      });
    },
  });

  const correctReplyMutation = useMutation({
    mutationFn: () =>
      window.buddy.crm.correctReply({
        replyId: correctingReply!.id,
        outcome: correctOutcome,
        replyDate: new Date(`${correctDateInput}T12:00:00Z`).toISOString(),
        notes: correctNotes.trim() || undefined,
        correctionReason: correctionReason.trim(),
      }),
    onSuccess: (updated) => {
      setCorrectingReply(null);
      setCorrectionReason('');
      onBanner({
        kind: 'success',
        text: `Reply corrected (${REPLY_OUTCOME_LABELS[updated.outcome]}) with full audit history.`,
      });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to correct reply',
      });
    },
  });

  const deletePersonalDataMutation = useMutation({
    mutationFn: () =>
      window.buddy.maintenance.executeSingleDeletion({
        businessId,
        reason: deleteReason.trim(),
        confirmDelete: true,
      }),
    onSuccess: (res) => {
      setDeleteModalOpen(false);
      onBanner({
        kind: 'success',
        text: `Personal contact data deleted (${res.scrubbedContacts} contact point(s), ${res.artifactsRemoved} artifact(s) removed). Suppression & anonymized audit trail preserved.`,
      });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete personal contact data',
      });
    },
  });

  const transitionMutation = useMutation({
    mutationFn: (input: { toStage: SharedCrmStage; reason?: string }) =>
      window.buddy.crm.transitionStage({ businessId, ...input }),
    onSuccess: (res) => {
      setLostModalOpen(false);
      setLostReasonInput('');
      onBanner({
        kind: 'success',
        text: `CRM stage updated: ${res.fromStage} → ${res.toStage}.`,
      });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to transition CRM stage',
      });
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: () => window.buddy.crm.addNote({ businessId, body: noteInput }),
    onSuccess: () => {
      setNoteInput('');
      onBanner({ kind: 'success', text: 'Note saved to prospect timeline.' });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save note',
      });
    },
  });

  const createReminderMutation = useMutation({
    mutationFn: () =>
      window.buddy.reminders.create({
        businessId,
        dueAtIso: new Date(dueLocal).toISOString(),
        ...(reminderNote.trim() ? { note: reminderNote.trim() } : {}),
      }),
    onSuccess: () => {
      setReminderNote('');
      onBanner({ kind: 'success', text: 'Follow-up reminder scheduled.' });
      invalidateAll();
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to create reminder',
      });
    },
  });

  const completeReminderMutation = useMutation({
    mutationFn: (reminderId: string) => window.buddy.reminders.complete({ reminderId }),
    onSuccess: () => {
      onBanner({ kind: 'success', text: 'Reminder marked complete.' });
      invalidateAll();
    },
  });

  const cancelReminderMutation = useMutation({
    mutationFn: (reminderId: string) => window.buddy.reminders.cancel({ reminderId }),
    onSuccess: () => {
      onBanner({ kind: 'success', text: 'Reminder cancelled.' });
      invalidateAll();
    },
  });

  const handleNoteSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    addNoteMutation.mutate();
  };

  const handleReminderSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!dueLocal) return;
    createReminderMutation.mutate();
  };

  if (timelineQuery.isLoading) {
    return <LoadingState label="Loading CRM timeline & follow-ups..." />;
  }

  const timeline = timelineQuery.data;
  const reminders = remindersQuery.data ?? [];

  if (!timeline) {
    return null;
  }

  return (
    <div className="space-y-6">
      {/* CRM Stage Transition Bar */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              CRM Stage:{' '}
              <span className="rounded bg-sky-600/20 px-2 py-0.5 text-sky-300">
                {timeline.currentStage}
              </span>
            </h3>
            {timeline.currentStage === 'Lost' && timeline.lostReason && (
              <p className="mt-1 text-amber-300">Lost reason: {timeline.lostReason}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {timeline.permittedNextStages
              .filter((s) => s !== 'Lost')
              .map((stage) => (
                <button
                  key={stage}
                  type="button"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate({ toStage: stage })}
                  className="rounded border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  {timeline.currentStage === 'Lost' ? `Reopen → ${stage}` : `Move → ${stage}`}
                </button>
              ))}

            {timeline.currentStage !== 'Lost' && (
              <button
                type="button"
                onClick={() => setLostModalOpen(true)}
                className="rounded border border-rose-500/40 px-3 py-1.5 text-rose-300 hover:bg-rose-950/40"
              >
                Mark Lost
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Add Note */}
        <form
          onSubmit={handleNoteSubmit}
          className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs"
        >
          <h3 className="text-sm font-semibold text-white">Add CRM Note</h3>
          <textarea
            rows={3}
            required
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Record call summary, reception contact name, or next-step context..."
            className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={addNoteMutation.isPending}
              className="rounded bg-sky-600 px-4 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              {addNoteMutation.isPending ? 'Saving...' : 'Add Note'}
            </button>
          </div>
        </form>

        {/* Create Follow-Up Reminder */}
        <form
          onSubmit={handleReminderSubmit}
          className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs"
        >
          <h3 className="text-sm font-semibold text-white">Schedule Follow-Up Reminder</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-slate-300">
              Due Date &amp; Time (Local)
              <input
                type="datetime-local"
                required
                value={dueLocal}
                onChange={(e) => setDueLocal(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Reminder Note (optional)
              <input
                type="text"
                value={reminderNote}
                onChange={(e) => setReminderNote(e.target.value)}
                placeholder="Call front desk / check reply..."
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createReminderMutation.isPending}
              className="rounded bg-amber-600 px-4 py-1.5 font-medium text-white hover:bg-amber-500"
            >
              {createReminderMutation.isPending ? 'Scheduling...' : 'Add Reminder'}
            </button>
          </div>

          {reminders.length > 0 && (
            <div className="mt-2 space-y-1.5 border-t border-slate-800 pt-3">
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5"
                >
                  <div>
                    <span className="font-mono text-slate-200">{formatLocalTimestamp(r.dueAt)}</span>
                    {r.note && <span className="ml-2 text-slate-400">— {r.note}</span>}
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                      {r.status}
                    </span>
                  </div>
                  {r.status === 'pending' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => completeReminderMutation.mutate(r.id)}
                        className="rounded bg-emerald-700 px-2 py-0.5 text-[11px] text-white hover:bg-emerald-600"
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        onClick={() => cancelReminderMutation.mutate(r.id)}
                        className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Chronological Activity History */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <h3 className="text-sm font-semibold text-white">
          Chronological Notes &amp; Activity History ({timeline.totalActivities})
        </h3>
        {timeline.activities.length === 0 ? (
          <p className="text-slate-500">
            No CRM notes or activity events recorded yet for this prospect.
          </p>
        ) : (
          <div className="space-y-2">
            {timeline.activities.map((act) => (
              <div
                key={act.id}
                className="flex items-start justify-between gap-3 rounded border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                        act.actorType === 'user'
                          ? 'bg-emerald-900/60 text-emerald-200'
                          : 'bg-slate-800 text-sky-300'
                      }`}
                    >
                      {act.actorType === 'user' ? 'User' : 'System'}
                    </span>
                    <span className="font-semibold text-white">{act.title}</span>
                  </div>
                  {act.body && <p className="whitespace-pre-wrap text-slate-300">{act.body}</p>}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                  {formatLocalTimestamp(act.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Manual Reply Logging & Corrections (Zero Inbox Scanning) */}
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Manual Reply Log</h3>
            <p className="mt-0.5 text-slate-400">
              Record replies received outside My Buddy AI. Links directly to the sent message and updates CRM metrics without Gmail inbox access.
            </p>
          </div>
        </div>

        {(sentMessagesQuery.data ?? []).filter((m) => m.activeReply === null).length === 0 ? (
          <p className="rounded border border-slate-800 bg-slate-950/50 p-3 text-slate-400">
            {(sentMessagesQuery.data ?? []).length === 0
              ? 'No confirmed outbound email recorded yet for this prospect. Send an approved message from Outbox before logging a reply.'
              : 'All sent outbound emails for this prospect already have an active recorded reply below (use Correct Reply to edit).'}
          </p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              recordReplyMutation.mutate();
            }}
            className="grid grid-cols-1 gap-3 rounded border border-slate-800 bg-slate-950/60 p-4 sm:grid-cols-2"
          >
            <label className="flex flex-col gap-1 text-slate-300 sm:col-span-2">
              Original Sent Email
              <select
                value={
                  selectedSentMessageId ||
                  (sentMessagesQuery.data ?? []).find((m) => m.activeReply === null)?.messageId ||
                  ''
                }
                onChange={(e) => setSelectedSentMessageId(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              >
                {(sentMessagesQuery.data ?? [])
                  .filter((m) => m.activeReply === null)
                  .map((msg) => (
                    <option key={msg.messageId} value={msg.messageId}>
                      {msg.sentAt.slice(0, 10)} — To {msg.toAddress}: {msg.subject}
                    </option>
                  ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-slate-300">
              Reply Outcome
              <select
                value={replyOutcome}
                onChange={(e) => setReplyOutcome(e.target.value as ManualReplyOutcome)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              >
                {MANUAL_REPLY_OUTCOMES.map((outcome) => (
                  <option key={outcome} value={outcome}>
                    {REPLY_OUTCOME_LABELS[outcome]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-slate-300">
              Reply Date
              <input
                type="date"
                required
                value={replyDateInput}
                onChange={(e) => setReplyDateInput(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </label>

            <label className="flex flex-col gap-1 text-slate-300 sm:col-span-2">
              Notes (optional)
              <textarea
                rows={2}
                value={replyNotes}
                onChange={(e) => setReplyNotes(e.target.value)}
                placeholder="Key objections, requested call time, or unsubscribe details..."
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </label>

            <div className="flex justify-end sm:col-span-2">
              <button
                type="submit"
                disabled={recordReplyMutation.isPending}
                className="rounded bg-emerald-600 px-4 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {recordReplyMutation.isPending ? 'Recording...' : 'Record Reply'}
              </button>
            </div>
          </form>
        )}

        {(repliesQuery.data ?? []).length > 0 && (
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <h4 className="font-semibold text-slate-200">Recorded Reply History</h4>
            {(repliesQuery.data ?? []).map((rep) => (
              <div
                key={rep.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                        rep.status === 'active'
                          ? 'bg-emerald-900/60 text-emerald-200'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {rep.status}
                    </span>
                    <span className="font-semibold text-white">
                      {REPLY_OUTCOME_LABELS[rep.outcome]}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {rep.replyDate.slice(0, 10)}
                    </span>
                  </div>
                  {rep.notes && <p className="text-slate-300">{rep.notes}</p>}
                  {rep.correctedFromId && (
                    <p className="text-[11px] text-amber-300">
                      Corrected replacement entry (previous record preserved in CRM activity log)
                    </p>
                  )}
                </div>
                {rep.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCorrectingReply(rep);
                      setCorrectOutcome(rep.outcome);
                      setCorrectDateInput(rep.replyDate.slice(0, 10));
                      setCorrectNotes(rep.notes ?? '');
                      setCorrectionReason('');
                    }}
                    className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    Correct Reply
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Single-Prospect Privacy Deletion Request */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-900/40 bg-rose-950/10 p-4 text-xs">
        <div>
          <h3 className="font-semibold text-rose-200">Delete Personal Contact Data</h3>
          <p className="mt-0.5 text-slate-400">
            Scrub personal names, emails, phones, and saved visual evidence for this prospect while preserving suppression and anonymized audit history.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDeleteModalOpen(true)}
          className="rounded border border-rose-500/50 bg-rose-600/20 px-3 py-1.5 font-medium text-rose-200 hover:bg-rose-600/35"
        >
          Delete Personal Data
        </button>
      </section>

      {correctingReply && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!correctionReason.trim()) return;
              correctReplyMutation.mutate();
            }}
            className="w-full max-w-md space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-6 text-xs shadow-2xl"
          >
            <h3 className="text-sm font-semibold text-white">Correct Recorded Reply</h3>
            <p className="text-slate-400">
              The previous entry will remain preserved as <code className="text-slate-200">superseded</code> for auditability.
            </p>
            <label className="flex flex-col gap-1 text-slate-300">
              Updated Outcome
              <select
                value={correctOutcome}
                onChange={(e) => setCorrectOutcome(e.target.value as ManualReplyOutcome)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              >
                {MANUAL_REPLY_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {REPLY_OUTCOME_LABELS[o]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Reply Date
              <input
                type="date"
                required
                value={correctDateInput}
                onChange={(e) => setCorrectDateInput(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Notes
              <textarea
                rows={2}
                value={correctNotes}
                onChange={(e) => setCorrectNotes(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-300">
              Reason for Correction (required)
              <input
                type="text"
                required
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="e.g. Prospect later clarified unsubscribe / wrong outcome picked"
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectingReply(null)}
                className="rounded border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={correctReplyMutation.isPending || !correctionReason.trim()}
                className="rounded bg-amber-600 px-4 py-1.5 font-medium text-white hover:bg-amber-500 disabled:opacity-40"
              >
                {correctReplyMutation.isPending ? 'Saving...' : 'Save Correction'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-rose-500/40 bg-slate-950 p-6 text-xs shadow-2xl">
            <h3 className="text-sm font-semibold text-rose-200">
              Confirm Personal Data Deletion
            </h3>
            <p className="text-slate-300">
              This will scrub personal names, contact points, website evidence, and local screenshots/PDF artifacts for this business. Suppression entries and anonymized audit history remain preserved.
            </p>
            <label className="flex flex-col gap-1 text-slate-300">
              Deletion Reason (required)
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                className="rounded border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletePersonalDataMutation.isPending || !deleteReason.trim()}
                onClick={() => deletePersonalDataMutation.mutate()}
                className="rounded bg-rose-600 px-4 py-1.5 font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {deletePersonalDataMutation.isPending ? 'Scrubbing...' : 'Confirm Deletion'}
              </button>
            </div>
          </div>
        </div>
      )}

      {lostModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-950 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">Mark Prospect as Lost</h3>
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Reason (optional, used in Insights)
              <input
                type="text"
                value={lostReasonInput}
                onChange={(e) => setLostReasonInput(e.target.value)}
                placeholder="e.g. Already has agency / Budget freeze / Wrong fit"
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLostModalOpen(false)}
                className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={transitionMutation.isPending}
                onClick={() =>
                  transitionMutation.mutate({
                    toStage: 'Lost',
                    ...(lostReasonInput.trim() ? { reason: lostReasonInput.trim() } : {}),
                  })
                }
                className="rounded bg-rose-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
              >
                Confirm Mark Lost
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
