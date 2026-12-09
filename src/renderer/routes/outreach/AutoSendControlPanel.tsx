import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

export function AutoSendControlPanel() {
  const queryClient = useQueryClient();
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [reviewedCountInput, setReviewedCountInput] = useState(3);
  const [testBatchConfirmed, setTestBatchConfirmed] = useState(false);
  const [step1DelayDays, setStep1DelayDays] = useState(4);
  const [step1Subject, setStep1Subject] = useState('Quick follow-up: {{businessName}}');
  const [step1Body, setStep1Body] = useState(
    'Hi {{greetingName}},\n\nJust following up briefly on my earlier note regarding {{opportunityTitle}}.\n\nIf a short walkthrough would help sometime this week, feel free to reply here. Otherwise no worries at all.',
  );
  const [step2DelayDays, setStep2DelayDays] = useState(7);
  const [step2Subject, setStep2Subject] = useState('Closing the loop — {{businessName}}');
  const [step2Body, setStep2Body] = useState(
    'Hi {{greetingName}},\n\nI will leave it here so I do not crowd your inbox. If updating your website or online customer flow becomes useful later, feel free to reach out.',
  );
  const [seqActive, setSeqActive] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const campaignsQuery = useQuery({
    queryKey: ['campaigns'],
    queryFn: () => window.buddy.campaigns.list(),
  });

  const campaigns = campaignsQuery.data ?? [];
  const resolvedCampaignId = selectedCampaignId || campaigns[0]?.id || '';

  const statusQuery = useQuery({
    queryKey: ['autosend-status', resolvedCampaignId],
    queryFn: () => window.buddy.outreach.getAutoSendStatus(resolvedCampaignId),
    enabled: Boolean(resolvedCampaignId),
  });

  const status = statusQuery.data;

  useEffect(() => {
    if (!status) return;
    if (status.authorization) {
      setReviewedCountInput(
        Math.max(3, status.authorization.testBatchReviewedCount, status.sentMessagesCount),
      );
      setTestBatchConfirmed(status.authorization.testBatchApproved);
    } else {
      setReviewedCountInput(Math.max(0, status.sentMessagesCount));
      setTestBatchConfirmed(false);
    }
    if (status.sequence) {
      setSeqActive(status.sequence.active);
      const s1 = status.sequence.steps[0];
      const s2 = status.sequence.steps[1];
      if (s1) {
        setStep1DelayDays(s1.delayDays);
        setStep1Subject(s1.subjectTemplate);
        setStep1Body(s1.bodyTemplate);
      }
      if (s2) {
        setStep2DelayDays(s2.delayDays);
        setStep2Subject(s2.subjectTemplate);
        setStep2Body(s2.bodyTemplate);
      }
    }
  }, [status]);

  const authorizeMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      window.buddy.outreach.authorizeAutoSend({
        campaignId: resolvedCampaignId,
        enabled,
        testBatchReviewedCount: reviewedCountInput,
        testBatchApproved: testBatchConfirmed,
        confirmAuthorize: true,
      }),
    onSuccess: (record) => {
      void queryClient.invalidateQueries({ queryKey: ['autosend-status', resolvedCampaignId] });
      setBanner({
        kind: 'success',
        text: record.enabled
          ? 'Mode 3 Authorized Auto-Send enabled with frozen policy lock.'
          : 'Mode 3 Auto-Send configuration saved (disabled).',
      });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update Mode 3 authorization',
      });
    },
  });

  const suspendMutation = useMutation({
    mutationFn: () => window.buddy.outreach.suspendAutoSend(resolvedCampaignId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['autosend-status', resolvedCampaignId] });
      setBanner({ kind: 'success', text: 'Mode 3 Auto-Send paused immediately.' });
    },
  });

  const saveSeqMutation = useMutation({
    mutationFn: () =>
      window.buddy.outreach.saveFollowUpSequence({
        campaignId: resolvedCampaignId,
        name: 'Pre-Approved 2-Step Follow-Up',
        active: seqActive,
        steps: [
          {
            stepNumber: 1,
            delayDays: step1DelayDays,
            subjectTemplate: step1Subject,
            bodyTemplate: step1Body,
          },
          {
            stepNumber: 2,
            delayDays: step2DelayDays,
            subjectTemplate: step2Subject,
            bodyTemplate: step2Body,
          },
        ],
      }),
    onSuccess: (seq) => {
      void queryClient.invalidateQueries({ queryKey: ['autosend-status', resolvedCampaignId] });
      setBanner({
        kind: 'success',
        text: `Follow-up sequence approved & saved (${seq.active ? 'Active' : 'Paused'}). Stops automatically on reply, opt-out, or Do Not Contact.`,
      });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save follow-up sequence',
      });
    },
  });

  if (campaigns.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-xs text-slate-400">
        Create a search in Find Clients first to configure Mode 3 Auto-Send or follow-up sequences.
      </div>
    );
  }

  const requiredBatch = status?.authorization?.testBatchRequiredCount ?? 3;
  const auth = status?.authorization;

  return (
    <div className="space-y-6">
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Mode 3 Auto-Send" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              Mode 3 · Authorized Campaign Auto-Send &amp; Policy Lock
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Freezes your rules, country allowlist, daily limit (&le; 20/day), and sender footer into a tamper-evident policy lock. Any rule edit automatically suspends auto-sending until you re-approve.
            </p>
          </div>

          <select
            value={resolvedCampaignId}
            onChange={(e) => setSelectedCampaignId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {statusQuery.isLoading ? (
          <LoadingState label="Loading Mode 3 status..." />
        ) : (
          status && (
            <div className="space-y-4">
              {auth?.suspendedReason && !auth.enabled && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200">
                  <strong>Auto-Send Suspended:</strong> {auth.suspendedReason}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="text-slate-400">Mode 3 Status</div>
                  <div className="mt-1 font-semibold text-white">
                    {status.globalPaused
                      ? 'Paused Globally'
                      : auth?.enabled
                        ? 'Authorized & Active'
                        : 'Disabled'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="text-slate-400">Approved Drafts Waiting</div>
                  <div className="mt-1 font-semibold text-white">{status.approvedDraftsCount}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="text-slate-400">Emails Sent in Search</div>
                  <div className="mt-1 font-semibold text-white">{status.sentMessagesCount}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="text-slate-400">Policy Lock Hash</div>
                  <div className="mt-1 truncate font-mono text-[11px] text-slate-300">
                    {(auth?.policySnapshotHash ?? status.currentPolicyHash).slice(0, 14)}...
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs">
                <div className="font-medium text-white">
                  Mandatory Safety Gate: Reviewed Test Batch ({requiredBatch}+ emails)
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-slate-300">
                    Number of reviewed/sent emails confirmed by you
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={reviewedCountInput}
                      onChange={(e) => setReviewedCountInput(Number(e.target.value) || 0)}
                      className="rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                    />
                  </label>
                  <label className="mt-4 flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={testBatchConfirmed}
                      onChange={(e) => setTestBatchConfirmed(e.target.checked)}
                    />
                    I reviewed the test batch and authorize Mode 3 scheduled sending inside 09:30–11:30 recipient hours.
                  </label>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  {auth?.enabled && (
                    <button
                      type="button"
                      disabled={suspendMutation.isPending}
                      onClick={() => suspendMutation.mutate()}
                      className="rounded-lg border border-rose-500/40 bg-rose-600/15 px-4 py-2 font-medium text-rose-200 hover:bg-rose-600/25"
                    >
                      Suspend Mode 3
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={authorizeMutation.isPending}
                    onClick={() => authorizeMutation.mutate(true)}
                    className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    {auth?.enabled ? 'Re-Lock Policy & Keep Active' : 'Authorize & Enable Mode 3'}
                  </button>
                </div>
              </div>
            </div>
          )
        )}
      </section>

      {/* Pre-Approved Follow-Up Sequence */}
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              Pre-Approved Follow-Up Sequence (Auto-Stops on Reply or Opt-Out)
            </h3>
            <p className="mt-1 text-slate-400">
              Follow-ups use only your approved claim-free templates below + physical business footer + opt-out notice. They stop instantly if a reply is logged, domain suppressed, or marked Do Not Contact.
            </p>
          </div>
          <label className="flex items-center gap-2 font-medium text-slate-200">
            <input
              type="checkbox"
              checked={seqActive}
              onChange={(e) => setSeqActive(e.target.checked)}
            />
            Sequence Active
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between">
              <strong className="text-white">Step 1 Follow-Up</strong>
              <label className="flex items-center gap-1.5 text-slate-300">
                Wait days:
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={step1DelayDays}
                  onChange={(e) => setStep1DelayDays(Number(e.target.value) || 4)}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </label>
            </div>
            <input
              type="text"
              value={step1Subject}
              onChange={(e) => setStep1Subject(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
            <textarea
              rows={4}
              value={step1Body}
              onChange={(e) => setStep1Body(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 p-2.5 text-white"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between">
              <strong className="text-white">Step 2 Follow-Up</strong>
              <label className="flex items-center gap-1.5 text-slate-300">
                Wait days:
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={step2DelayDays}
                  onChange={(e) => setStep2DelayDays(Number(e.target.value) || 7)}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </label>
            </div>
            <input
              type="text"
              value={step2Subject}
              onChange={(e) => setStep2Subject(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
            <textarea
              rows={4}
              value={step2Body}
              onChange={(e) => setStep2Body(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 p-2.5 text-white"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saveSeqMutation.isPending || !resolvedCampaignId}
            onClick={() => saveSeqMutation.mutate()}
            className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {saveSeqMutation.isPending ? 'Saving...' : 'Approve & Save Follow-Up Sequence'}
          </button>
        </div>
      </section>

      {/* Auto-Send Audit Execution Log */}
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-xs">
        <h3 className="text-base font-semibold text-white">
          Auto-Send Execution Audit Log ({status?.logs.length ?? 0})
        </h3>
        {(status?.logs.length ?? 0) === 0 ? (
          <p className="text-slate-400">
            No Mode 3 evaluations logged yet for this search.
          </p>
        ) : (
          <div className="overflow-x-auto rounded border border-slate-800">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Business</th>
                  <th className="px-3 py-2">Step</th>
                  <th className="px-3 py-2">Decision</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {status?.logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-950/40">
                    <td className="px-3 py-2 text-slate-400">
                      {new Date(log.executedAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-medium text-white">
                      {log.businessName ?? log.businessId}
                    </td>
                    <td className="px-3 py-2 text-slate-300">{log.sequenceStep}</td>
                    <td className="px-3 py-2 font-mono text-sky-300">{log.decision}</td>
                    <td className="px-3 py-2 text-slate-300">{log.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
