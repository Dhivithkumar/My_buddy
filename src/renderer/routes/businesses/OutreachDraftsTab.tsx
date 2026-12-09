import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { buildSafeWaMeLink } from '../../../core/outreach/multichannel';
import { LoadingState } from '../../components/FeedbackBanner';
import { DraftEditorModal } from '../outbox/DraftEditorModal';

function MockupThumbnail({ mockupId }: { mockupId: string }) {
  const imgQuery = useQuery({
    queryKey: ['artifact-data-url', 'mockup', mockupId],
    queryFn: () => window.buddy.research.readArtifactDataUrl({ kind: 'mockup', id: mockupId }),
  });
  if (imgQuery.isLoading) {
    return <div className="text-[11px] text-slate-400">Loading concept preview image...</div>;
  }
  if (!imgQuery.data) {
    return <div className="text-[11px] text-amber-300">Concept preview PNG not found on disk.</div>;
  }
  return (
    <img
      src={imgQuery.data}
      alt="Concept homepage preview mockup"
      className="mt-2 max-h-64 w-auto rounded border border-slate-700 object-contain"
    />
  );
}

export function OutreachDraftsTab({ businessId }: { businessId: string }) {
  const queryClient = useQueryClient();
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [followUpLine, setFollowUpLine] = useState('');
  const [editingLocalTexts, setEditingLocalTexts] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const draftsQuery = useQuery({
    queryKey: ['business-drafts', businessId],
    queryFn: () => window.buddy.drafts.listBusiness(businessId),
  });

  const businessQuery = useQuery({
    queryKey: ['business-details', businessId],
    queryFn: () => window.buddy.businesses.getDetails(businessId),
  });

  const researchQuery = useQuery({
    queryKey: ['business-research', businessId],
    queryFn: () => window.buddy.research.getBusinessBundle(businessId),
  });

  const mockupsQuery = useQuery({
    queryKey: ['business-mockups', businessId],
    queryFn: () => window.buddy.mockups.listForBusiness(businessId),
  });

  const generateMutation = useMutation({
    mutationFn: () => window.buddy.drafts.generateBusiness({ businessId }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setInfoMsg(
        res.fallbackCount > 0
          ? 'Generated email draft via deterministic fallback template. Review claims carefully.'
          : 'Generated AI email outreach draft. Confirm every claim before approval.',
      );
      void queryClient.invalidateQueries({ queryKey: ['business-drafts', businessId] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
      if (res.drafts[0]) {
        setSelectedDraftId(res.drafts[0].draft.id);
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate draft');
    },
  });

  const generateMultichannelMutation = useMutation({
    mutationFn: (channel: 'whatsapp' | 'call') =>
      window.buddy.drafts.generateMultichannel({
        businessId,
        channel,
        ...(followUpLine.trim() ? { followUpLine: followUpLine.trim() } : {}),
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setInfoMsg(
        `Generated local ${res.draft.channel === 'whatsapp' ? 'WhatsApp message' : 'phone call script'} grounded in stored evidence.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['business-drafts', businessId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate local script');
    },
  });

  const saveLocalMultichannelMutation = useMutation({
    mutationFn: (input: { draftId: string; body: string }) =>
      window.buddy.drafts.updateLocalMultichannel(input),
    onSuccess: (_res, vars) => {
      setErrorMsg(null);
      setInfoMsg('Saved local draft edits.');
      setEditingLocalTexts((prev) => {
        const copy = { ...prev };
        delete copy[vars.draftId];
        return copy;
      });
      void queryClient.invalidateQueries({ queryKey: ['business-drafts', businessId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update local script');
    },
  });

  const exportMiniAuditMutation = useMutation({
    mutationFn: () => window.buddy.exports.exportMiniAuditPdf({ businessId }),
    onSuccess: (res) => {
      setErrorMsg(null);
      if (res.cancelled) {
        setInfoMsg('Mini-Audit PDF export cancelled.');
      } else if (res.saved) {
        setInfoMsg(
          `Saved 1-page Mini-Audit PDF (${res.fileName ?? 'audit.pdf'}) with ${res.observationCount} evidence-grounded observations.`,
        );
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export Mini-Audit PDF');
    },
  });

  const generateMockupMutation = useMutation({
    mutationFn: () => window.buddy.mockups.generateForBusiness({ businessId }),
    onSuccess: () => {
      setErrorMsg(null);
      setInfoMsg('Concept preview PNG rendered offline. Review carefully before sharing.');
      void queryClient.invalidateQueries({ queryKey: ['business-mockups', businessId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate concept preview');
    },
  });

  const markMockupReviewedMutation = useMutation({
    mutationFn: (mockupId: string) => window.buddy.mockups.markReviewed({ mockupId }),
    onSuccess: () => {
      setErrorMsg(null);
      setInfoMsg('Concept preview marked as reviewed by human.');
      void queryClient.invalidateQueries({ queryKey: ['business-mockups', businessId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to mark concept preview reviewed');
    },
  });

  const drafts = draftsQuery.data ?? [];
  const emailDrafts = drafts.filter((d) => d.draft.channel === 'email');
  const localScriptDrafts = drafts.filter(
    (d) => d.draft.channel === 'whatsapp' || d.draft.channel === 'call',
  );
  const selected = selectedDraftId
    ? emailDrafts.find((d) => d.draft.id === selectedDraftId) ?? null
    : null;

  const phoneForWa = businessQuery.data?.business.primaryPhoneE164 ?? null;
  const isNoWebsiteFound =
    researchQuery.data?.facts.some(
      (f) => f.key === 'website_classification' && f.valueJson.includes('NO_WEBSITE_FOUND'),
    ) ||
    researchQuery.data?.websites.some((w) => w.classification === 'NO_WEBSITE_FOUND');
  const mockups = mockupsQuery.data ?? [];

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Outreach Drafts & Client Deliverables</h3>
          <p className="text-xs text-slate-400">
            Email drafts use explicit human approval & Gmail sending. WhatsApp, call scripts, Mini-Audit PDFs, and concept previews remain local review/copy tools only.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportMiniAuditMutation.isPending}
            onClick={() => exportMiniAuditMutation.mutate()}
            className="rounded border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50"
          >
            {exportMiniAuditMutation.isPending ? 'Generating PDF...' : 'Export 1-Page Mini-Audit PDF'}
          </button>
          <button
            type="button"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
            className="rounded bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {generateMutation.isPending ? 'Generating Draft...' : 'Generate Email Draft'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}
      {infoMsg && (
        <div className="rounded border border-sky-500/40 bg-sky-950/40 px-3 py-2 text-xs text-sky-200">
          {infoMsg}
        </div>
      )}

      {/* Email Drafts (Gmail Send Queue Eligible) */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          Email Drafts ({emailDrafts.length})
        </h4>
        {draftsQuery.isLoading ? (
          <LoadingState label="Loading drafts..." />
        ) : emailDrafts.length === 0 ? (
          <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-400">
            No email drafts for this business yet.
          </div>
        ) : (
          <div className="space-y-3">
            {emailDrafts.map((item) => {
              const approvedClaims = item.claims.filter((c) => c.approved).length;
              return (
                <div
                  key={item.draft.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{item.draft.subject}</span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                        {item.draft.status}
                      </span>
                    </div>
                    <div className="text-slate-400">
                      To: {item.recipientEmail ?? 'No verified email'} · Claims confirmed:{' '}
                      {approvedClaims}/{item.claims.length} · Lint:{' '}
                      {item.lint.passed ? 'Clean' : `${item.lint.errors.length} error(s)`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedDraftId(item.draft.id)}
                    className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                  >
                    Open Review & Send
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Local WhatsApp & Phone Call Scripts */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-white">
              WhatsApp & Call Scripts (Local Copy / Manual Use Only)
            </h4>
            <p className="text-[11px] text-slate-400">
              Grounded strictly in stored facts. Never sent automatically or queued into Gmail.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={followUpLine}
              onChange={(e) => setFollowUpLine(e.target.value)}
              placeholder="Optional follow-up cue..."
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-white"
            />
            <button
              type="button"
              disabled={generateMultichannelMutation.isPending}
              onClick={() => generateMultichannelMutation.mutate('whatsapp')}
              className="rounded border border-emerald-700/60 bg-emerald-950/40 px-3 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
            >
              Generate WhatsApp Draft
            </button>
            <button
              type="button"
              disabled={generateMultichannelMutation.isPending}
              onClick={() => generateMultichannelMutation.mutate('call')}
              className="rounded border border-amber-700/60 bg-amber-950/40 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50 disabled:opacity-40"
            >
              Generate Call Script
            </button>
          </div>
        </div>

        {localScriptDrafts.length === 0 ? (
          <p className="text-slate-400">No WhatsApp or call script generated yet.</p>
        ) : (
          <div className="space-y-3">
            {localScriptDrafts.map((item) => {
              const currentText = editingLocalTexts[item.draft.id] ?? item.draft.body;
              const isDirty =
                editingLocalTexts[item.draft.id] !== undefined &&
                editingLocalTexts[item.draft.id] !== item.draft.body;
              const waUrl =
                item.draft.channel === 'whatsapp'
                  ? buildSafeWaMeLink(phoneForWa, currentText)
                  : null;

              return (
                <div
                  key={item.draft.id}
                  className="space-y-2 rounded border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-sky-300">
                        {item.draft.channel}
                      </span>
                      <span className="font-semibold text-white">{item.draft.subject}</span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Fact-backed claims: {item.claims.length} · Local only
                    </span>
                  </div>

                  <textarea
                    rows={4}
                    value={currentText}
                    onChange={(e) =>
                      setEditingLocalTexts((prev) => ({
                        ...prev,
                        [item.draft.id]: e.target.value,
                      }))
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 p-2.5 text-xs text-slate-100"
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {isDirty && (
                      <button
                        type="button"
                        disabled={saveLocalMultichannelMutation.isPending}
                        onClick={() =>
                          saveLocalMultichannelMutation.mutate({
                            draftId: item.draft.id,
                            body: currentText,
                          })
                        }
                        className="rounded bg-sky-600 px-2.5 py-1 text-[11px] text-white hover:bg-sky-500"
                      >
                        Save Edits
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(currentText);
                        setInfoMsg(`Copied ${item.draft.channel} script to clipboard.`);
                      }}
                      className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                    >
                      Copy Text
                    </button>
                    {waUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          void window.buddy.app
                            .openExternalWaMe({ url: waUrl })
                            .then(() => setInfoMsg('Opened WhatsApp link in your default browser/app.'))
                            .catch((err) =>
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Failed to open WhatsApp link',
                              ),
                            );
                        }}
                        className="rounded border border-emerald-600/60 bg-emerald-950/50 px-2.5 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900/50"
                      >
                        Open in WhatsApp
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Concept Preview Mockup (Strictly NO_WEBSITE_FOUND) */}
      <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-white">
              Concept Preview Mockup (No-Website Prospects Only)
            </h4>
            <p className="text-[11px] text-slate-400">
              Clearly labelled single-page draft visual using strictly sourced business metadata.
            </p>
          </div>
          <button
            type="button"
            disabled={!isNoWebsiteFound || generateMockupMutation.isPending}
            onClick={() => generateMockupMutation.mutate()}
            className="rounded border border-sky-600/60 bg-sky-950/40 px-3 py-1.5 text-[11px] font-medium text-sky-200 hover:bg-sky-900/50 disabled:opacity-40"
          >
            {generateMockupMutation.isPending
              ? 'Rendering PNG...'
              : 'Generate Concept Preview PNG'}
          </button>
        </div>

        {!isNoWebsiteFound && mockups.length === 0 ? (
          <p className="text-slate-400">
            Concept mockups apply only to businesses classified as{' '}
            <code>NO_WEBSITE_FOUND</code>.
          </p>
        ) : mockups.length === 0 ? (
          <p className="text-slate-400">
            Eligible for concept homepage preview. Click above to generate offline PNG.
          </p>
        ) : (
          <div className="space-y-3">
            {mockups.map((m) => (
              <div
                key={m.id}
                className="rounded border border-slate-800 bg-slate-950/60 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-amber-300">{m.label}</span>
                  {m.reviewedByHuman ? (
                    <span className="rounded bg-emerald-900/50 px-2 py-0.5 text-[11px] text-emerald-200">
                      Reviewed by Human ✓
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={markMockupReviewedMutation.isPending}
                      onClick={() => markMockupReviewedMutation.mutate(m.id)}
                      className="rounded bg-slate-800 px-2.5 py-1 text-[11px] text-white hover:bg-slate-700"
                    >
                      Mark Reviewed
                    </button>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  Template: {m.templateVersion} · Created {new Date(m.createdAt).toLocaleString()}
                </div>
                <MockupThumbnail mockupId={m.id} />
              </div>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <DraftEditorModal item={selected} onClose={() => setSelectedDraftId(null)} />
      )}
    </div>
  );
}
