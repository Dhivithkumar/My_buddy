import {
  buildCountryPolicyAuditDiff,
  DEFAULT_COUNTRY_COMPLIANCE_POLICY,
  normalizeCountryCompliancePolicy,
  type CountryCompliancePolicy,
} from '../../core/compliance/countries';
import { nowIsoUtc } from '../../core/ids';
import {
  ProfileSettingsSchema,
  type ProfileSettings,
  type ProfileSettingsInput,
} from '../../shared/schemas';
import type { DailyLeadDropConfigDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';
import { invalidateAllQueuedScheduledSends } from './scheduled-invalidation';

const PROFILE_SETTING_KEY = 'profile';
const AI_META_SETTING_KEY = 'ai_provider_meta';
const GROQ_SETTING_KEY = 'groq_settings';
const OLLAMA_SETTING_KEY = 'ollama_settings';
const PSI_META_SETTING_KEY = 'psi_settings_meta';
const OUTREACH_LIMITS_SETTING_KEY = 'outreach_limits';
const GMAIL_META_SETTING_KEY = 'gmail_meta';
const COUNTRY_POLICY_SETTING_KEY = 'country_compliance_policy';
const DAILY_LEAD_DROP_SETTING_KEY = 'daily_lead_drop_config';
export const PHASE6B_MAX_DAILY_SEND_CAP = 20;

export interface StoredOllamaSettings {
  enabled: boolean;
  endpoint: string;
  model: string;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface StoredPsiSettingsMeta {
  autoRunOnOfficialSite: boolean;
}

export interface StoredAiSettingsMeta {
  provider: 'gemini' | 'groq' | 'ollama' | 'template_only';
  model: string;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface StoredGroqSettings {
  enabled: boolean;
  model: string;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface StoredOutreachLimitsConfig {
  dailySendCap: number;
  minSendIntervalSeconds: number;
  allowedCountries: string[];
}

export interface StoredGmailMeta {
  connected: boolean;
  clientId: string;
  senderEmail: string | null;
  scope: string | null;
  needsReauth: boolean;
  lastError: string | null;
}

interface SettingRow {
  key: string;
  value_json: string;
  updated_at: string;
}

export class SettingRepository {
  constructor(private readonly db: SqliteDatabase) { }

  getProfile(): ProfileSettings | null {
    const row = this.db
      .prepare<[string], SettingRow>('SELECT * FROM setting WHERE key = ?')
      .get(PROFILE_SETTING_KEY);
    if (!row) {
      return null;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(row.value_json);
    } catch {
      throw new Error('Stored profile settings contain malformed JSON');
    }

    const result = ProfileSettingsSchema.safeParse(parsedJson);
    if (!result.success) {
      throw new Error('Stored profile settings do not match the expected schema');
    }
    return result.data;
  }

  updateProfile(input: ProfileSettingsInput): ProfileSettings {
    const validated = ProfileSettingsSchema.parse(input);
    const now = nowIsoUtc();
    const valueJson = JSON.stringify(validated);

    this.db
      .prepare(
        `INSERT INTO setting (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(PROFILE_SETTING_KEY, valueJson, now);

    return validated;
  }

  private getJsonSetting<T>(key: string): T | null {
    const row = this.db
      .prepare<[string], SettingRow>('SELECT * FROM setting WHERE key = ?')
      .get(key);
    if (!row) {
      return null;
    }
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  private setJsonSetting(key: string, value: unknown): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO setting (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), now);
  }

  getAiSettingsMeta(): StoredAiSettingsMeta {
    const stored = this.getJsonSetting<Partial<StoredAiSettingsMeta>>(AI_META_SETTING_KEY);
    const provider =
      stored?.provider === 'template_only'
        ? 'template_only'
        : stored?.provider === 'ollama'
          ? 'ollama'
          : stored?.provider === 'groq'
            ? 'groq'
            : 'gemini';
    return {
      provider,
      model:
        typeof stored?.model === 'string' && stored.model.trim()
          ? stored.model.trim()
          : 'gemini-2.5-flash-lite',
      lastTestStatus:
        stored?.lastTestStatus === 'ok' || stored?.lastTestStatus === 'error'
          ? stored.lastTestStatus
          : 'untested',
      lastTestMessage: stored?.lastTestMessage ?? null,
      lastTestedAt: stored?.lastTestedAt ?? null,
    };
  }

  updateAiSettingsMeta(meta: Partial<StoredAiSettingsMeta>): StoredAiSettingsMeta {
    const current = this.getAiSettingsMeta();
    const next: StoredAiSettingsMeta = {
      ...current,
      ...meta,
    };
    this.setJsonSetting(AI_META_SETTING_KEY, next);
    return next;
  }

  getGroqSettings(): StoredGroqSettings {
    const stored = this.getJsonSetting<Partial<StoredGroqSettings>>(GROQ_SETTING_KEY);
    return {
      enabled: Boolean(stored?.enabled),
      model:
        typeof stored?.model === 'string' && stored.model.trim()
          ? stored.model.trim()
          : 'llama-3.3-70b-versatile',
      lastTestStatus:
        stored?.lastTestStatus === 'ok' || stored?.lastTestStatus === 'error'
          ? stored.lastTestStatus
          : 'untested',
      lastTestMessage: typeof stored?.lastTestMessage === 'string' ? stored.lastTestMessage : null,
      lastTestedAt: typeof stored?.lastTestedAt === 'string' ? stored.lastTestedAt : null,
    };
  }

  updateGroqSettings(patch: Partial<StoredGroqSettings>): StoredGroqSettings {
    const current = this.getGroqSettings();
    const next: StoredGroqSettings = {
      ...current,
      ...patch,
    };
    this.setJsonSetting(GROQ_SETTING_KEY, next);
    return next;
  }

  getOllamaSettings(): StoredOllamaSettings {
    const stored = this.getJsonSetting<Partial<StoredOllamaSettings>>(OLLAMA_SETTING_KEY);
    return {
      enabled: Boolean(stored?.enabled),
      endpoint:
        typeof stored?.endpoint === 'string' && stored.endpoint.trim()
          ? stored.endpoint.trim()
          : 'http://127.0.0.1:11434',
      model:
        typeof stored?.model === 'string' && stored.model.trim()
          ? stored.model.trim()
          : 'qwen3:1.7b',
      lastTestStatus:
        stored?.lastTestStatus === 'ok' || stored?.lastTestStatus === 'error'
          ? stored.lastTestStatus
          : 'untested',
      lastTestMessage: typeof stored?.lastTestMessage === 'string' ? stored.lastTestMessage : null,
      lastTestedAt: typeof stored?.lastTestedAt === 'string' ? stored.lastTestedAt : null,
    };
  }

  updateOllamaSettings(patch: Partial<StoredOllamaSettings>): StoredOllamaSettings {
    const current = this.getOllamaSettings();
    const next: StoredOllamaSettings = {
      ...current,
      ...patch,
    };
    this.setJsonSetting(OLLAMA_SETTING_KEY, next);
    return next;
  }

  getPsiSettingsMeta(): StoredPsiSettingsMeta {
    const stored = this.getJsonSetting<Partial<StoredPsiSettingsMeta>>(PSI_META_SETTING_KEY);
    return {
      autoRunOnOfficialSite: Boolean(stored?.autoRunOnOfficialSite),
    };
  }

  updatePsiSettingsMeta(patch: Partial<StoredPsiSettingsMeta>): StoredPsiSettingsMeta {
    const current = this.getPsiSettingsMeta();
    const next: StoredPsiSettingsMeta = {
      ...current,
      ...patch,
    };
    this.setJsonSetting(PSI_META_SETTING_KEY, next);
    return next;
  }

  getOutreachLimitsConfig(): StoredOutreachLimitsConfig {
    const stored = this.getJsonSetting<Partial<StoredOutreachLimitsConfig>>(
      OUTREACH_LIMITS_SETTING_KEY,
    );
    const allowed = Array.isArray(stored?.allowedCountries)
      ? stored.allowedCountries
        .filter((c): c is string => typeof c === 'string' && /^[A-Za-z]{2}$/.test(c.trim()))
        .map((c) => c.trim().toUpperCase())
      : ['IN'];

    return {
      dailySendCap:
        typeof stored?.dailySendCap === 'number' && stored.dailySendCap >= 1
          ? Math.min(PHASE6B_MAX_DAILY_SEND_CAP, Math.floor(stored.dailySendCap))
          : PHASE6B_MAX_DAILY_SEND_CAP,
      minSendIntervalSeconds:
        typeof stored?.minSendIntervalSeconds === 'number' && stored.minSendIntervalSeconds >= 120
          ? Math.min(3600, Math.floor(stored.minSendIntervalSeconds))
          : 120,
      allowedCountries: allowed.length > 0 ? allowed : ['IN'],
    };
  }

  updateOutreachLimitsConfig(config: StoredOutreachLimitsConfig): StoredOutreachLimitsConfig {
    const prev = this.getOutreachLimitsConfig();
    const next: StoredOutreachLimitsConfig = {
      dailySendCap: Math.max(
        1,
        Math.min(PHASE6B_MAX_DAILY_SEND_CAP, Math.floor(config.dailySendCap)),
      ),
      minSendIntervalSeconds: Math.max(120, Math.min(3600, Math.floor(config.minSendIntervalSeconds))),
      allowedCountries:
        config.allowedCountries.length > 0
          ? config.allowedCountries.map((c) => c.trim().toUpperCase())
          : ['IN'],
    };
    this.setJsonSetting(OUTREACH_LIMITS_SETTING_KEY, next);
    const prevAllowSet = new Set(prev.allowedCountries);
    const nextAllowSet = new Set(next.allowedCountries);
    const allowlistRemoved = [...prevAllowSet].some((c) => !nextAllowSet.has(c));
    if (allowlistRemoved) {
      invalidateAllQueuedScheduledSends(
        this.db,
        'Allowed outreach countries changed in Settings; re-confirm queued sends.',
      );
    }
    return next;
  }

  getCountryCompliancePolicy(): CountryCompliancePolicy {
    const stored = this.getJsonSetting<Partial<CountryCompliancePolicy>>(
      COUNTRY_POLICY_SETTING_KEY,
    );
    if (!stored) {
      return DEFAULT_COUNTRY_COMPLIANCE_POLICY;
    }
    return normalizeCountryCompliancePolicy(stored);
  }

  updateCountryCompliancePolicy(
    input: Partial<CountryCompliancePolicy>,
  ): CountryCompliancePolicy {
    const before = this.getCountryCompliancePolicy();
    const next = normalizeCountryCompliancePolicy({
      ...before,
      ...input,
      legalNoticeAcknowledgedAt: input.legalNoticeAcknowledgedAt ?? nowIsoUtc(),
    });
    const diff = buildCountryPolicyAuditDiff(before, next);
    this.setJsonSetting(COUNTRY_POLICY_SETTING_KEY, next);
    if (diff.changed) {
      new AuditRepository(this.db).record({
        actor: 'human',
        action: 'country_compliance_policy_updated',
        entity: 'setting',
        entityId: COUNTRY_POLICY_SETTING_KEY,
        before,
        after: next,
      });
      invalidateAllQueuedScheduledSends(
        this.db,
        'Country compliance policy updated in Settings; re-confirm queued sends.',
      );
    }
    return next;
  }

  getDailyLeadDropConfig(): DailyLeadDropConfigDto {
    const stored = this.getJsonSetting<Partial<DailyLeadDropConfigDto>>(
      DAILY_LEAD_DROP_SETTING_KEY,
    );
    return {
      enabled: Boolean(stored?.enabled),
      dailyQualifiedTarget:
        typeof stored?.dailyQualifiedTarget === 'number' && stored.dailyQualifiedTarget >= 5
          ? Math.min(50, Math.floor(stored.dailyQualifiedTarget))
          : 30,
      dailyDraftTarget:
        typeof stored?.dailyDraftTarget === 'number' && stored.dailyDraftTarget >= 1
          ? Math.min(20, Math.floor(stored.dailyDraftTarget))
          : 15,
      configuredExePath:
        typeof stored?.configuredExePath === 'string' ? stored.configuredExePath : null,
      lastSchedulerStatus:
        typeof stored?.lastSchedulerStatus === 'string' ? stored.lastSchedulerStatus : null,
      lastSchedulerError:
        typeof stored?.lastSchedulerError === 'string' ? stored.lastSchedulerError : null,
      lastSchedulerCheckedAt:
        typeof stored?.lastSchedulerCheckedAt === 'string' ? stored.lastSchedulerCheckedAt : null,
    };
  }

  updateDailyLeadDropConfig(patch: Partial<DailyLeadDropConfigDto>): DailyLeadDropConfigDto {
    const current = this.getDailyLeadDropConfig();
    const next: DailyLeadDropConfigDto = {
      ...current,
      ...patch,
      dailyQualifiedTarget: Math.max(
        5,
        Math.min(50, Math.floor(patch.dailyQualifiedTarget ?? current.dailyQualifiedTarget)),
      ),
      dailyDraftTarget: Math.max(
        1,
        Math.min(20, Math.floor(patch.dailyDraftTarget ?? current.dailyDraftTarget)),
      ),
    };
    this.setJsonSetting(DAILY_LEAD_DROP_SETTING_KEY, next);
    return next;
  }

  getGmailMeta(): StoredGmailMeta {
    const stored = this.getJsonSetting<Partial<StoredGmailMeta>>(GMAIL_META_SETTING_KEY);
    return {
      connected: Boolean(stored?.connected),
      clientId: typeof stored?.clientId === 'string' ? stored.clientId : '',
      senderEmail: typeof stored?.senderEmail === 'string' ? stored.senderEmail : null,
      scope: typeof stored?.scope === 'string' ? stored.scope : null,
      needsReauth: Boolean(stored?.needsReauth),
      lastError: typeof stored?.lastError === 'string' ? stored.lastError : null,
    };
  }

  updateGmailMeta(meta: Partial<StoredGmailMeta>): StoredGmailMeta {
    const current = this.getGmailMeta();
    const next: StoredGmailMeta = {
      ...current,
      ...meta,
    };
    this.setJsonSetting(GMAIL_META_SETTING_KEY, next);
    return next;
  }

  getBackupStatusMeta(): {
    lastBackupAt: string | null;
    lastBackupFile: string | null;
    lastBackupSizeBytes: number | null;
    lastError: string | null;
  } {
    const stored = this.getJsonSetting<{
      lastBackupAt?: unknown;
      lastBackupFile?: unknown;
      lastBackupSizeBytes?: unknown;
      lastError?: unknown;
    }>('backup_status');
    return {
      lastBackupAt: typeof stored?.lastBackupAt === 'string' ? stored.lastBackupAt : null,
      lastBackupFile: typeof stored?.lastBackupFile === 'string' ? stored.lastBackupFile : null,
      lastBackupSizeBytes:
        typeof stored?.lastBackupSizeBytes === 'number' ? stored.lastBackupSizeBytes : null,
      lastError: typeof stored?.lastError === 'string' ? stored.lastError : null,
    };
  }

  updateBackupStatusMeta(patch: {
    lastBackupAt?: string | null;
    lastBackupFile?: string | null;
    lastBackupSizeBytes?: number | null;
    lastError?: string | null;
  }): void {
    const current = this.getBackupStatusMeta();
    this.setJsonSetting('backup_status', {
      ...current,
      ...patch,
    });
  }

  getGlobalSendingPaused(): boolean {
    const stored = this.getJsonSetting<{ paused?: unknown }>('outreach.pause_all_sending');
    return Boolean(stored?.paused);
  }

  setGlobalSendingPaused(paused: boolean): boolean {
    this.setJsonSetting('outreach.pause_all_sending', { paused: Boolean(paused) });
    return Boolean(paused);
  }

  getGmailReadonlyOptIn(): boolean {
    const stored = this.getJsonSetting<{ enabled?: unknown }>('gmail.optional_readonly_enabled');
    return Boolean(stored?.enabled);
  }

  setGmailReadonlyOptIn(enabled: boolean): boolean {
    this.setJsonSetting('gmail.optional_readonly_enabled', { enabled: Boolean(enabled) });
    return Boolean(enabled);
  }
}
