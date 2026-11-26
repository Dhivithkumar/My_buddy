import { safeStorage } from 'electron';

export function isSecretStorageAvailable(): boolean {
  return safeStorage.isEncryptionAvailable();
}

export function encryptSecret(plaintext: string): Buffer {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('OS-backed Electron safeStorage encryption is unavailable');
  }
  return safeStorage.encryptString(plaintext);
}

export function decryptSecret(encrypted: Buffer): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('OS-backed Electron safeStorage encryption is unavailable');
  }
  return safeStorage.decryptString(encrypted);
}
