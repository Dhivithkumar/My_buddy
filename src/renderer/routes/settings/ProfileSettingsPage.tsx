import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { formatEmailFooterPreview } from '../../../core/settings/profile-rules';
import {
  GovernorSettingsInputSchema,
  ProfileSettingsSchema,
  type GovernorSettingsDto,
  type ProfileSettings,
} from '../../../shared/schemas';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { DailyLeadDropSettingsPanel } from './DailyLeadDropSettingsPanel';
import { OutreachIntegrationsPanel } from './OutreachIntegrationsPanel';
import { BackupRetentionPanel } from './BackupRetentionPanel';

const EMPTY_PROFILE: ProfileSettings = {
  yourName: '',
  businessName: '',
  physicalAddress: '',
  phone: '',
  email: '',
  emailSignature: '',
  writingTone: 'consultative',
  defaultLanguage: 'en',
  writingStyleSamples: [],
};

export function ProfileSettingsPage({
  section = 'all',
}: {
  section?: 'all' | 'profile' | 'sources';
} = {}) {
  const showProfile = section === 'all' || section === 'profile';
  const showSources = section === 'all' || section === 'sources';
  const showLegacySubPanels = section === 'all';
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ProfileSettings>(EMPTY_PROFILE);
  const [govForm, setGovForm] = useState<GovernorSettingsDto>({
    nominatimContactEmail: '',
    nominatimMinIntervalMs: 1000,
    overpassMinIntervalMs: 5000,
    overpassEndpoint: 'https://overpass-api.de/api/interpreter',
    overpassFallbackEndpoint: '',
    requestTimeoutMs: 60000,
  });
  const [extractForm, setExtractForm] = useState({
    sourceCode: 'overture' as 'overture' | 'foursquare_os',
    releaseVersion: '2026-11-18.0',
    regionKey: 'IN',
    licenceMetadata: 'CDLA-Permissive-2.0',
  });
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const profileQuery = useQuery({
    queryKey: ['profile-settings'],
    queryFn: () => window.buddy.settings.getProfile(),
  });
  const govQuery = useQuery({
    queryKey: ['governor-settings'],
    queryFn: () => window.buddy.governor.getSettings(),
  });
  const extractsQuery = useQuery({
    queryKey: ['dataset-extracts'],
    queryFn: () => window.buddy.extracts.list(),
  });

  useEffect(() => {
    if (profileQuery.data) {
      setForm(profileQuery.data);
    }
  }, [profileQuery.data]);

  useEffect(() => {
    if (govQuery.data) {
      setGovForm(govQuery.data);
    }
  }, [govQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async (candidate: ProfileSettings) => {
      const parsed = ProfileSettingsSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(issue?.message ?? 'Invalid profile fields');
      }
      return window.buddy.settings.updateProfile(parsed.data);
    },
    onSuccess: (saved) => {
      setForm(saved);
      setBanner({ kind: 'success', text: 'Profile settings saved to SQLite.' });
      void queryClient.invalidateQueries({ queryKey: ['profile-settings'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save profile',
      });
    },
  });

  const saveGovMutation = useMutation({
    mutationFn: async (candidate: GovernorSettingsDto) => {
      const parsed = GovernorSettingsInputSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(issue?.message ?? 'Invalid governor settings');
      }
      return window.buddy.governor.updateSettings(parsed.data);
    },
    onSuccess: (saved) => {
      setGovForm(saved);
      setBanner({ kind: 'success', text: 'Discovery governor & User-Agent settings saved.' });
      void queryClient.invalidateQueries({ queryKey: ['governor-settings'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save governor settings',
      });
    },
  });

  const registerLocalExtractMutation = useMutation({
    mutationFn: () => window.buddy.extracts.registerLocal(extractForm),
    onSuccess: (record) => {
      if (!record) return;
      setBanner({
        kind: 'success',
        text: `Registered local Parquet extract "${record.sourceCode}" (${record.regionKey}, ${record.releaseVersion}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['dataset-extracts'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to register local Parquet extract',
      });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBanner(null);
    saveMutation.mutate(form);
  };

  const handleGovSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBanner(null);
    saveGovMutation.mutate(govForm);
  };

  if (profileQuery.isLoading || govQuery.isLoading) {
    return <LoadingState label="Loading profile and discovery settings..." />;
  }

  const extracts = extractsQuery.data ?? [];

  return (
    <div className="space-y-8">
      {section === 'all' && (
      <div>
        <h2 className="text-xl font-semibold text-white">Profile, Discovery Limits & Extracts</h2>
        <p className="mt-1 text-xs text-slate-400">
          Identity for outreach footers, Nominatim/Overpass User-Agent contact email, and local
          Parquet dataset extracts.
        </p>
      </div>
      )}

      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Validation / Save Error" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {showProfile && (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6 lg:col-span-2"
        >
          <h3 className="text-sm font-semibold text-white">Business Profile & Signature</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Your Name *
              <input
                type="text"
                required
                value={form.yourName}
                onChange={(e) => setForm({ ...form, yourName: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Business Name *
              <input
                type="text"
                required
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Physical Business Address *
            <textarea
              rows={2}
              required
              value={form.physicalAddress}
              onChange={(e) => setForm({ ...form, physicalAddress: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Phone Number (optional)
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Reply Contact Email (optional)
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Email Signature
            <textarea
              rows={3}
              value={form.emailSignature}
              onChange={(e) => setForm({ ...form, emailSignature: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              AI Outreach Tone
              <select
                value={form.writingTone}
                onChange={(e) =>
                  setForm({
                    ...form,
                    writingTone: e.target.value as ProfileSettings['writingTone'],
                  })
                }
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="consultative">Consultative</option>
                <option value="direct">Direct</option>
                <option value="warm">Warm</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Default Outreach Language
              <input
                type="text"
                value={form.defaultLanguage}
                onChange={(e) => setForm({ ...form, defaultLanguage: e.target.value })}
                placeholder="en"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Writing Style Examples (1 per line, max 2 used as compact tone hint)
            <textarea
              rows={2}
              value={(form.writingStyleSamples ?? []).join('\n')}
              onChange={(e) =>
                setForm({
                  ...form,
                  writingStyleSamples: e.target.value
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .slice(0, 5),
                })
              }
              placeholder="Example opener tone sentence..."
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-md bg-sky-600 px-5 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {saveMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/40 p-5">
          <h3 className="text-sm font-semibold text-slate-200">Signature & Footer Preview</h3>
          <pre className="whitespace-pre-wrap rounded border border-slate-800 bg-slate-950 p-3.5 font-sans text-xs leading-relaxed text-slate-300">
            {form.yourName || form.businessName || form.physicalAddress
              ? formatEmailFooterPreview(form)
              : 'Fill in your name, business name, and address to preview your footer.'}
          </pre>
        </div>
      </div>
      )}

      {showSources && (
      <form
        onSubmit={handleGovSubmit}
        className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6"
      >
        <div>
          <h3 className="text-sm font-semibold text-white">
            Discovery Rate Governor & Nominatim User-Agent
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Live Nominatim and Overpass requests require a real contact email in the User-Agent and
            enforce ≥ 1 s (Nominatim) and ≥ 5 s (Overpass) serial spacing.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Contact Email for User-Agent *
            <input
              type="email"
              value={govForm.nominatimContactEmail}
              onChange={(e) => setGovForm({ ...govForm, nominatimContactEmail: e.target.value })}
              placeholder="you@yourdomain.com"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Nominatim Spacing (ms, min 1000)
            <input
              type="number"
              min={1000}
              max={10000}
              value={govForm.nominatimMinIntervalMs}
              onChange={(e) =>
                setGovForm({ ...govForm, nominatimMinIntervalMs: Number(e.target.value) })
              }
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Overpass Spacing (ms, min 5000)
            <input
              type="number"
              min={5000}
              max={60000}
              value={govForm.overpassMinIntervalMs}
              onChange={(e) =>
                setGovForm({ ...govForm, overpassMinIntervalMs: Number(e.target.value) })
              }
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Overpass Primary Endpoint
            <input
              type="url"
              value={govForm.overpassEndpoint}
              onChange={(e) => setGovForm({ ...govForm, overpassEndpoint: e.target.value })}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Overpass Explicit Fallback Endpoint (optional)
            <input
              type="url"
              value={govForm.overpassFallbackEndpoint}
              onChange={(e) =>
                setGovForm({ ...govForm, overpassFallbackEndpoint: e.target.value })
              }
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saveGovMutation.isPending}
            className="rounded bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            {saveGovMutation.isPending ? 'Saving...' : 'Save Governor Settings'}
          </button>
        </div>
      </form>
      )}

      {showSources && (
      <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Local Parquet Dataset Extracts (Max 3 Cached per Source)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Register downloaded Overture Places or Foursquare OS Parquet extracts for fast DuckDB
              discovery without redundant global downloads.
            </p>
          </div>
          <button
            type="button"
            disabled={registerLocalExtractMutation.isPending}
            onClick={() => registerLocalExtractMutation.mutate()}
            className="rounded bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            Register Local Parquet File
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <select
            value={extractForm.sourceCode}
            onChange={(e) =>
              setExtractForm({
                ...extractForm,
                sourceCode: e.target.value as 'overture' | 'foursquare_os',
                licenceMetadata:
                  e.target.value === 'overture' ? 'CDLA-Permissive-2.0' : 'Apache-2.0',
              })
            }
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="overture">Overture Maps Places</option>
            <option value="foursquare_os">Foursquare OS Places</option>
          </select>
          <input
            type="text"
            placeholder="Release (e.g. 2026-11-18.0)"
            value={extractForm.releaseVersion}
            onChange={(e) => setExtractForm({ ...extractForm, releaseVersion: e.target.value })}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            placeholder="Region (e.g. IN, US-TX)"
            value={extractForm.regionKey}
            onChange={(e) => setExtractForm({ ...extractForm, regionKey: e.target.value })}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            placeholder="Licence Metadata"
            value={extractForm.licenceMetadata}
            onChange={(e) => setExtractForm({ ...extractForm, licenceMetadata: e.target.value })}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
        </div>

        {extracts.length === 0 ? (
          <p className="text-xs text-slate-500">No local Parquet extracts registered yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Region</th>
                  <th className="py-2 pr-3">Release</th>
                  <th className="py-2 pr-3">Licence</th>
                  <th className="py-2 pr-3">Size</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {extracts.map((ex) => (
                  <tr key={ex.id}>
                    <td className="py-2 pr-3 font-mono">{ex.sourceCode}</td>
                    <td className="py-2 pr-3">{ex.regionKey}</td>
                    <td className="py-2 pr-3 font-mono">{ex.releaseVersion}</td>
                    <td className="py-2 pr-3">{ex.licenceMetadata}</td>
                    <td className="py-2 pr-3">{Math.round(ex.fileSizeBytes / 1024)} KB</td>
                    <td className="py-2">
                      <StatusBadge label={ex.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {showLegacySubPanels && (
        <>
          <OutreachIntegrationsPanel />
          <DailyLeadDropSettingsPanel />
          <BackupRetentionPanel />
        </>
      )}
    </div>
  );
}
