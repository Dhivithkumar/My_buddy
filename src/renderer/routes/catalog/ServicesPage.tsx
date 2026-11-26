import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { parsePortfolioUrlsText } from '../../../core/catalog/service-rules';
import type { ServiceRecord } from '../../../shared/schemas';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  SuccessBanner,
} from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';

interface ServiceFormState {
  id: string | null;
  code: string;
  name: string;
  description: string;
  priceFromText: string;
  portfolioText: string;
  active: boolean;
}

const EMPTY_FORM: ServiceFormState = {
  id: null,
  code: '',
  name: '',
  description: '',
  priceFromText: '',
  portfolioText: '',
  active: true,
};

function toFormState(service: ServiceRecord): ServiceFormState {
  return {
    id: service.id,
    code: service.code,
    name: service.name,
    description: service.description,
    priceFromText: service.priceFrom !== null ? String(service.priceFrom) : '',
    portfolioText: service.portfolioUrls.join('\n'),
    active: service.active,
  };
}

export function ServicesPage() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ServiceFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => window.buddy.services.list(),
  });

  const saveMutation = useMutation({
    mutationFn: async (state: ServiceFormState) => {
      const trimmedCode = state.code.trim().toLowerCase();
      const trimmedName = state.name.trim();
      const trimmedDesc = state.description.trim();

      if (!trimmedCode || !trimmedName || !trimmedDesc) {
        throw new Error('Code, name, and description are required');
      }

      let priceFrom: number | null = null;
      if (state.priceFromText.trim().length > 0) {
        const parsed = Number(state.priceFromText.trim());
        if (!Number.isFinite(parsed) || parsed < 0) {
          throw new Error('Starting price must be a non-negative number');
        }
        priceFrom = parsed;
      }

      const { urls, errors } = parsePortfolioUrlsText(state.portfolioText);
      if (errors.length > 0) {
        throw new Error(errors[0] ?? 'Invalid portfolio URL');
      }

      if (state.id) {
        return window.buddy.services.update({
          id: state.id,
          code: trimmedCode,
          name: trimmedName,
          description: trimmedDesc,
          priceFrom,
          portfolioUrls: urls,
          active: state.active,
        });
      }

      return window.buddy.services.create({
        code: trimmedCode,
        name: trimmedName,
        description: trimmedDesc,
        priceFrom,
        portfolioUrls: urls,
        active: state.active,
      });
    },
    onSuccess: (saved) => {
      setModalOpen(false);
      setFormError(null);
      setBanner({
        kind: 'success',
        text: `Service "${saved.name}" (${saved.code}) saved.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      void queryClient.invalidateQueries({ queryKey: ['playbooks'] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to save service');
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (input: { id: string; active: boolean }) =>
      window.buddy.services.setActive(input),
    onSuccess: (updated) => {
      setBanner({
        kind: 'success',
        text: `Service "${updated.name}" is now ${updated.active ? 'active' : 'inactive'}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update service status',
      });
    },
  });

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (service: ServiceRecord) => {
    setForm(toFormState(service));
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    saveMutation.mutate(form);
  };

  const services = servicesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">Service Catalog</h2>
          <p className="mt-1 text-xs text-slate-400">
            Define the services you offer, optional starting prices, and portfolio proof links.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          Add Service
        </button>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {servicesQuery.isLoading ? (
        <LoadingState label="Loading services from SQLite..." />
      ) : servicesQuery.isError ? (
        <ErrorBanner
          title="Could not load services"
          message={
            servicesQuery.error instanceof Error
              ? servicesQuery.error.message
              : 'Unknown error'
          }
        />
      ) : services.length === 0 ? (
        <EmptyState
          title="No services configured yet"
          description="Add the services your business offers so playbooks and campaigns can reference them. Optional starting prices are left blank until you enter them."
          action={
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
            >
              Add Your First Service
            </button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3 font-medium">Service</th>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">Price From</th>
                <th className="px-4 py-3 font-medium">Portfolio</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {services.map((service) => (
                <tr key={service.id} className="hover:bg-slate-900/80">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-100">{service.name}</div>
                    <div className="mt-0.5 line-clamp-2 max-w-md text-xs text-slate-400">
                      {service.description}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">{service.code}</td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {service.priceFrom !== null ? service.priceFrom.toLocaleString() : 'Not set'}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    {service.portfolioUrls.length === 0
                      ? 'None'
                      : `${service.portfolioUrls.length} link${service.portfolioUrls.length === 1 ? '' : 's'}`}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge label={service.active ? 'active' : 'inactive'} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(service)}
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={toggleActiveMutation.isPending}
                        onClick={() =>
                          toggleActiveMutation.mutate({
                            id: service.id,
                            active: !service.active,
                          })
                        }
                        className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                      >
                        {service.active ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-modal-title"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 id="service-modal-title" className="text-base font-semibold text-white">
              {form.id ? 'Edit Service' : 'Add Service'}
            </h3>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {formError && <ErrorBanner title="Validation Error" message={formError} />}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Service Code *
                  <input
                    type="text"
                    required
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    placeholder="e.g. clinic_website"
                    className="rounded border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Service Name *
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Clinic Website Refresh"
                    className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Description *
                <textarea
                  rows={3}
                  required
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Describe what is delivered and who it helps..."
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Starting Price (optional)
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={form.priceFromText}
                  onChange={(e) => setForm({ ...form, priceFromText: e.target.value })}
                  placeholder="Leave blank if not set"
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Portfolio URLs (one http/https URL per line, optional)
                <textarea
                  rows={3}
                  value={form.portfolioText}
                  onChange={(e) => setForm({ ...form, portfolioText: e.target.value })}
                  placeholder="https://example.com/case-study"
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950"
                />
                Active (available for campaigns)
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => setModalOpen(false)}
                  className="rounded border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {saveMutation.isPending ? 'Saving...' : 'Save Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
