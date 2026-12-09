import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MAILBOX_EXISTENCE_NOTE } from '../../../core/webintel/types';
import type { ContactPointRecord } from '../../../shared/types';
import { StatusBadge } from '../../components/StatusBadge';
import { getVerificationBadgeProps } from './website-badge';

export function ContactsTab({
  businessId,
  contacts,
  onBanner,
}: {
  businessId: string;
  contacts: ContactPointRecord[];
  onBanner: (banner: { kind: 'success' | 'error'; text: string }) => void;
}) {
  const queryClient = useQueryClient();

  const decisionMutation = useMutation({
    mutationFn: (input: { contactId: string; decision: 'confirm' | 'invalidate' | 'set_primary' }) =>
      window.buddy.research.setContactDecision(input),
    onSuccess: (updated) => {
      onBanner({
        kind: 'success',
        text: `Updated contact ${updated.valueNorm} (${updated.verificationLevel}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['business-research', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['research-summaries'] });
    },
    onError: (err) => {
      onBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update contact status',
      });
    },
  });

  return (
    <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Discovered & Extracted Contacts ({contacts.length})
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Contacts are never guessed. Emails show &ldquo;Verified&rdquo; only when published on a
            confirmed official website or human confirmed. {MAILBOX_EXISTENCE_NOTE}.
          </p>
        </div>
      </div>

      {contacts.length === 0 ? (
        <p className="text-xs text-slate-400">
          No extracted contacts stored yet. Run Website Research to inspect site pages and MX records.
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-slate-800">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5">Contact Value</th>
                <th className="px-3 py-2.5">Verification Status</th>
                <th className="px-3 py-2.5">Evidence Ref</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {contacts.map((c) => {
                const badge = getVerificationBadgeProps(c.verificationLevel);
                return (
                  <tr key={c.id} className="hover:bg-slate-950/40">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge label={c.type} tone="neutral" />
                        {c.isPrimary && <StatusBadge label="primary" tone="info" />}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-mono text-slate-100">{c.valueNorm}</div>
                      {c.value !== c.valueNorm && (
                        <div className="text-[11px] text-slate-500">raw: {c.value}</div>
                      )}
                      {(c.personName || c.roleDesignation) && (
                        <div className="mt-0.5 text-[11px] text-sky-300">
                          {c.personName ? <strong>{c.personName}</strong> : null}
                          {c.personName && c.roleDesignation ? ' · ' : null}
                          {c.roleDesignation ? c.roleDesignation : null}
                        </div>
                      )}
                      {c.sourceUrl && (
                        <div className="truncate text-[10px] text-slate-500" title={c.sourceUrl}>
                          Source: {c.sourceUrl}
                        </div>
                      )}
                      {c.type === 'email' && (
                        <div className="text-[11px] text-slate-400">{MAILBOX_EXISTENCE_NOTE}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge label={badge.label} tone={badge.tone} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">
                      {c.sourceEvidenceId ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {c.verificationLevel !== 'human_confirmed' && (
                          <button
                            type="button"
                            disabled={decisionMutation.isPending}
                            onClick={() =>
                              decisionMutation.mutate({ contactId: c.id, decision: 'confirm' })
                            }
                            className="rounded border border-emerald-500/40 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/15"
                          >
                            Confirm
                          </button>
                        )}
                        {!c.isPrimary && c.verificationLevel !== 'invalid' && (
                          <button
                            type="button"
                            disabled={decisionMutation.isPending}
                            onClick={() =>
                              decisionMutation.mutate({ contactId: c.id, decision: 'set_primary' })
                            }
                            className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            Set Primary
                          </button>
                        )}
                        {c.verificationLevel !== 'invalid' && (
                          <button
                            type="button"
                            disabled={decisionMutation.isPending}
                            onClick={() =>
                              decisionMutation.mutate({ contactId: c.id, decision: 'invalidate' })
                            }
                            className="rounded border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/15"
                          >
                            Mark Invalid
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
