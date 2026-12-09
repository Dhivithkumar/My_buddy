import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  MVP_MAX_CAMPAIGN_CATEGORIES,
  MVP_MAX_CAMPAIGN_LOCATIONS,
  MVP_MAX_CAMPAIGN_TARGET_COUNT,
  type CampaignRecord,
  type ContactRequirement,
  type LocationTarget,
  type WebsiteFilter,
} from '../../../shared/schemas';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

const STEPS = [
  { id: 1, title: 'Where', subtitle: 'Locations' },
  { id: 2, title: 'Who', subtitle: 'Categories & Filters' },
  { id: 3, title: 'What', subtitle: 'Services & Score' },
  { id: 4, title: 'Review', subtitle: 'Summary & Save' },
] as const;

const WEBSITE_FILTER_OPTIONS: Array<{ value: WebsiteFilter; label: string }> = [
  { value: 'no_website_found', label: 'No website found' },
  { value: 'exists', label: 'Exists' },
  { value: 'inaccessible', label: 'Inaccessible' },
  { value: 'possibly_outdated', label: 'Possibly outdated' },
  { value: 'no_booking', label: 'No booking' },
  { value: 'all', label: 'All' },
];

const CONTACT_REQ_OPTIONS: Array<{ value: ContactRequirement; label: string }> = [
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'any', label: 'Any' },
];

