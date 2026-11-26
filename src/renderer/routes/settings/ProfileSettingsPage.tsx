import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { formatEmailFooterPreview } from '../../../core/settings/profile-rules';
import { ProfileSettingsSchema, type ProfileSettings } from '../../../shared/schemas';
import { ErrorBanner, LoadingState, SuccessBanner } from '../../components/FeedbackBanner';

const EMPTY_PROFILE: ProfileSettings = {
  yourName: '',
  businessName: '',
  physicalAddress: '',
  phone: '',
  email: '',
  emailSignature: '',
};

export function ProfileSettingsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ProfileSettings>(EMPTY_PROFILE);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const profileQuery = useQuery({
    queryKey: ['profile-settings'],
    queryFn: () => window.buddy.settings.getProfile(),
  });

  useEffect(() => {
    if (profileQuery.data) {
      setForm(profileQuery.data);
    }
  }, [profileQuery.data]);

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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBanner(null);
    saveMutation.mutate(form);
  };

  if (profileQuery.isLoading) {
    return <LoadingState label="Loading profile settings..." />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Profile & Email Signature</h2>
        <p className="mt-1 text-xs text-slate-400">
          Identity and physical business address used in future outreach footers. Never store
          passwords or API keys here.
        </p>
      </div>

      {profileQuery.isError && (
        <ErrorBanner
          title="Could not load profile"
          message={
            profileQuery.error instanceof Error ? profileQuery.error.message : 'Unknown error'
          }
        />
      )}
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner
          title="Validation / Save Error"
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6 lg:col-span-2"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Your Name *
              <input
                type="text"
                required
                value={form.yourName}
                onChange={(e) => setForm({ ...form, yourName: e.target.value })}
                placeholder="e.g. Dhivith Kumar"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Business Name *
              <input
                type="text"
                required
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                placeholder="e.g. My Buddy Digital"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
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
              placeholder="Street, City, State, Postal Code, Country"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Phone Number (optional)
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+91 98765 43210"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-slate-300">
              Reply Contact Email (optional)
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="hello@example.com"
                className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Email Signature
            <textarea
              rows={4}
              value={form.emailSignature}
              onChange={(e) => setForm({ ...form, emailSignature: e.target.value })}
              placeholder="Best regards,&#10;Your Name"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </label>

          <div className="flex justify-end pt-2">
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
          <p className="text-xs text-slate-400">
            Used for compliance footers in Phase 5 outreach drafts.
          </p>
          <pre className="whitespace-pre-wrap rounded border border-slate-800 bg-slate-950 p-3.5 font-sans text-xs leading-relaxed text-slate-300">
            {form.yourName || form.businessName || form.physicalAddress
              ? formatEmailFooterPreview(form)
              : 'Fill in your name, business name, and address to preview your footer.'}
          </pre>
        </div>
      </div>
    </div>
  );
}
