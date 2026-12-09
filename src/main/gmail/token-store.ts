import type { SecretRepository } from '../../db/repo/secret-repo';
import { decryptSecret, encryptSecret, isSecretStorageAvailable } from '../secrets';
import type { GmailOAuthTokenSet } from './types';

const GEMINI_KEY_SECRET_NAME = 'ai_gemini_api_key';
const GROQ_KEY_SECRET_NAME = 'ai_groq_api_key';
const PSI_KEY_SECRET_NAME = 'webintel_psi_api_key';
const GMAIL_CLIENT_SECRET_NAME = 'gmail_oauth_client_secret';
const GMAIL_TOKENS_SECRET_NAME = 'gmail_oauth_tokens';

/**
 * Main-process-only DPAPI secret facade wrapping SecretRepository + Electron safeStorage.
 * Plaintext secrets never leave the Electron main process.
 */
export class MainSecretVault {
  constructor(private readonly secretRepo: SecretRepository) {}

  isAvailable(): boolean {
    return isSecretStorageAvailable();
  }

  private assertAvailable(): void {
    if (!this.isAvailable()) {
      throw new Error(
        'OS safeStorage encryption is unavailable on this host; secrets cannot be persisted safely.',
      );
    }
  }

  setGeminiApiKey(plaintextKey: string): void {
    this.assertAvailable();
    const trimmed = plaintextKey.trim();
    if (!trimmed) {
      this.secretRepo.delete(GEMINI_KEY_SECRET_NAME);
      return;
    }
    this.secretRepo.setBlob(GEMINI_KEY_SECRET_NAME, encryptSecret(trimmed));
  }

  getGeminiApiKey(): string | null {
    const stored = this.secretRepo.getBlob(GEMINI_KEY_SECRET_NAME);
    if (!stored) {
      return null;
    }
    this.assertAvailable();
    return decryptSecret(stored.blob).trim() || null;
  }

  hasGeminiApiKey(): boolean {
    return this.secretRepo.has(GEMINI_KEY_SECRET_NAME);
  }

  clearGeminiApiKey(): void {
    this.secretRepo.delete(GEMINI_KEY_SECRET_NAME);
  }

  setGroqApiKey(plaintextKey: string): void {
    this.assertAvailable();
    const trimmed = plaintextKey.trim();
    if (!trimmed) {
      this.secretRepo.delete(GROQ_KEY_SECRET_NAME);
      return;
    }
    this.secretRepo.setBlob(GROQ_KEY_SECRET_NAME, encryptSecret(trimmed));
  }

  getGroqApiKey(): string | null {
    const stored = this.secretRepo.getBlob(GROQ_KEY_SECRET_NAME);
    if (!stored) {
      return null;
    }
    this.assertAvailable();
    return decryptSecret(stored.blob).trim() || null;
  }

  hasGroqApiKey(): boolean {
    return this.secretRepo.has(GROQ_KEY_SECRET_NAME);
  }

  clearGroqApiKey(): void {
    this.secretRepo.delete(GROQ_KEY_SECRET_NAME);
  }

  setPsiApiKey(plaintextKey: string): void {
    this.assertAvailable();
    const trimmed = plaintextKey.trim();
    if (!trimmed) {
      this.secretRepo.delete(PSI_KEY_SECRET_NAME);
      return;
    }
    this.secretRepo.setBlob(PSI_KEY_SECRET_NAME, encryptSecret(trimmed));
  }

  getPsiApiKey(): string | null {
    const stored = this.secretRepo.getBlob(PSI_KEY_SECRET_NAME);
    if (!stored) {
      return null;
    }
    this.assertAvailable();
    return decryptSecret(stored.blob).trim() || null;
  }

  hasPsiApiKey(): boolean {
    return this.secretRepo.has(PSI_KEY_SECRET_NAME);
  }

  clearPsiApiKey(): void {
    this.secretRepo.delete(PSI_KEY_SECRET_NAME);
  }

  setGmailClientSecret(clientSecret: string | null | undefined): void {
    const trimmed = clientSecret?.trim() ?? '';
    if (!trimmed) {
      return;
    }
    this.assertAvailable();
    this.secretRepo.setBlob(GMAIL_CLIENT_SECRET_NAME, encryptSecret(trimmed));
  }

  getGmailClientSecret(): string | null {
    const stored = this.secretRepo.getBlob(GMAIL_CLIENT_SECRET_NAME);
    if (!stored) {
      return null;
    }
    this.assertAvailable();
    return decryptSecret(stored.blob).trim() || null;
  }

  hasGmailClientSecret(): boolean {
    return this.secretRepo.has(GMAIL_CLIENT_SECRET_NAME);
  }

  setGmailTokens(tokens: GmailOAuthTokenSet): void {
    this.assertAvailable();
    this.secretRepo.setBlob(GMAIL_TOKENS_SECRET_NAME, encryptSecret(JSON.stringify(tokens)));
  }

  getGmailTokens(): GmailOAuthTokenSet | null {
    const stored = this.secretRepo.getBlob(GMAIL_TOKENS_SECRET_NAME);
    if (!stored) {
      return null;
    }
    this.assertAvailable();
    const raw = decryptSecret(stored.blob);
    try {
      const parsed = JSON.parse(raw) as Partial<GmailOAuthTokenSet>;
      if (typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
        return null;
      }
      return {
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
        expiresAtMs: typeof parsed.expiresAtMs === 'number' ? parsed.expiresAtMs : 0,
        scope: typeof parsed.scope === 'string' ? parsed.scope : '',
        tokenType: typeof parsed.tokenType === 'string' ? parsed.tokenType : 'Bearer',
      };
    } catch {
      return null;
    }
  }

  clearGmailCredentials(): void {
    this.secretRepo.delete(GMAIL_TOKENS_SECRET_NAME);
    this.secretRepo.delete(GMAIL_CLIENT_SECRET_NAME);
  }
}
