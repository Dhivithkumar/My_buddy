import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ContactRequirement, WebsiteFilter } from '../../../shared/schemas';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { CampaignsListPage } from '../campaigns/CampaignsListPage';
import { CampaignMonitorPage } from '../campaigns/CampaignMonitorPage';
import { CsvImportWizardPage } from '../campaigns/CsvImportWizardPage';
import { TemplatesPage } from '../campaigns/TemplatesPage';

interface FindClientsPageProps {
  initialCampaignId?: string | null;
  initialMode?: FindClientsMode;
  onViewLeadsForCampaign: (campaignId?: string) => void;
}

type FindClientsMode = 'search' | 'urls' | 'csv' | 'monitor' | 'history' | 'templates';

const WEBSITE_CONDITION_OPTIONS: Array<{ value: WebsiteFilter; label: string }> = [
  { value: 'all', label: 'Any website condition' },
  { value: 'no_website_found', label: 'Businesses without a website' },
  { value: 'possibly_outdated', label: 'Outdated websites needing redesign' },
  { value: 'inaccessible', label: 'Broken or offline websites' },
  { value: 'no_booking', label: 'Missing online booking / enquiry' },
];

const CONTACT_REQ_OPTIONS: Array<{ value: ContactRequirement; label: string }> = [
  { value: 'any', label: 'Any contact (Email or Phone)' },
  { value: 'email', label: 'Email address preferred' },
  { value: 'phone', label: 'Phone / WhatsApp preferred' },
];

const QUICK_SEARCH_PRESETS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Plumbers in Austin, US (No Website + Email)',
    prompt: 'Find 50 plumbing businesses in Austin, TX, US that do not have a website with email',
  },
  {
    label: 'Furniture Stores in London, GB (No Website)',
    prompt: 'Find 50 furniture stores in London, GB that do not have a website',
  },
  {
    label: 'Bakeries in Berlin, DE (No Website + Email)',
    prompt: 'Find 50 bakeries in Berlin, DE that do not have a website with email',
  },
  {
    label: 'Textiles in Tiruppur, IN (No Website)',
    prompt: 'Find 50 textile manufacturing businesses in Tiruppur, Tamil Nadu, IN that do not have a website',
  },
];

