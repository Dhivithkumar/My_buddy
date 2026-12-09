import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import type { SharedSuppressionReason } from '../../../shared/types';

export function SuppressionPanel() {
  const queryClient = useQueryClient();
  const [entityType, setEntityType] = useState<'email' | 'domain' | 'phone'>('email');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState<SharedSuppressionReason>('manual');
  const [sourceRef, setSourceRef] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['suppressions'],
    queryFn: () => window.buddy.suppression.list(),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      window.buddy.suppression.add({
        entityType,
        value,
        reason,
        sourceRef: sourceRef.trim() || undefined,
      }),
    onSuccess: () => {
      setValue('');
      setSourceRef('');
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['suppressions'] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add suppression entry');
    },
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => window.buddy.suppression.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['suppressions'] });
      void queryClient.invalidateQueries({ queryKey: ['outbox'] });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg(null);
    addMutation.mutate();
  };

  const rows = listQuery.data ?? [];

  return (
    <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-5">
      <div>
        <h3 className="text-sm font-semibold text-white">Global Suppression List (Opt-Out / Do Not Contact)</h3>
        <p className="mt-1 text-xs text-slate-400">
          Suppressed emails, domains, and phone numbers are blocked at send time across all campaigns.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
        <select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value as 'email' | 'domain' | 'phone')}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
        >
          <option value="email">Email</option>
          <option value="domain">Domain</option>
          <option value="phone">Phone</option>
        </select>

        <input
          type="text"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={entityType === 'email' ? 'owner@clinic.in' : entityType === 'domain' ? 'clinic.in' : '+9198...'}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white sm:col-span-2"
        />

        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as SharedSuppressionReason)}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
        >
          <option value="manual">Manual DNC</option>
          <option value="opt_out">Opt-Out (STOP)</option>
          <option value="bounce">Bounce</option>
          <option value="complaint">Complaint</option>
        </select>

        <button
          type="submit"
          disabled={addMutation.isPending}
          className="rounded bg-amber-600 px-3 py-2 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50"
        >
          {addMutation.isPending ? 'Adding...' : 'Add Suppression'}
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No suppressed emails, domains, or phone numbers recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Value</th>
                <th className="py-2 pr-3">Reason</th>
                <th className="py-2 pr-3">Added</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="py-2 pr-3 font-mono text-slate-300">{row.entityType}</td>
                  <td className="py-2 pr-3 font-mono text-white">{row.valueNorm}</td>
                  <td className="py-2 pr-3 text-amber-300">{row.reason}</td>
                  <td className="py-2 pr-3 text-slate-400">
                    {new Date(row.createdAt).toLocaleDateString()}
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={removeMutation.isPending}
                      onClick={() => removeMutation.mutate(row.id)}
                      className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
