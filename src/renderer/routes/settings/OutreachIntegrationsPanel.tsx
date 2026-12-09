import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ErrorBanner, SuccessBanner } from '../../components/FeedbackBanner';

export type IntegrationsSectionFilter = 'all' | 'ai' | 'gmail' | 'rules' | 'psi';

export function OutreachIntegrationsPanel({
  section = 'all',
}: {
  section?: IntegrationsSectionFilter;
} = {}) {
  const showAi = section === 'all' || section === 'ai';
  const showGmail = section === 'all' || section === 'gmail';
  const showRules = section === 'all' || section === 'rules';
  const showPsi = section === 'all' || section === 'psi';
  const queryClient = useQueryClient();

  const aiQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => window.buddy.ai.getStatus(),
  });
  const gmailQuery = useQuery({
    queryKey: ['gmail-status'],
    queryFn: () => window.buddy.gmail.getStatus(),
  });

  const gmailReadonlyQuery = useQuery({
    queryKey: ['gmail-readonly-optin'],
    queryFn: () => window.buddy.gmail.getReadonlyOptIn(),
  });

  const gmailReadonlyMutation = useMutation({
    mutationFn: (enabled: boolean) => window.buddy.gmail.setReadonlyOptIn({ enabled }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['gmail-readonly-optin'] });
      setBanner({
        kind: 'success',
        text: res.enabled
          ? 'Optional gmail.readonly reply polling scope will be requested on next Gmail Connect / Reconnect.'
          : 'Reverted to minimal send-only gmail.send permission (off by default).',
      });
    },
  });
  const limitsQuery = useQuery({
    queryKey: ['outreach-limits'],
    queryFn: () => window.buddy.outreach.getLimits(),
  });
  const ollamaQuery = useQuery({
    queryKey: ['ollama-status'],
    queryFn: () => window.buddy.ai.getOllamaStatus(),
  });
  const groqQuery = useQuery({
    queryKey: ['groq-status'],
    queryFn: () => window.buddy.ai.getGroqStatus(),
  });
  const psiSettingsQuery = useQuery({
    queryKey: ['psi-settings'],
    queryFn: () => window.buddy.research.getPsiSettings(),
  });

  const [provider, setProvider] = useState<'gemini' | 'groq' | 'ollama' | 'template_only'>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash-lite');
  const [apiKeyInput, setApiKeyInput] = useState('');

  const [groqEnabled, setGroqEnabled] = useState(false);
  const [groqModel, setGroqModel] = useState('llama-3.3-70b-versatile');
  const [groqApiKeyInput, setGroqApiKeyInput] = useState('');

  const [ollamaEnabled, setOllamaEnabled] = useState(false);
  const [ollamaEndpoint, setOllamaEndpoint] = useState('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState('qwen3:1.7b');

  const [psiApiKeyInput, setPsiApiKeyInput] = useState('');
  const [psiAutoRun, setPsiAutoRun] = useState(false);

  const [clientId, setClientId] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');

  const [dailySendCap, setDailySendCap] = useState(20);
  const [minSendIntervalSeconds, setMinSendIntervalSeconds] = useState(120);
  const [countriesInput, setCountriesInput] = useState('IN');

  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (aiQuery.data) {
      setProvider(aiQuery.data.provider);
      setModel(aiQuery.data.model);
    }
  }, [aiQuery.data]);

  useEffect(() => {
    if (gmailQuery.data) {
      setClientId(gmailQuery.data.clientId);
    }
  }, [gmailQuery.data]);

  useEffect(() => {
    if (limitsQuery.data) {
      setDailySendCap(limitsQuery.data.dailySendCap);
      setMinSendIntervalSeconds(limitsQuery.data.minSendIntervalSeconds);
      setCountriesInput(limitsQuery.data.allowedCountries.join(', '));
    }
  }, [limitsQuery.data]);

  useEffect(() => {
    if (ollamaQuery.data) {
      setOllamaEnabled(ollamaQuery.data.enabled);
      setOllamaEndpoint(ollamaQuery.data.endpoint);
      setOllamaModel(ollamaQuery.data.model);
    }
  }, [ollamaQuery.data]);

  useEffect(() => {
    if (groqQuery.data) {
      setGroqEnabled(groqQuery.data.enabled);
      setGroqModel(groqQuery.data.model);
    }
  }, [groqQuery.data]);

  useEffect(() => {
    if (psiSettingsQuery.data) {
      setPsiAutoRun(psiSettingsQuery.data.autoRunOnOfficialSite);
    }
  }, [psiSettingsQuery.data]);

  const saveOllamaMutation = useMutation({
    mutationFn: () =>
      window.buddy.ai.updateOllamaSettings({
        enabled: ollamaEnabled,
        endpoint: ollamaEndpoint.trim() || 'http://127.0.0.1:11434',
        model: ollamaModel.trim() || 'qwen3:1.7b',
      }),
    onSuccess: (status) => {
      setBanner({
        kind: 'success',
        text: `Local Ollama settings saved (${status.enabled ? 'Opted In' : 'Disabled'}, model: ${status.model}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['ollama-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save Ollama settings',
      });
    },
  });

  const testOllamaMutation = useMutation({
    mutationFn: () => window.buddy.ai.testOllamaConnection(),
    onSuccess: (status) => {
      setBanner({
        kind: status.lastTestStatus === 'ok' ? 'success' : 'error',
        text: status.lastTestMessage ?? 'Ollama connection check finished.',
      });
      void queryClient.invalidateQueries({ queryKey: ['ollama-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Ollama connection check failed',
      });
    },
  });

  const savePsiSettingsMutation = useMutation({
    mutationFn: (clearApiKey: boolean) =>
      window.buddy.research.updatePsiSettings({
        ...(clearApiKey
          ? { clearApiKey: true }
          : psiApiKeyInput.trim()
            ? { apiKey: psiApiKeyInput.trim() }
            : {}),
        autoRunOnOfficialSite: psiAutoRun,
      }),
    onSuccess: () => {
      setPsiApiKeyInput('');
      setBanner({ kind: 'success', text: 'PageSpeed Insights settings saved.' });
      void queryClient.invalidateQueries({ queryKey: ['psi-settings'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save PSI settings',
      });
    },
  });

  const saveAiMutation = useMutation({
    mutationFn: (clearKey: boolean) =>
      window.buddy.ai.updateSettings({
        provider,
        model: model.trim() || 'gemini-2.5-flash-lite',
        ...(clearKey
          ? { clearApiKey: true }
          : apiKeyInput.trim()
            ? { apiKey: apiKeyInput.trim() }
            : {}),
      }),
    onSuccess: (status) => {
      setApiKeyInput('');
      setBanner({
        kind: 'success',
        text: `AI settings saved (${
          status.provider === 'gemini'
            ? `Gemini: ${status.model}`
            : status.provider === 'groq'
              ? 'Groq Primary Cloud'
              : status.provider === 'ollama'
                ? 'Local Ollama'
                : 'Template Only'
        }).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['ai-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update AI settings',
      });
    },
  });

  const saveGroqMutation = useMutation({
    mutationFn: (clearConfiguration: boolean) =>
      window.buddy.ai.updateGroqSettings({
        enabled: clearConfiguration ? false : groqEnabled,
        model: groqModel.trim() || 'llama-3.3-70b-versatile',
        ...(clearConfiguration
          ? { clearApiKey: true }
          : groqApiKeyInput.trim()
            ? { apiKey: groqApiKeyInput.trim() }
            : {}),
      }),
    onSuccess: (status) => {
      setGroqApiKeyInput('');
      setGroqEnabled(status.enabled);
      setGroqModel(status.model);
      setBanner({
        kind: 'success',
        text: status.hasApiKey
          ? `Groq settings saved (${status.enabled ? 'Enabled' : 'Disabled'}, model: ${status.model}).`
          : 'Groq configuration cleared cleanly.',
      });
      void queryClient.invalidateQueries({ queryKey: ['groq-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save Groq settings',
      });
    },
  });

  const testGroqMutation = useMutation({
    mutationFn: () => window.buddy.ai.testGroqConnection(),
    onSuccess: (status) => {
      setBanner({
        kind: status.lastTestStatus === 'ok' ? 'success' : 'error',
        text: status.lastTestMessage ?? 'Groq connection check finished.',
      });
      void queryClient.invalidateQueries({ queryKey: ['groq-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Groq connection test failed',
      });
    },
  });

  const testAiMutation = useMutation({
    mutationFn: () => window.buddy.ai.testConnection(),
    onSuccess: (status) => {
      setBanner({
        kind: status.lastTestStatus === 'ok' ? 'success' : 'error',
        text: status.lastTestMessage ?? 'AI connection test finished.',
      });
      void queryClient.invalidateQueries({ queryKey: ['ai-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'AI connection test failed',
      });
    },
  });

  const connectGmailMutation = useMutation({
    mutationFn: () =>
      window.buddy.gmail.connect({
        clientId: clientId.trim(),
        ...(clientSecretInput.trim() ? { clientSecret: clientSecretInput.trim() } : {}),
      }),
    onSuccess: () => {
      setClientSecretInput('');
      setBanner({
        kind: 'success',
        text: 'Gmail connected cleanly with send-only permission.',
      });
      void queryClient.invalidateQueries({ queryKey: ['gmail-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gmail authorization failed',
      });
      void queryClient.invalidateQueries({ queryKey: ['gmail-status'] });
    },
  });

  const disconnectGmailMutation = useMutation({
    mutationFn: () => window.buddy.gmail.disconnect(),
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Gmail disconnected and tokens removed.' });
      void queryClient.invalidateQueries({ queryKey: ['gmail-status'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect Gmail',
      });
    },
  });

  const saveLimitsMutation = useMutation({
    mutationFn: () => {
      const parsedCountries = countriesInput
        .split(/[,\s]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      return window.buddy.outreach.updateLimits({
        dailySendCap,
        minSendIntervalSeconds,
        allowedCountries: parsedCountries.length > 0 ? parsedCountries : ['IN'],
      });
    },
    onSuccess: () => {
      setBanner({ kind: 'success', text: 'Outreach safety limits saved.' });
      void queryClient.invalidateQueries({ queryKey: ['outreach-limits'] });
    },
    onError: (err) => {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save outreach limits',
      });
    },
  });

  const ai = aiQuery.data;
  const gmail = gmailQuery.data;

  const handleSaveAi = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBanner(null);
    saveAiMutation.mutate(false);
  };

  const handleConnectGmail = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBanner(null);
    connectGmailMutation.mutate();
  };

  const handleSaveLimits = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBanner(null);
    saveLimitsMutation.mutate();
  };

  return (
    <div className="space-y-6">
      {banner?.kind === 'success' && (
        <SuccessBanner message={banner.text} onDismiss={() => setBanner(null)} />
      )}
      {banner?.kind === 'error' && (
        <ErrorBanner title="Integration Error" message={banner.text} onDismiss={() => setBanner(null)} />
      )}

      {/* Cloud AI (Google Gemini) + Deterministic Fallback */}
      {showAi && (
      <form
        onSubmit={handleSaveAi}
        className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">AI Outreach Drafting (Gemini + Template Fallback)</h3>
            <p className="mt-1 text-xs text-slate-400">
              API key is encrypted using Windows DPAPI (Electron safeStorage) inside the Main process only.
            </p>
          </div>
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
            {ai?.hasApiKey ? 'Key Stored Encrypted ✓' : 'No Key Stored'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Drafting Mode
            <select
              value={provider}
              onChange={(e) =>
                setProvider(e.target.value as 'gemini' | 'groq' | 'ollama' | 'template_only')
              }
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="gemini">Google Gemini Primary (+ Groq / Ollama Fallback)</option>
              <option value="groq">Groq Cloud (OpenAI-Compatible)</option>
              <option value="ollama">Local Ollama Qwen3 (Opt-In)</option>
              <option value="template_only">Deterministic Template Only</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Gemini Model
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini-2.5-flash-lite"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Gemini API Key (leave blank to keep existing)
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={ai?.hasApiKey ? '•••••••••••• (stored)' : 'AIza...'}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-400">
            Last test:{' '}
            <span className="text-slate-200">{ai?.lastTestMessage ?? 'Not tested yet'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ai?.hasApiKey && (
              <button
                type="button"
                disabled={saveAiMutation.isPending}
                onClick={() => saveAiMutation.mutate(true)}
                className="rounded border border-rose-700/60 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
              >
                Clear API Key
              </button>
            )}
            <button
              type="button"
              disabled={testAiMutation.isPending || !ai?.hasApiKey}
              onClick={() => testAiMutation.mutate()}
              className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              {testAiMutation.isPending ? 'Testing...' : 'Test AI Connection'}
            </button>
            <button
              type="submit"
              disabled={saveAiMutation.isPending}
              className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              {saveAiMutation.isPending ? 'Saving...' : 'Save AI Settings'}
            </button>
          </div>
        </div>
      </form>
      )}

      {/* Secondary Cloud AI (Groq OpenAI-Compatible Fallback) */}
      {showAi && (
      <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Groq Cloud AI (Secondary Fallback Provider)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Used automatically when Gemini hits rate limits, quota exhaustion, timeouts, or temporary errors (Priority: Gemini &rarr; Groq &rarr; Optional Ollama &rarr; Template). API key stored via Windows DPAPI safeStorage in Main process only.
            </p>
          </div>
          <span
            className={`rounded px-2.5 py-1 font-mono text-[11px] ${
              groqQuery.data?.hasApiKey
                ? 'bg-emerald-900/50 text-emerald-200'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            {groqQuery.data?.hasApiKey ? 'Configured (Encrypted ✓)' : 'Not Configured'}
          </span>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={groqEnabled}
            onChange={(e) => setGroqEnabled(e.target.checked)}
          />
          Enable Groq as secondary cloud fallback provider
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Supported Groq Model ID
            <select
              value={
                (groqQuery.data?.supportedModels ?? []).includes(groqModel)
                  ? groqModel
                  : '__custom__'
              }
              onChange={(e) => {
                if (e.target.value !== '__custom__') {
                  setGroqModel(e.target.value);
                }
              }}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              {(
                groqQuery.data?.supportedModels ?? [
                  'llama-3.3-70b-versatile',
                  'llama-3.1-8b-instant',
                  'meta-llama/llama-4-scout-17b-16e-instruct',
                  'qwen/qwen3-32b',
                ]
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              <option value="__custom__">Custom Model ID</option>
            </select>
            <input
              type="text"
              value={groqModel}
              onChange={(e) => setGroqModel(e.target.value)}
              placeholder="llama-3.3-70b-versatile"
              className="mt-1 rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Groq API Key (leave blank to preserve stored key)
            <input
              type="password"
              value={groqApiKeyInput}
              onChange={(e) => setGroqApiKeyInput(e.target.value)}
              placeholder={groqQuery.data?.hasApiKey ? '•••••••••••• (configured)' : 'gsk_...'}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-400">
            Last test:{' '}
            <span
              className={
                groqQuery.data?.lastTestStatus === 'error' ? 'text-rose-300' : 'text-slate-200'
              }
            >
              {groqQuery.data?.lastTestMessage ?? 'Not tested yet'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(groqQuery.data?.hasApiKey || groqQuery.data?.enabled) && (
              <button
                type="button"
                disabled={saveGroqMutation.isPending}
                onClick={() => saveGroqMutation.mutate(true)}
                className="rounded border border-rose-700/60 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
              >
                Clear Configuration
              </button>
            )}
            <button
              type="button"
              disabled={testGroqMutation.isPending || !groqQuery.data?.hasApiKey}
              onClick={() => testGroqMutation.mutate()}
              className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              {testGroqMutation.isPending ? 'Testing...' : 'Test Groq Connection'}
            </button>
            <button
              type="button"
              disabled={saveGroqMutation.isPending}
              onClick={() => saveGroqMutation.mutate(false)}
              className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              {saveGroqMutation.isPending ? 'Saving...' : 'Save Groq Settings'}
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Gmail Send-Only Integration */}
      {showGmail && (
      <form
        onSubmit={handleConnectGmail}
        className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Gmail Sending Integration (Send-Only PKCE OAuth)</h3>
            <p className="mt-1 text-xs text-slate-400">
              Requests strictly https://www.googleapis.com/auth/gmail.send via loopback 127.0.0.1 system browser sign-in.
            </p>
          </div>
          <span
            className={`rounded px-2.5 py-1 font-mono text-[11px] ${
              gmail?.connected
                ? 'bg-emerald-900/50 text-emerald-200'
                : 'bg-slate-800 text-amber-300'
            }`}
          >
            {gmail?.connected ? 'Connected (gmail.send)' : 'Not Connected'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Google OAuth Desktop Client ID *
            <input
              type="text"
              required
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="1234567890-abc.apps.googleusercontent.com"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            OAuth Client Secret (if configured by Google Cloud project)
            <input
              type="password"
              value={clientSecretInput}
              onChange={(e) => setClientSecretInput(e.target.value)}
              placeholder={gmail?.hasClientSecret ? '•••••••• (stored)' : 'Optional for PKCE Desktop'}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {gmail?.lastError
              ? `Last error: ${gmail.lastError}`
              : `Sender address from Profile: ${gmail?.senderEmail ?? 'Set reply contact email above'}`}
          </span>
          <div className="flex items-center gap-2">
            {gmail?.connected && (
              <button
                type="button"
                disabled={disconnectGmailMutation.isPending}
                onClick={() => disconnectGmailMutation.mutate()}
                className="rounded border border-rose-700/60 px-3.5 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
              >
                Disconnect Gmail
              </button>
            )}
            <button
              type="submit"
              disabled={connectGmailMutation.isPending}
              className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              {connectGmailMutation.isPending
                ? 'Waiting for Browser Sign-In...'
                : gmail?.connected
                  ? 'Reconnect Gmail'
                  : 'Connect Gmail'}
            </button>
          </div>
        </div>

        <label className="flex items-start gap-2 rounded border border-slate-800 bg-slate-950/70 p-3 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={gmailReadonlyQuery.data?.enabled ?? false}
            disabled={gmailReadonlyMutation.isPending}
            onChange={(e) => gmailReadonlyMutation.mutate(e.target.checked)}
          />
          <span>
            <strong className="text-slate-100">Optional:</strong> Request{' '}
            <code>gmail.readonly</code> permission on next Connect/Reconnect to detect replies automatically.
            Off by default — minimal <code>gmail.send</code> permission is enough for all outreach sending.
          </span>
        </label>
      </form>
      )}

      {/* Outreach Sending Guardrails */}
      {showRules && (
      <form
        onSubmit={handleSaveLimits}
        className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6"
      >
        <div>
          <h3 className="text-sm font-semibold text-white">Outreach Country Allowlist & Sending Guardrails</h3>
          <p className="mt-1 text-xs text-slate-400">
            Businesses with unknown or non-allowlisted country codes are blocked cleanly before send. Phase 6b hard cap: 20 emails/day (+5/week scaling deferred until compliant bounce/complaint telemetry exists without gmail.readonly).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Daily Send Cap (max 20)
            <input
              type="number"
              min={1}
              max={20}
              value={dailySendCap}
              onChange={(e) => setDailySendCap(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Minimum Spacing Between Sends (seconds, min 120)
            <input
              type="number"
              min={120}
              max={3600}
              value={minSendIntervalSeconds}
              onChange={(e) => setMinSendIntervalSeconds(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Allowed ISO Country Codes (comma-separated)
            <input
              type="text"
              value={countriesInput}
              onChange={(e) => setCountriesInput(e.target.value)}
              placeholder="IN, US, GB, CA, AU, DE"
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              const existing = countriesInput
                .split(/[,\s]+/)
                .map((c) => c.trim().toUpperCase())
                .filter(Boolean);
              const merged = Array.from(
                new Set([...existing, 'IN', 'US', 'GB', 'CA', 'AU', 'DE', 'FR', 'AE', 'SG']),
              );
              setCountriesInput(merged.join(', '));
            }}
            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
          >
            + Allow Common International Markets (US, GB, CA, AU, DE, FR, AE, SG)
          </button>
          <button
            type="submit"
            disabled={saveLimitsMutation.isPending}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            {saveLimitsMutation.isPending ? 'Saving...' : 'Save Outreach Guardrails'}
          </button>
        </div>
      </form>
      )}

      {/* Local Ollama Opt-In Settings */}
      {showAi && (
      <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Local Private AI — Ollama (Explicit Opt-In, Never Auto-Installed)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Loopback HTTP only (127.0.0.1 / localhost). Enforces &ge; 3,072 MB free RAM before & during inference, serial execution, and never runs alongside DuckDB or hidden rendering.
            </p>
          </div>
          <span
            className={`rounded px-2.5 py-1 font-mono text-[11px] ${
              ollamaQuery.data?.resourceReady
                ? 'bg-emerald-900/50 text-emerald-200'
                : 'bg-slate-800 text-amber-300'
            }`}
          >
            {ollamaQuery.data?.resourceReady
              ? `Resources Ready (${ollamaQuery.data.resourceReason})`
              : ollamaQuery.data?.resourceReason ?? 'Checking RAM...'}
          </span>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={ollamaEnabled}
            onChange={(e) => setOllamaEnabled(e.target.checked)}
          />
          Enable Local Ollama provider (manual user setup required: run <code>ollama pull qwen3:1.7b</code>)
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Loopback Endpoint (127.0.0.1 / localhost only)
            <input
              type="text"
              value={ollamaEndpoint}
              onChange={(e) => setOllamaEndpoint(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Model Name (recommended: qwen3:1.7b)
            <input
              type="text"
              value={ollamaModel}
              onChange={(e) => setOllamaModel(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {ollamaQuery.data?.lastTestMessage ?? 'Local Ollama server not tested yet.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testOllamaMutation.isPending}
              onClick={() => testOllamaMutation.mutate()}
              className="rounded border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              {testOllamaMutation.isPending ? 'Testing...' : 'Test Ollama Server'}
            </button>
            <button
              type="button"
              disabled={saveOllamaMutation.isPending}
              onClick={() => saveOllamaMutation.mutate()}
              className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              {saveOllamaMutation.isPending ? 'Saving...' : 'Save Ollama Settings'}
            </button>
          </div>
        </div>

        {!ollamaQuery.data?.modelAvailable && (
          <div className="rounded border border-slate-800 bg-slate-950/70 p-3 text-[11px] text-slate-300">
            <div className="font-semibold text-slate-200">Optional Local Ollama Setup Instructions:</div>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-slate-400">
              <li>Install Ollama separately from ollama.com (never auto-installed by My Buddy AI).</li>
              <li>Pull the recommended model: <code>ollama pull qwen3:1.7b</code></li>
              <li>Set <code>OLLAMA_NUM_PARALLEL=1</code> on your local Ollama service environment.</li>
              <li>Enable the opt-in checkbox above and click <strong>Test Ollama Server</strong>.</li>
            </ol>
          </div>
        )}
      </div>
      )}

      {/* Google PageSpeed Insights Optional Settings */}
      {showPsi && (
      <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              PageSpeed Insights API (Optional Mobile Speed Observation)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              API key stored encrypted via DPAPI safeStorage and strictly redacted from logs. Cached 30 days per domain.
            </p>
          </div>
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-[11px] text-slate-300">
            {psiSettingsQuery.data?.hasApiKey ? 'PSI Key Stored Encrypted ✓' : 'No PSI Key (Unauthenticated quota)'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Optional Google PSI API Key
            <input
              type="password"
              value={psiApiKeyInput}
              onChange={(e) => setPsiApiKeyInput(e.target.value)}
              placeholder={psiSettingsQuery.data?.hasApiKey ? '•••••••• (stored)' : 'Optional AIza...'}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="mt-5 flex items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={psiAutoRun}
              onChange={(e) => setPsiAutoRun(e.target.checked)}
            />
            Allow automatic PSI checks during manual verification workflow
          </label>
        </div>

        <div className="flex items-center justify-end gap-2">
          {psiSettingsQuery.data?.hasApiKey && (
            <button
              type="button"
              disabled={savePsiSettingsMutation.isPending}
              onClick={() => savePsiSettingsMutation.mutate(true)}
              className="rounded border border-rose-700/60 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-950/40"
            >
              Clear PSI Key
            </button>
          )}
          <button
            type="button"
            disabled={savePsiSettingsMutation.isPending}
            onClick={() => savePsiSettingsMutation.mutate(false)}
            className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            {savePsiSettingsMutation.isPending ? 'Saving...' : 'Save PSI Settings'}
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
