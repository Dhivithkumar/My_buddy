import type { AutoUpdatePolicyDto } from '../../shared/types';

/**
 * Automatic updates remain explicitly disabled in Phase 8:
 * - No electron-updater dependency bundled.
 * - Zero background update checks, feeds, or auto-installs.
 * - Future manual check hooks can extend this module if explicitly enabled in a later phase.
 */
export function getAutoUpdatePolicy(): AutoUpdatePolicyDto {
  return {
    autoCheckEnabled: false,
    autoDownloadEnabled: false,
    autoInstallEnabled: false,
    provider: null,
    installerFormat: 'nsis-x64',
    codeSigningConfigured: false,
    policyNote:
      'Automatic background updates and remote update checks are permanently disabled. Installers upgrade manually while preserving %APPDATA%\\my-buddy-ai user data.',
  };
}