export function CampaignBuilderPage({
  editingCampaign,
  onSaved,
  onCancel,
  onGoToServices,
}: {
  editingCampaign: CampaignRecord | null;
  onSaved: () => void;
  onCancel: () => void;
  onGoToServices: () => void;
}) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [name, setName] = useState(editingCampaign?.name ?? '');
  const [locations, setLocations] = useState<LocationTarget[]>(
    editingCampaign?.config.locations ?? [{ country: 'India', state: 'Tamil Nadu', city: '' }],
  );
  const [categoryCodes, setCategoryCodes] = useState<string[]>(
    editingCampaign?.config.categoryCodes ?? [],
  );
  const [targetCount, setTargetCount] = useState<number>(
    editingCampaign?.config.targetCount ?? 50,
  );
  const [websiteFilter, setWebsiteFilter] = useState<WebsiteFilter>(
    editingCampaign?.config.websiteFilter ?? 'no_website_found',
  );
  const [serviceCodes, setServiceCodes] = useState<string[]>(
    editingCampaign?.config.serviceCodes ?? [],
  );
  const [minScore, setMinScore] = useState<number>(editingCampaign?.config.minScore ?? 50);
  const [contactRequirement, setContactRequirement] = useState<ContactRequirement>(
    editingCampaign?.config.contactRequirement ?? 'any',
  );
  const [stepError, setStepError] = useState<string | null>(null);
  const [templateBanner, setTemplateBanner] = useState<string | null>(null);

  useEffect(() => {
    setStep(1);
    setName(editingCampaign?.name ?? '');
    setLocations(
      editingCampaign?.config.locations ?? [{ country: 'India', state: 'Tamil Nadu', city: '' }],
    );
    setCategoryCodes(editingCampaign?.config.categoryCodes ?? []);
    setTargetCount(editingCampaign?.config.targetCount ?? 50);
    setWebsiteFilter(editingCampaign?.config.websiteFilter ?? 'no_website_found');
    setServiceCodes(editingCampaign?.config.serviceCodes ?? []);
    setMinScore(editingCampaign?.config.minScore ?? 50);
    setContactRequirement(editingCampaign?.config.contactRequirement ?? 'any');
    setStepError(null);
  }, [editingCampaign]);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });
  const playbooksQuery = useQuery({
    queryKey: ['playbooks'],
    queryFn: () => window.buddy.catalog.listPlaybooks(),
  });
  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => window.buddy.services.list(),
  });

  const categories = (categoriesQuery.data?.categories ?? []).filter((c) => c.active);
  const playbooks = playbooksQuery.data?.playbooks ?? [];
  const activeServices = (servicesQuery.data ?? []).filter((s) => s.active);

  const buildPayload = () => ({
    name: name.trim(),
    config: {
      locations: locations.map((loc) => ({
        country: loc.country.trim(),
        state: loc.state.trim(),
        city: loc.city.trim(),
      })),
      categoryCodes,
      serviceCodes,
      targetCount,
      websiteFilter,
      minScore,
      contactRequirement,
    },
  });

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      const payload = buildPayload();
      if (editingCampaign) {
        return window.buddy.campaigns.update({
          id: editingCampaign.id,
          ...payload,
        });
      }
      return window.buddy.campaigns.create(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      onSaved();
    },
    onError: (err) => {
      setStepError(err instanceof Error ? err.message : 'Failed to save campaign');
    },
  });

  const saveTemplateMutation = useMutation({
    mutationFn: async () => {
      const payload = buildPayload();
      return window.buddy.templates.create({
        name: `${payload.name} Template`,
        config: payload.config,
      });
    },
    onSuccess: (tmpl) => {
      void queryClient.invalidateQueries({ queryKey: ['templates'] });
      setTemplateBanner(`Saved "${tmpl.name}" to Templates.`);
    },
    onError: (err) => {
      setStepError(err instanceof Error ? err.message : 'Failed to save template');
    },
  });

  const validateCurrentStep = (targetStep: 1 | 2 | 3): boolean => {
    setStepError(null);
    if (targetStep === 1) {
      if (!name.trim()) {
        setStepError('Campaign name is required.');
        return false;
      }
      if (locations.length === 0) {
        setStepError('Add a target location.');
        return false;
      }
      if (locations.length > MVP_MAX_CAMPAIGN_LOCATIONS) {
        setStepError(
          `MVP campaigns support ${MVP_MAX_CAMPAIGN_LOCATIONS} city per campaign (use Market Rotation for multi-city queues). Remove extra locations before continuing.`,
        );
        return false;
      }
      for (const loc of locations) {
        if (!loc.country.trim() || !loc.city.trim()) {
          setStepError('Each location requires both Country and City.');
          return false;
        }
      }
      return true;
    }

    if (targetStep === 2) {
      if (categoryCodes.length === 0) {
        setStepError('Select at least one business category.');
        return false;
      }
      if (categoryCodes.length > MVP_MAX_CAMPAIGN_CATEGORIES) {
        setStepError(
          `MVP campaigns support up to ${MVP_MAX_CAMPAIGN_CATEGORIES} categories per campaign.`,
        );
        return false;
      }
      for (const code of categoryCodes) {
        const pb = playbooks.find((p) => p.categoryCode === code);
        if (!pb || pb.validationErrors.length > 0) {
          setStepError(`Category "${code}" does not have a valid playbook.`);
          return false;
        }
      }
      if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > MVP_MAX_CAMPAIGN_TARGET_COUNT) {
        setStepError(`Target business count must be between 1 and ${MVP_MAX_CAMPAIGN_TARGET_COUNT}.`);
        return false;
      }
      return true;
    }

    if (targetStep === 3) {
      if (serviceCodes.length === 0) {
        setStepError('Select at least one active service from your catalog.');
        return false;
      }
      const activeSet = new Set(activeServices.map((s) => s.code));
      for (const code of serviceCodes) {
        if (!activeSet.has(code)) {
          setStepError(`Service "${code}" is inactive or missing from the catalog.`);
          return false;
        }
      }
      if (minScore < 0 || minScore > 100) {
        setStepError('Minimum score must be between 0 and 100.');
        return false;
      }
      return true;
    }

    return true;
  };

  const handleNext = () => {
    if (step === 1 && validateCurrentStep(1)) setStep(2);
    else if (step === 2 && validateCurrentStep(2)) setStep(3);
    else if (step === 3 && validateCurrentStep(3)) setStep(4);
  };

  if (categoriesQuery.isLoading || playbooksQuery.isLoading || servicesQuery.isLoading) {
    return <LoadingState label="Loading builder dependencies..." />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-white">
            {editingCampaign ? `Edit Draft: ${editingCampaign.name}` : 'New Campaign Builder'}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Configure target geography, categories, services, and scoring thresholds in four steps.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-slate-700 px-3.5 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
        >
          Cancel
        </button>
      </div>

      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {STEPS.map((item) => {
          const isCurrent = step === item.id;
          const isDone = step > item.id;
          return (
            <li
              key={item.id}
              className={`rounded-lg border px-3.5 py-2.5 ${
                isCurrent
                  ? 'border-sky-500/60 bg-sky-500/10'
                  : isDone
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-slate-800 bg-slate-900/40'
              }`}
            >
              <div className="text-[11px] font-medium text-slate-400">
                Step {item.id} · {item.title}
              </div>
              <div className="mt-0.5 text-sm font-medium text-white">{item.subtitle}</div>
            </li>
          );
        })}
      </ol>

      {stepError && <ErrorBanner title="Validation" message={stepError} />}
      {templateBanner && (
        <SuccessBanner message={templateBanner} onDismiss={() => setTemplateBanner(null)} />
      )}

      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        {step === 1 && (
          <div className="space-y-5">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Campaign Name *
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Tirupur Dental Clinics — Phase 1 Draft"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-medium text-slate-200">Target Location (1 City per MVP Campaign)</h3>
                  <p className="text-[11px] text-slate-400">
                    Each campaign targets {MVP_MAX_CAMPAIGN_LOCATIONS} city at a time. For multi-city queues, use Market Rotation in Settings.
                  </p>
                </div>
                {locations.length < MVP_MAX_CAMPAIGN_LOCATIONS && (
                  <button
                    type="button"
                    onClick={() =>
                      setLocations([...locations, { country: 'India', state: '', city: '' }])
                    }
                    className="rounded border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    + Add Location
                  </button>
                )}
              </div>

              {locations.map((loc, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-3 rounded border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-4"
                >
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    Country *
                    <input
                      type="text"
                      value={loc.country}
                      onChange={(e) => {
                        const next = [...locations];
                        next[idx] = { ...loc, country: e.target.value };
                        setLocations(next);
                      }}
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    State / Region
                    <input
                      type="text"
                      value={loc.state}
                      onChange={(e) => {
                        const next = [...locations];
                        next[idx] = { ...loc, state: e.target.value };
                        setLocations(next);
                      }}
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    City *
                    <input
                      type="text"
                      value={loc.city}
                      onChange={(e) => {
                        const next = [...locations];
                        next[idx] = { ...loc, city: e.target.value };
                        setLocations(next);
                      }}
                      placeholder="e.g. Tirupur"
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={locations.length <= 1}
                      onClick={() => setLocations(locations.filter((_, i) => i !== idx))}
                      className="rounded border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-medium text-slate-200">
                Select 1–{MVP_MAX_CAMPAIGN_CATEGORIES} Categories (MVP limit) *
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Select up to {MVP_MAX_CAMPAIGN_CATEGORIES} categories ({categoryCodes.length}/{MVP_MAX_CAMPAIGN_CATEGORIES} selected).
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {categories.map((cat) => {
                  const selected = categoryCodes.includes(cat.code);
                  const pb = playbooks.find((p) => p.categoryCode === cat.code);
                  const invalid = !pb || pb.validationErrors.length > 0;
                  const atCategoryLimit =
                    !selected && categoryCodes.length >= MVP_MAX_CAMPAIGN_CATEGORIES;
                  return (
                    <button
                      key={cat.code}
                      type="button"
                      disabled={invalid || atCategoryLimit}
                      onClick={() => {
                        if (!selected && categoryCodes.length >= MVP_MAX_CAMPAIGN_CATEGORIES) {
                          setStepError(
                            `MVP campaigns support up to ${MVP_MAX_CAMPAIGN_CATEGORIES} categories per run.`,
                          );
                          return;
                        }
                        setStepError(null);
                        setCategoryCodes(
                          selected
                            ? categoryCodes.filter((c) => c !== cat.code)
                            : [...categoryCodes, cat.code],
                        );
                      }}
                      className={`rounded-lg border p-3.5 text-left transition-colors ${
                        selected
                          ? 'border-sky-500 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <div className="text-sm font-medium">{cat.name}</div>
                      <div className="mt-1 text-[11px] text-slate-400">{cat.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Target Business Count (1–200) *
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={targetCount}
                  onChange={(e) => setTargetCount(Number(e.target.value))}
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Website Status Filter *
                <select
                  value={websiteFilter}
                  onChange={(e) => setWebsiteFilter(e.target.value as WebsiteFilter)}
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                >
                  {WEBSITE_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-medium text-slate-200">Select Services *</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Only active services from your Service Catalog can be selected.
              </p>

              {activeServices.length === 0 ? (
                <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                  <p>
                    No active services exist yet. Add at least one active service before saving a
                    campaign.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToServices}
                    className="mt-2 rounded bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-100 hover:bg-amber-500/30"
                  >
                    Go to Service Catalog
                  </button>
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {activeServices.map((svc) => {
                    const checked = serviceCodes.includes(svc.code);
                    return (
                      <label
                        key={svc.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 ${
                          checked
                            ? 'border-sky-500 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setServiceCodes(
                              e.target.checked
                                ? [...serviceCodes, svc.code]
                                : serviceCodes.filter((c) => c !== svc.code),
                            );
                          }}
                          className="mt-0.5 h-4 w-4"
                        />
                        <div>
                          <div className="text-sm font-medium">
                            {svc.name}{' '}
                            <span className="font-mono text-xs text-slate-400">({svc.code})</span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-400">{svc.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Minimum Score: <strong className="text-white">{minScore}</strong>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  className="mt-2 accent-sky-500"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                Contact Requirement *
                <select
                  value={contactRequirement}
                  onChange={(e) => setContactRequirement(e.target.value as ContactRequirement)}
                  className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                >
                  {CONTACT_REQ_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-200">
              Campaign configuration is ready. Business discovery will be available in a later
              phase.
            </div>

            <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Campaign Name</dt>
                <dd className="mt-1 font-medium text-white">{name}</dd>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Target Count</dt>
                <dd className="mt-1 font-medium text-white">{targetCount} businesses</dd>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Locations</dt>
                <dd className="mt-1 text-slate-200">
                  {locations
                    .map((l) => [l.city, l.state, l.country].filter(Boolean).join(', '))
                    .join(' · ')}
                </dd>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Categories</dt>
                <dd className="mt-1 text-slate-200">{categoryCodes.join(', ')}</dd>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Selected Services</dt>
                <dd className="mt-1 font-mono text-xs text-slate-200">
                  {serviceCodes.join(', ')}
                </dd>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-3.5">
                <dt className="text-xs text-slate-400">Website Filter · Min Score · Contact</dt>
                <dd className="mt-1 text-slate-200">
                  {WEBSITE_FILTER_OPTIONS.find((o) => o.value === websiteFilter)?.label} · Score ≥{' '}
                  {minScore} · {contactRequirement}
                </dd>
              </div>
            </dl>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => {
              setStepError(null);
              setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s));
            }}
            className="rounded border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            Back
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {step < 4 ? (
              <button
                type="button"
                onClick={handleNext}
                className="rounded bg-sky-600 px-5 py-2 text-sm font-medium text-white hover:bg-sky-500"
              >
                Next Step
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saveTemplateMutation.isPending}
                  onClick={() => saveTemplateMutation.mutate()}
                  className="rounded border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  {saveTemplateMutation.isPending ? 'Saving Template...' : 'Save as Template'}
                </button>
                <button
                  type="button"
                  disabled={saveDraftMutation.isPending}
                  onClick={() => saveDraftMutation.mutate()}
                  className="rounded bg-sky-600 px-5 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {saveDraftMutation.isPending ? 'Saving Draft...' : 'Save as Draft'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
