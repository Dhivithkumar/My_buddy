import { ProfileSettingsSchema, type ProfileSettings } from '../../shared/schemas';

export function validateProfileSettings(input: unknown): ProfileSettings {
  return ProfileSettingsSchema.parse(input);
}

/**
 * Formats an email footer preview from non-secret profile settings for display.
 */
export function formatEmailFooterPreview(profile: ProfileSettings): string {
  const lines: string[] = [];
  if (profile.emailSignature.trim().length > 0) {
    lines.push(profile.emailSignature.trim());
    lines.push('---');
  }
  lines.push(`${profile.yourName} — ${profile.businessName}`);
  lines.push(profile.physicalAddress);
  if (profile.phone.trim().length > 0) {
    lines.push(`Phone: ${profile.phone.trim()}`);
  }
  if (profile.email.trim().length > 0) {
    lines.push(`Email: ${profile.email.trim()}`);
  }
  return lines.join('\n');
}
