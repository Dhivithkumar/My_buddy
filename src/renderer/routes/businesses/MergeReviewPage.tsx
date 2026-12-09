import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { MergeCandidateItem } from '../../../shared/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

export function MergeReviewPage() {
  const queryClient = useQueryClient();
  const [confirmTarget, setConfirmTarget] = useState<MergeCandidateItem | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const candidatesQuery = useQuery({
    queryKey: ['merge-candidates'],
    queryFn: () => window.buddy.entities.listMergeCandidates('pending'),
  });

  const confirmMutation = useMutation({
    mutationFn: (item: MergeCandidateItem) =>
      window.buddy.entities.confirmMerge({
        mergeCandidateId: item.id,
        winnerBusinessId: item.existing.business.id,
        loserBusinessId: item.candidate.business.id,
      }),
    onSuccess: () => {
      setConfirmTarget(null);
      setBanner({
        kind: 'success',
        text: 'Merged candidate into existing business. Source links preserved.',
      });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
      void queryClient.invalidateQueries({ queryKey: ['businesses'] });
    },
    onError: (err) => {
      setConfirmTarget(null);
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to confirm merge',
      });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (id: string) => window.buddy.entities.rejectCandidate(id),
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Marked candidate pair as distinct businesses.' });
      void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to reject candidate',
      });
    },
  });

  const items = candidatesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Duplicate Merge Review</h2>
        <p className="mt-1 text-xs text-slate-400">
          Review ambiguous phone or name+location matches. Confirmed merges remain reversible via{' '}
          <code>merged_into_id</code>.
        </p>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {candidatesQuery.isLoading ? (
        <LoadingState label="Loading pending duplicate candidates..." />
      ) : candidatesQuery.isError ? (
        <ErrorBanner
          message={
            candidatesQuery.error instanceof Error
              ? candidatesQuery.error.message
              : 'Failed to load merge queue'
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="No pending duplicate reviews"
          description="Uncertain matches flagged during discovery or CSV import will appear here for confirmation."
        />
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <div
              key={item.id}
              className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <StatusBadge label={item.matchMethod} tone="warning" />
                  <span className="text-slate-300">
                    Similarity:{' '}
                    <strong>
                      {item.similarityScore !== null ? item.similarityScore.toFixed(2) : '—'}
                    </strong>
                    {' · '}Distance:{' '}
                    <strong>
                      {item.distanceMeters !== null ? `${Math.round(item.distanceMeters)} m` : '—'}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={rejectMutation.isPending}
                    onClick={() => rejectMutation.mutate(item.id)}
                    className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    Keep Separate
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmTarget(item)}
                    className="rounded bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    Confirm Merge
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {[
                  { title: 'Existing Business (Keep)', detail: item.existing },
                  { title: 'Candidate Duplicate (Merge Into Existing)', detail: item.candidate },
                ].map((side) => (
                  <div
                    key={side.title}
                    className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-4 text-xs"
                  >
                    <div className="text-[11px] font-semibold uppercase text-slate-400">
                      {side.title}
                    </div>
                    <div className="text-sm font-semibold text-white">
                      {side.detail.business.displayName}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      Normalized: {side.detail.business.nameNorm}
                    </div>
                    <div className="text-slate-300">
                      Phone: {side.detail.business.primaryPhoneE164 ?? side.detail.business.primaryPhoneRaw ?? '—'}
                    </div>
                    <div className="text-slate-300">
                      Domain: {side.detail.business.registrableDomain ?? side.detail.business.websiteRaw ?? '—'}
                    </div>
                    <div className="text-slate-300">
                      Address: {side.detail.business.addressJson}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      Coords: {side.detail.business.lat ?? '—'}, {side.detail.business.lon ?? '—'}
                    </div>
                    <div className="text-slate-400">
                      Sources:{' '}
                      {side.detail.sources
                        .map((s) => `${s.sourceCode}:${s.sourceRef}`)
                        .join(', ')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirmTarget !== null}
        title="Confirm Business Merge"
        message={`Merge "${confirmTarget?.candidate.business.displayName ?? ''}" into "${confirmTarget?.existing.business.displayName ?? ''}"? Both records and all raw source links will be preserved and can be reversed later.`}
        confirmLabel="Confirm Merge"
        isPending={confirmMutation.isPending}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (confirmTarget) confirmMutation.mutate(confirmTarget);
        }}
      />
    </div>
  );
}