export function FindClientsPage({
  initialCampaignId = null,
  initialMode,
  onViewLeadsForCampaign,
}: FindClientsPageProps) {
  const queryClient = useQueryClient();
  const [subView, setSubView] = useState<FindClientsMode>(
    initialMode ?? (initialCampaignId ? 'monitor' : 'search'),
  );
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(initialCampaignId);
  const [nlPrompt, setNlPrompt] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [city, setCity] = useState('');
  const [stateRegion, setStateRegion] = useState('');
  const [country, setCountry] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>(['textile-manufacturing']);
  const [customNicheInput, setCustomNicheInput] = useState('');
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [targetCount, setTargetCount] = useState(50);
  const [websiteFilter, setWebsiteFilter] = useState<WebsiteFilter>('no_website_found');
  const [contactReq, setContactReq] = useState<ContactRequirement>('email');
  const [inlineGovernorEmail, setInlineGovernorEmail] = useState('');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Direct Website / Business List Intake state
  const [urlListText, setUrlListText] = useState('');
  const [urlListCategory, setUrlListCategory] = useState('textile-manufacturing');
  const [urlListCity, setUrlListCity] = useState('');
  const [urlListCountry, setUrlListCountry] = useState('');

  useEffect(() => {
    if (initialMode) {
      setSubView(initialMode);
    } else if (initialCampaignId) {
      setActiveCampaignId(initialCampaignId);
      setSubView('monitor');
    }
  }, [initialCampaignId, initialMode]);

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories'],
    queryFn: () => window.buddy.catalog.listCategories(),
  });

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => window.buddy.services.list(),
  });

  const governorQuery = useQuery({
    queryKey: ['governor-settings'],
    queryFn: () => window.buddy.governor.getSettings(),
  });

  const presetsQuery = useQuery({
    queryKey: ['search-presets'],
    queryFn: () => window.buddy.search.listPresets(),
  });

  const categories = categoriesQuery.data?.categories.filter((c) => c.active) ?? [];
  const activeServices = (servicesQuery.data ?? []).filter((s) => s.active);
  const hasGovernorEmail = Boolean(governorQuery.data?.nominatimContactEmail.trim());
  const savedPresets = presetsQuery.data ?? [];

  useEffect(() => {
    if (selectedServices.length === 0 && activeServices.length > 0) {
      setSelectedServices([activeServices[0]!.code]);
    }
  }, [activeServices, selectedServices.length]);

  const interpretPromptMutation = useMutation({
    mutationFn: async (promptText: string) => {
      const parsed = await window.buddy.search.parseNlQuery({ prompt: promptText });
      const resolvedCat = await window.buddy.catalog.findOrCreateNiche({
        phrase: parsed.industryPhrase,
      });
      return { parsed, resolvedCat };
    },
    onSuccess: ({ parsed, resolvedCat }) => {
      setBusinessName(parsed.businessName ?? '');
      setCity(parsed.city ?? '');
      setStateRegion(parsed.state ?? '');
      setCountry(parsed.country ?? '');
      setTargetCount(parsed.targetCount);
      setWebsiteFilter(parsed.websiteFilter);
      setContactReq(parsed.contactRequirement);
      if (parsed.requestedServiceCodes.length > 0) {
        setSelectedServices(parsed.requestedServiceCodes);
      }
      setSelectedCategories([resolvedCat.code]);
      void queryClient.invalidateQueries({ queryKey: ['catalog-categories'] });
      void queryClient.invalidateQueries({ queryKey: ['extended-categories'] });
      setBanner({
        kind: 'success',
        text: `${parsed.summaryText}${
          resolvedCat.source === 'custom'
            ? ` Added custom niche "${resolvedCat.name}".`
            : ''
        }`,
      });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not interpret search prompt',
      });
    },
  });

  const addCustomNicheMutation = useMutation({
    mutationFn: (phrase: string) => window.buddy.catalog.findOrCreateNiche({ phrase }),
    onSuccess: (created) => {
      setCustomNicheInput('');
      setSelectedCategories((prev) =>
        prev.includes(created.code)
          ? prev
          : prev.length >= 3
            ? [...prev.slice(1), created.code]
            : [...prev, created.code],
      );
      void queryClient.invalidateQueries({ queryKey: ['catalog-categories'] });
      void queryClient.invalidateQueries({ queryKey: ['extended-categories'] });
      setBanner({
        kind: 'success',
        text: `Industry "${created.name}" selected.`,
      });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not add custom industry',
      });
    },
  });

  const quickAddDefaultServicesMutation = useMutation({
    mutationFn: () =>
      window.buddy.services.quickAddPresets({
        presetCodes: ['business_website', 'website_redesign', 'lead_gen_enquiries'],
      }),
    onSuccess: (created) => {
      setSelectedServices(created.map((s) => s.code));
      setBanner({
        kind: 'success',
        text: `Added ${created.length} starter service(s). Ready to start finding clients!`,
      });
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
    },
  });

  const savePresetMutation = useMutation({
    mutationFn: async () => {
      const categoryNames = selectedCategories
        .map((code) => categories.find((c) => c.code === code)?.name ?? code)
        .join(' & ');
      const trimmedBizName = businessName.trim();
      const targetLabel = trimmedBizName
        ? categoryNames
          ? `${trimmedBizName} (${categoryNames})`
          : trimmedBizName
        : categoryNames || 'Clients';
      const presetName = `${targetLabel} in ${city.trim() || 'City'}`;
      return window.buddy.search.savePreset({
        name: presetName,
        promptText:
          nlPrompt.trim() ||
          `Find ${targetCount} ${targetLabel} in ${city.trim()}`,
        config: {
          locations: [
            {
              country: country.trim().toUpperCase(),
              state: stateRegion.trim(),
              city: city.trim(),
            },
          ],
          categoryCodes: selectedCategories,
          ...(trimmedBizName ? { businessName: trimmedBizName } : {}),
          serviceCodes:
            selectedServices.length > 0 ? selectedServices : [activeServices[0]!.code],
          targetCount,
          websiteFilter,
          minScore: 0,
          contactRequirement: contactReq,
        },
      });
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['search-presets'] });
      setBanner({ kind: 'success', text: `Saved search preset "${saved.name}".` });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save search preset',
      });
    },
  });

  const directUrlIntakeMutation = useMutation({
    mutationFn: () =>
      window.buddy.imports.directUrlIntake({
        rawText: urlListText,
        categoryCode: urlListCategory,
        city: urlListCity.trim() || undefined,
        country: urlListCountry.trim().toUpperCase() || undefined,
        campaignId: activeCampaignId ?? null,
      }),
    onSuccess: (res) => {
      setUrlListText('');
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['sources-health'] });
      setBanner({
        kind: 'success',
        text: `Imported ${res.created} new lead(s), ${res.duplicatesLinked} linked to existing businesses${
          res.lineErrors.length > 0 ? `, ${res.lineErrors.length} invalid line(s) skipped` : ''
        }.`,
      });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to import pasted website list',
      });
    },
  });

  const startSearchMutation = useMutation({
    mutationFn: async () => {
      if (!hasGovernorEmail) {
        const email = inlineGovernorEmail.trim();
        if (!email || !email.includes('@')) {
          throw new Error(
            'Enter a valid contact email so OpenStreetMap can permit live city lookup.',
          );
        }
        await window.buddy.governor.updateSettings({
          nominatimContactEmail: email,
          nominatimMinIntervalMs: 1000,
          overpassMinIntervalMs: 5000,
          overpassEndpoint: 'https://overpass-api.de/api/interpreter',
          overpassFallbackEndpoint: '',
          requestTimeoutMs: 60000,
        });
      }

      if (activeServices.length === 0) {
        throw new Error('Enable at least one service you sell before starting a search.');
      }

      const categoryNames = selectedCategories
        .map((code) => categories.find((c) => c.code === code)?.name ?? code)
        .join(' & ');
      const trimmedBizName = businessName.trim();
      const campaignName = `${trimmedBizName || categoryNames || 'Businesses'} in ${city.trim()}`;

      const created = await window.buddy.campaigns.create({
        name: campaignName,
        searchPrompt: nlPrompt.trim() || null,
        goalQualifiedCount: targetCount,
        pipelineMode: 'full_pipeline',
        config: {
          locations: [
            {
              country: country.trim().toUpperCase(),
              state: stateRegion.trim(),
              city: city.trim(),
            },
          ],
          categoryCodes: selectedCategories,
          ...(trimmedBizName ? { businessName: trimmedBizName } : {}),
          serviceCodes:
            selectedServices.length > 0 ? selectedServices : [activeServices[0]!.code],
          targetCount,
          websiteFilter,
          minScore: 0,
          contactRequirement: contactReq,
        },
      });

      await window.buddy.discovery.start(created.id);
      return created;
    },
    onSuccess: (created) => {
      setBanner(null);
      setActiveCampaignId(created.id);
      setSubView('monitor');
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      void queryClient.invalidateQueries({ queryKey: ['home-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['governor-settings'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not start client search',
      });
    },
  });

  const selectedCategoryLabels = selectedCategories
    .map((code) => categories.find((c) => c.code === code)?.name ?? code)
    .join(', ');
  const websiteConditionLabel =
    WEBSITE_CONDITION_OPTIONS.find((o) => o.value === websiteFilter)?.label ?? 'Any website';

  return (
    <div className="space-y-6">
      {/* Top Bar + Simple Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">Find Clients</h2>
          <p className="mt-1 text-sm text-slate-400">
            Search for matching businesses automatically, paste website lists, or import a CSV spreadsheet.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSubView('search')}
            className={`rounded-lg px-3.5 py-2 font-medium ${
              subView === 'search'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            New Search
          </button>
          <button
            type="button"
            onClick={() => setSubView('urls')}
            className={`rounded-lg px-3.5 py-2 font-medium ${
              subView === 'urls'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Paste Website List
          </button>
          <button
            type="button"
            onClick={() => setSubView('csv')}
            className={`rounded-lg px-3.5 py-2 font-medium ${
              subView === 'csv'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Import Spreadsheet (CSV)
          </button>
          <button
            type="button"
            onClick={() => setSubView('history')}
            className={`rounded-lg px-3.5 py-2 font-medium ${
              subView === 'history' || subView === 'monitor' || subView === 'templates'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Saved Searches{activeCampaignId ? ' & Progress' : ''}
          </button>
        </div>
      </div>

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Search Setup" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {subView === 'search' && (
        <div className="space-y-6">
          {/* Natural Language Box + Presets */}
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <label className="block space-y-2">
              <span className="text-sm font-semibold text-white">
                Describe who you are looking for (in plain English)
              </span>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={nlPrompt}
                  onChange={(e) => setNlPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && nlPrompt.trim()) {
                      e.preventDefault();
                      interpretPromptMutation.mutate(nlPrompt);
                    }
                  }}
                  placeholder='Example: "Find 50 plumbing businesses in Austin, TX, US without a website and with email"'
                  className="min-w-72 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!nlPrompt.trim() || interpretPromptMutation.isPending}
                  onClick={() => interpretPromptMutation.mutate(nlPrompt)}
                  className="rounded-lg border border-sky-500/50 bg-sky-500/15 px-4 py-2.5 text-sm font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                >
                  {interpretPromptMutation.isPending ? 'Applying...' : 'Apply to Search Form'}
                </button>
              </div>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="text-slate-400">Quick examples:</span>
              {QUICK_SEARCH_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setNlPrompt(preset.prompt);
                    interpretPromptMutation.mutate(preset.prompt);
                  }}
                  className="rounded-full border border-slate-700 bg-slate-950/70 px-3 py-1 text-slate-300 hover:border-sky-500/50 hover:text-white"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {savedPresets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3 text-xs">
                <span className="text-slate-400">Your saved searches:</span>
                {savedPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      const loc = preset.config.locations[0];
                      setNlPrompt(preset.promptText);
                      if (loc) {
                        setCity(loc.city);
                        setStateRegion(loc.state);
                        setCountry(loc.country);
                      }
                      setSelectedCategories(preset.config.categoryCodes);
                      setBusinessName(preset.config.businessName ?? '');
                      setSelectedServices(preset.config.serviceCodes);
                      setTargetCount(preset.config.targetCount);
                      setWebsiteFilter(preset.config.websiteFilter);
                      setContactReq(preset.config.contactRequirement);
                    }}
                    className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-emerald-200 hover:bg-emerald-500/20"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Guided Search Form */}
          {categoriesQuery.isLoading || servicesQuery.isLoading ? (
            <LoadingState label="Loading industries and services..." />
          ) : (
            <section className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  City *
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Austin, London, Berlin"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  State / Region (helps avoid duplicate city names)
                  <input
                    type="text"
                    value={stateRegion}
                    onChange={(e) => setStateRegion(e.target.value)}
                    placeholder="e.g. Texas, Bavaria, Tamil Nadu"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Country Code (ISO-2) *
                  <input
                    type="text"
                    maxLength={8}
                    value={country}
                    onChange={(e) => setCountry(e.target.value.toUpperCase())}
                    placeholder="e.g. US, GB, DE, IN"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs text-slate-300">
                <span>
                  Business Name <span className="text-slate-400">(optional — search by name + city/country without picking an industry)</span>
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g. Acme Bakery (leave blank to search by business types below)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>

              {/* Industries + Custom Niche Adder */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-200">
                    Business Types to Search (pick 1–3)
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customNicheInput}
                      onChange={(e) => setCustomNicheInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && customNicheInput.trim().length >= 2) {
                          e.preventDefault();
                          addCustomNicheMutation.mutate(customNicheInput.trim());
                        }
                      }}
                      placeholder="Add any custom niche (e.g. Furniture Stores)"
                      className="w-60 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={addCustomNicheMutation.isPending || customNicheInput.trim().length < 2}
                      onClick={() => addCustomNicheMutation.mutate(customNicheInput.trim())}
                      className="rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                    >
                      + Add Niche
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {categories.map((cat) => {
                    const selected = selectedCategories.includes(cat.code);
                    const disabled = !selected && selectedCategories.length >= 3;
                    return (
                      <button
                        key={cat.code}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setSelectedCategories((prev) =>
                            selected
                              ? prev.length > 1 || businessName.trim().length > 0
                                ? prev.filter((c) => c !== cat.code)
                                : prev
                              : [...prev, cat.code],
                          )
                        }
                        className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-sky-500 bg-sky-600/20 text-sky-100'
                            : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Count, Website Condition, Contact Requirement */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Qualified Leads Target (1–200)
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={targetCount}
                    onChange={(e) => setTargetCount(Number(e.target.value) || 50)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Website Condition
                  <select
                    value={websiteFilter}
                    onChange={(e) => setWebsiteFilter(e.target.value as WebsiteFilter)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    {WEBSITE_CONDITION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  Contact Information Needed
                  <select
                    value={contactReq}
                    onChange={(e) => setContactReq(e.target.value as ContactRequirement)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    {CONTACT_REQ_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Services */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-200">
                  Which of your services are you offering?
                </div>
                {activeServices.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-950/25 p-3 text-xs text-amber-200">
                    <span>You haven&apos;t added any services yet. Add starter services with one click:</span>
                    <button
                      type="button"
                      disabled={quickAddDefaultServicesMutation.isPending}
                      onClick={() => quickAddDefaultServicesMutation.mutate()}
                      className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
                    >
                      {quickAddDefaultServicesMutation.isPending
                        ? 'Adding...'
                        : 'Add Website & Lead-Gen Services'}
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {activeServices.map((svc) => {
                      const checked = selectedServices.includes(svc.code);
                      return (
                        <button
                          key={svc.id}
                          type="button"
                          onClick={() =>
                            setSelectedServices((prev) =>
                              checked
                                ? prev.length > 1
                                  ? prev.filter((s) => s !== svc.code)
                                  : prev
                                : [...prev, svc.code],
                            )
                          }
                          className={`rounded-lg border px-3 py-1.5 text-xs ${
                            checked
                              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-100'
                              : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {svc.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!hasGovernorEmail && (
                <div className="space-y-2 rounded-lg border border-sky-500/40 bg-sky-950/25 p-4 text-xs">
                  <div className="font-medium text-sky-200">
                    One-time map compliance step: enter your contact email for OpenStreetMap lookups
                  </div>
                  <input
                    type="email"
                    value={inlineGovernorEmail}
                    onChange={(e) => setInlineGovernorEmail(e.target.value)}
                    placeholder="you@yourdomain.com"
                    className="w-full max-w-md rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              )}

              {/* Interpreted Search Summary + Launch CTA */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-white">Search Summary</div>
                  <p className="text-slate-300">
                    Search, check websites, and qualify up to <strong>{targetCount}</strong>{' '}
                    <strong>
                      {businessName.trim()
                        ? selectedCategoryLabels
                          ? `${businessName.trim()} (${selectedCategoryLabels})`
                          : businessName.trim()
                        : selectedCategoryLabels || 'businesses'}
                    </strong>{' '}
                    leads in{' '}
                    <strong>
                      {city || '—'}
                      {stateRegion ? `, ${stateRegion}` : ''} ({country || '—'})
                    </strong>{' '}
                    matching: <strong>{websiteConditionLabel}</strong>.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={
                      savePresetMutation.isPending ||
                      !city.trim() ||
                      (!businessName.trim() && selectedCategories.length === 0) ||
                      activeServices.length === 0
                    }
                    onClick={() => savePresetMutation.mutate()}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                  >
                    Save Preset
                  </button>
                  <button
                    type="button"
                    disabled={
                      startSearchMutation.isPending ||
                      !city.trim() ||
                      !country.trim() ||
                      (!businessName.trim() && selectedCategories.length === 0) ||
                      activeServices.length === 0
                    }
                    onClick={() => startSearchMutation.mutate()}
                    className="rounded-lg bg-sky-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    {startSearchMutation.isPending ? 'Starting Search...' : 'Start Finding Clients'}
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {subView === 'urls' && (
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
          <div>
            <h3 className="text-base font-semibold text-white">Paste Business Websites or Lead List</h3>
            <p className="mt-1 text-xs text-slate-400">
              Paste one website per line, or pipe-delimited rows:{' '}
              <code className="text-slate-300">
                Business Name | https://example.com | +1 512 555 0199 | contact@example.com
              </code>
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Industry Category
              <select
                value={urlListCategory}
                onChange={(e) => setUrlListCategory(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                {categories.map((cat) => (
                  <option key={cat.code} value={cat.code}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              City (optional)
              <input
                type="text"
                value={urlListCity}
                onChange={(e) => setUrlListCity(e.target.value)}
                placeholder="e.g. Austin, London, Berlin"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Country Code (optional)
              <input
                type="text"
                maxLength={2}
                value={urlListCountry}
                onChange={(e) => setUrlListCountry(e.target.value.toUpperCase())}
                placeholder="e.g. US, GB, IN"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
          </div>

          <textarea
            rows={8}
            value={urlListText}
            onChange={(e) => setUrlListText(e.target.value)}
            placeholder={`https://acme-plumbing.example\nAcme Plumbing | https://acme-plumbing.example | +1 512 555 0199 | info@acme-plumbing.example`}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-white"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onViewLeadsForCampaign()}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              Open Leads &rarr;
            </button>
            <button
              type="button"
              disabled={directUrlIntakeMutation.isPending || urlListText.trim().length < 3}
              onClick={() => directUrlIntakeMutation.mutate()}
              className="rounded-lg bg-sky-600 px-5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
            >
              {directUrlIntakeMutation.isPending ? 'Importing...' : 'Add Businesses to Leads'}
            </button>
          </div>
        </section>
      )}

      {subView === 'monitor' && (
        <CampaignMonitorPage
          campaignId={activeCampaignId}
          onBack={() => setSubView('history')}
          onOpenBusinesses={(cid) => onViewLeadsForCampaign(cid)}
          onOpenMergeReview={() => onViewLeadsForCampaign()}
          onOpenCsvImport={(cid) => {
            setActiveCampaignId(cid);
            setSubView('csv');
          }}
        />
      )}

      {subView === 'history' && (
        <CampaignsListPage
          onNewCampaign={() => setSubView('search')}
          onEditCampaign={(campaign) => {
            setActiveCampaignId(campaign.id);
            setSubView('monitor');
          }}
          onOpenMonitor={(cid) => {
            setActiveCampaignId(cid);
            setSubView('monitor');
          }}
          onOpenTemplates={() => setSubView('templates')}
        />
      )}

      {subView === 'templates' && (
        <TemplatesPage onCampaignCreated={() => setSubView('history')} />
      )}

      {subView === 'csv' && (
        <CsvImportWizardPage
          defaultCampaignId={activeCampaignId}
          onDone={() => {
            if (activeCampaignId) {
              setSubView('monitor');
            } else {
              onViewLeadsForCampaign();
            }
          }}
        />
      )}
    </div>
  );
}
