import { NO_WEBSITE_DISPLAY_TEXT } from '../../../core/webintel/types';
import type { SharedVerificationLevel, SharedWebsiteClassification } from '../../../shared/types';

export function getWebsiteClassChip(classification: SharedWebsiteClassification): {
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
} {
  switch (classification) {
    case 'CONFIRMED_OFFICIAL_WEBSITE':
      return { label: 'Confirmed Official Website', tone: 'success' };
    case 'WEBSITE_FOUND_BUT_UNVERIFIED':
      return { label: 'Found (Unverified Ownership)', tone: 'info' };
    case 'WEBSITE_POSSIBLY_OUTDATED':
      return { label: 'Confirmed (Possibly Outdated)', tone: 'warning' };
    case 'WEBSITE_INACCESSIBLE':
      return { label: 'Website Inaccessible (>=2 attempts)', tone: 'danger' };
    case 'NO_WEBSITE_FOUND':
      return { label: NO_WEBSITE_DISPLAY_TEXT, tone: 'neutral' };
    case 'INSUFFICIENT_EVIDENCE':
      return { label: 'Insufficient Evidence', tone: 'neutral' };
  }
}

export function getVerificationBadgeProps(level: SharedVerificationLevel): {
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  isUiVerified: boolean;
} {
  switch (level) {
    case 'human_confirmed':
      return { label: 'Verified (Human Confirmed)', tone: 'success', isUiVerified: true };
    case 'published_on_official_site':
      return { label: 'Verified (Published on Official Site)', tone: 'success', isUiVerified: true };
    case 'mx_present':
      return { label: 'MX Present (Unpublished)', tone: 'info', isUiVerified: false };
    case 'domain_exists':
      return { label: 'Domain Exists Only', tone: 'warning', isUiVerified: false };
    case 'syntax_valid':
      return { label: 'Syntax Valid (Unverified)', tone: 'neutral', isUiVerified: false };
    case 'invalid':
      return { label: 'Invalid / Blocked', tone: 'danger', isUiVerified: false };
  }
}
