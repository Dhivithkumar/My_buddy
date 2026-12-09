import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DraftSendConfirmationTicket, OutboxRowItem } from '../../../shared/types';

interface DraftEditorModalProps {
  item: OutboxRowItem;
  onClose: () => void;
}

export function DraftEditorModal({ item, onClose }: DraftEditorModalProps) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(item.draft.subject);
  const [body, setBody] = useState(item.draft.body);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [confirmTicket, setConfirmTicket] = useState<DraftSendConfirmationTicket | null>(null);
  const [acknowledge90Days, setAcknowledge90Days] = useState(false);

  const isImmutable =
    item.draft.status === 'SENT' ||
    item.draft.status === 'SENDING' ||
    item.draft.status === 'REJECTED';

  const refreshQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    void queryClient.invalidateQueries({ queryKey: ['business-drafts', item.draft.businessId] });
    void queryClient.invalidateQueries({ queryKey: ['outreach-limits'] });
  };

  const saveEditMutation = useMutation({
    mutationFn: () =>
      window.buddy.drafts.updateContent({
        draftId: item.draft.id,
        subject,
        body,
      }),
    onSuccess: () => {
      setBannerError(null);
      setBannerSuccess('Draft saved. Any previous approval was cleared for re-review.');
      setConfirmTicket(null);
      refreshQueries();
    },
    onError: (err) => {
      setBannerSuccess(null);
      setBannerError(err instanceof Error ? err.message : 'Failed to save draft');
    },
  });

  const claimDecisionMutation = useMutation({
    mutationFn: (args: { claimId: string; action: 'approve' | 'unapprove' | 'remove' }) =>
      window.buddy.drafts.setClaimDecision(args),
    onSuccess: () => {
      setBannerError(null);
      refreshQueries();
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Failed to update claim');
    },
  });

  const approveMutation = useMutation({
    mutationFn: () => window.buddy.drafts.approve(item.draft.id),
    onSuccess: () => {
      setBannerError(null);
      setBannerSuccess('Draft explicitly approved. You can now confirm and send it via Gmail.');
      refreshQueries();
    },
    onError: (err) => {
      setBannerSuccess(null);
      setBannerError(err instanceof Error ? err.message : 'Approval blocked by validation rules');
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () => window.buddy.drafts.reject(item.draft.id),
    onSuccess: () => {
      refreshQueries();
      onClose();
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Failed to reject draft');
    },
  });

  const requestConfirmMutation = useMutation({
    mutationFn: () =>
      window.buddy.drafts.requestSendConfirmation({ draftId: item.draft.id }),
    onSuccess: (ticket) => {
      setBannerError(null);
      setAcknowledge90Days(false);
      setConfirmTicket(ticket);
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Cannot prepare send confirmation');
    },
  });

  const confirmSendMutation = useMutation({
    mutationFn: () => {
      if (!confirmTicket) {
        throw new Error('Missing send confirmation ticket.');
      }
      return window.buddy.drafts.confirmSend({
        draftId: confirmTicket.draftId,
        confirmToken: confirmTicket.confirmToken,
        acknowledgeRecentContact: acknowledge90Days,
      });
    },
    onSuccess: (res) => {
      setConfirmTicket(null);
      setBannerError(null);
      setBannerSuccess(
        `Sent cleanly via Gmail (Message ID: ${res.message.gmailMessageId ?? res.message.id}).`,
      );
      refreshQueries();
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Gmail send failed');
      refreshQueries();
    },
  });

  const queueWindowMutation = useMutation({
    mutationFn: () => {
      if (!confirmTicket) {
        throw new Error('Missing send confirmation ticket.');
      }
      return window.buddy.scheduledSend.authorizeAndQueue({
        draftId: confirmTicket.draftId,
        confirmToken: confirmTicket.confirmToken,
        acknowledgeRecentContact: acknowledge90Days,
      });
    },
    onSuccess: (scheduled) => {
      setConfirmTicket(null);
      setBannerError(null);
      if (scheduled.status === 'blocked_manual_review') {
        setBannerError(
          `Held for manual review (not auto-scheduled): ${scheduled.lastError ?? 'Country legal status or coordinate timezone unverified.'}`,
        );
      } else {
        setBannerSuccess(
          `Authorized & queued for recipient 09:30–11:30 window (${scheduled.recipientTimezone ?? 'UTC'}).`,
        );
      }
      refreshQueries();
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Failed to queue scheduled send');
      refreshQueries();
    },
  });

  const cancelScheduledMutation = useMutation({
    mutationFn: (scheduledSendId: string) =>
      window.buddy.scheduledSend.cancel(scheduledSendId),
    onSuccess: () => {
      setBannerSuccess('Cancelled scheduled send window queue.');
      refreshQueries();
    },
    onError: (err) => {
      setBannerError(err instanceof Error ? err.message : 'Failed to cancel scheduled send');
    },
  });

  const allClaimsApproved = item.claims.every((c) => c.approved);
  const canClickApprove =
    !isImmutable &&
    item.draft.status !== 'APPROVED' &&
    item.lint.passed &&
    allClaimsApproved &&
    Boolean(item.recipientEmail) &&
    !item.suppressedReason;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-white">{item.businessName}</h3>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                {item.draft.status}
              </span>
              {item.businessCountryCode && (
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                  {item.businessCountryCode}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              To: {item.recipientEmail ?? 'No verified email contact found'} (
              {item.contactVerificationLevel ?? 'unverified'}) • Opportunity:{' '}
              {item.opportunityTitle ?? 'General consultative outreach'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {bannerError && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {bannerError}
            </div>
          )}
          {bannerSuccess && (
            <div className="rounded border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
              {bannerSuccess}
            </div>
          )}
          {item.alreadyContacted90Days && (
            <div className="rounded border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
              Warning: This business or domain was contacted within the last 90 days (
              {item.recentContactSentAt ? new Date(item.recentContactSentAt).toLocaleDateString() : 'recently'}
              ).
            </div>
          )}
          {item.suppressedReason && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              Blocked: Recipient is on the suppression list ({item.suppressedReason}).
            </div>
          )}

          {/* Claim Review Table */}
          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              Factual Claims Linked to Evidence ({item.claims.length})
            </h4>
            {item.claims.length === 0 ? (
              <p className="text-xs text-slate-500">
                No factual claims attached to this draft.
              </p>
            ) : (
              <div className="space-y-2">
                {item.claims.map((claim) => {
                  const isVerified = claim.factStatus === 'verified';
                  const isBad =
                    claim.factStatus === 'superseded' ||
                    claim.factStatus === 'rejected' ||
                    Boolean(claim.isStaleOver30Days);
                  const badgeText = isBad
                    ? 'Blocked / Stale'
                    : isVerified
                      ? '[Human Verified]'
                      : '[Observed — Review Needed]';

                  return (
                    <div
                      key={claim.id}
                      className="flex flex-wrap items-start justify-between gap-3 rounded border border-slate-800 bg-slate-950 p-3 text-xs"
                    >
                      <div className="max-w-xl space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isBad
                                ? 'bg-rose-900/60 text-rose-200'
                                : isVerified
                                  ? 'bg-emerald-900/60 text-emerald-200'
                                  : 'bg-amber-900/60 text-amber-200'
                            }`}
                          >
                            {badgeText}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {claim.factKey ?? 'fact'} ({claim.factId.slice(0, 8)}…)
                          </span>
                        </div>
                        <p className="text-slate-200">{claim.text}</p>
                        {claim.factValueJson && (
                          <p className="text-[11px] text-slate-400">
                            Stored value: <span className="font-mono">{claim.factValueJson}</span>
                          </p>
                        )}
                      </div>
                      {!isImmutable && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={claimDecisionMutation.isPending || isBad}
                            onClick={() =>
                              claimDecisionMutation.mutate({
                                claimId: claim.id,
                                action: claim.approved ? 'unapprove' : 'approve',
                              })
                            }
                            className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                              claim.approved
                                ? 'bg-emerald-700 text-white hover:bg-emerald-600'
                                : 'border border-sky-500/60 text-sky-300 hover:bg-sky-900/40'
                            }`}
                          >
                            {claim.approved ? 'Confirmed ✓' : 'Confirm Claim'}
                          </button>
                          <button
                            type="button"
                            disabled={claimDecisionMutation.isPending}
                            onClick={() =>
                              claimDecisionMutation.mutate({
                                claimId: claim.id,
                                action: 'remove',
                              })
                            }
                            className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Lint Issues */}
          {(item.lint.errors.length > 0 || item.lint.warnings.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs">
              <h4 className="font-semibold text-slate-300">Outreach Lint Check</h4>
              {item.lint.errors.map((err, idx) => (
                <p key={`e-${idx}`} className="text-rose-300">
                  • Blocker: {err.message}
                </p>
              ))}
              {item.lint.warnings.map((warn, idx) => (
                <p key={`w-${idx}`} className="text-amber-300">
                  • Suggestion: {warn.message}
                </p>
              ))}
            </div>
          )}

          {/* Editable Subject & Body */}
          <div className="space-y-3">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Subject
              <input
                type="text"
                disabled={isImmutable}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Email Body (Plain Text — Footer Address & Opt-Out Line Required)
              <textarea
                rows={12}
                disabled={isImmutable}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs leading-relaxed text-white disabled:opacity-60"
              />
            </label>

            {!isImmutable && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={saveEditMutation.isPending}
                  onClick={() => saveEditMutation.mutate()}
                  className="rounded border border-slate-600 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  {saveEditMutation.isPending ? 'Saving...' : 'Save Changes'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={rejectMutation.isPending}
                    onClick={() => rejectMutation.mutate()}
                    className="rounded border border-rose-700/60 px-3 py-2 text-xs text-rose-300 hover:bg-rose-950/50"
                  >
                    Reject Draft
                  </button>
                  <button
                    type="button"
                    disabled={!canClickApprove || approveMutation.isPending}
                    onClick={() => approveMutation.mutate()}
                    className="rounded bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    {item.draft.status === 'APPROVED'
                      ? 'Approved ✓'
                      : approveMutation.isPending
                        ? 'Approving...'
                        : 'Approve Draft'}
                  </button>
                  {item.draft.status === 'APPROVED' && !confirmTicket && (
                    <button
                      type="button"
                      disabled={requestConfirmMutation.isPending}
                      onClick={() => requestConfirmMutation.mutate()}
                      className="rounded bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
                    >
                      {requestConfirmMutation.isPending ? 'Preparing...' : 'Review & Send via Gmail'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {item.scheduledSend && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3 text-xs">
              <div>
                <div className="font-medium text-white">
                  Scheduled Send Status:{' '}
                  <span className="font-mono text-sky-300">{item.scheduledSend.status}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {item.scheduledSend.status === 'queued' && item.scheduledSend.nextWindowStartUtc
                    ? `Recipient TZ: ${item.scheduledSend.recipientTimezone} • Window: ${new Date(item.scheduledSend.nextWindowStartUtc).toLocaleString()} – ${new Date(item.scheduledSend.nextWindowEndUtc!).toLocaleTimeString()}`
                    : item.scheduledSend.invalidatedReason ??
                      item.scheduledSend.lastError ??
                      `Authorized at ${new Date(item.scheduledSend.userConfirmedAt).toLocaleString()}`}
                </div>
              </div>
              {item.scheduledSend.status === 'queued' && (
                <button
                  type="button"
                  disabled={cancelScheduledMutation.isPending}
                  onClick={() => cancelScheduledMutation.mutate(item.scheduledSend!.id)}
                  className="rounded border border-rose-700/60 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-950/40"
                >
                  Cancel Queue
                </button>
              )}
            </div>
          )}

          {/* Second Explicit Confirmation Panel */}
          {confirmTicket && (
            <div className="space-y-3 rounded-lg border border-sky-500/50 bg-sky-950/25 p-4 text-xs">
              <h4 className="text-sm font-semibold text-sky-200">
                Final Explicit Send Confirmation ({confirmTicket.sendsRemainingToday} sends left today)
              </h4>
              <p className="text-slate-300">
                Recipient: <span className="font-mono text-white">{confirmTicket.toAddress}</span>
                <br />
                Subject: <span className="text-white">{confirmTicket.subject}</span>
              </p>
              {confirmTicket.alreadyContacted90Days && (
                <label className="flex items-center gap-2 text-amber-200">
                  <input
                    type="checkbox"
                    checked={acknowledge90Days}
                    onChange={(e) => setAcknowledge90Days(e.target.checked)}
                  />
                  Acknowledge that this business/domain was contacted in the last 90 days.
                </label>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmTicket(null)}
                  className="rounded border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    queueWindowMutation.isPending ||
                    (confirmTicket.alreadyContacted90Days && !acknowledge90Days)
                  }
                  onClick={() => queueWindowMutation.mutate()}
                  className="rounded border border-emerald-500/50 bg-emerald-700/80 px-4 py-1.5 font-semibold text-white hover:bg-emerald-600 disabled:opacity-40"
                >
                  {queueWindowMutation.isPending
                    ? 'Authorizing Window...'
                    : 'Queue for 09:30–11:30 Recipient Window'}
                </button>
                <button
                  type="button"
                  disabled={
                    confirmSendMutation.isPending ||
                    (confirmTicket.alreadyContacted90Days && !acknowledge90Days)
                  }
                  onClick={() => confirmSendMutation.mutate()}
                  className="rounded bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  {confirmSendMutation.isPending ? 'Sending via Gmail...' : 'Confirm & Send Now'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
