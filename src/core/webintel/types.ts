export type WebsiteClassification =
  | 'CONFIRMED_OFFICIAL_WEBSITE'
  | 'WEBSITE_FOUND_BUT_UNVERIFIED'
  | 'WEBSITE_INACCESSIBLE'
  | 'WEBSITE_POSSIBLY_OUTDATED'
  | 'NO_WEBSITE_FOUND'
  | 'INSUFFICIENT_EVIDENCE';

export type WebsiteSourceOrigin =
  | 'osm_tag'
  | 'discovery_raw'
  | 'email_domain'
  | 'social_link'
  | 'candidate_probe'
  | 'ct_log'
  | 'web_search'
  | 'human_entered';

export type EvidenceKind =
  | 'http_check'
  | 'html_signal'
  | 'dns_mx'
  | 'ct_lookup'
  | 'osm_tag'
  | 'manual_note'
  | 'psi_mobile'
  | 'detector'
  | 'js_render'
  | 'screenshot';

export type ContactPointType =
  | 'email'
  | 'phone'
  | 'whatsapp'
  | 'social'
  | 'contact_page';

export type VerificationLevel =
  | 'syntax_valid'
  | 'domain_exists'
  | 'mx_present'
  | 'published_on_official_site'
  | 'human_confirmed'
  | 'invalid';

export type FactStatus = 'observed' | 'verified' | 'superseded' | 'rejected';

export type ConfirmedBy = 'rule' | 'human';

export const SOURCE_RANK = {
  HUMAN_CONFIRMED: 1,
  CONFIRMED_OFFICIAL_WEBSITE: 2,
  DIRECT_TECHNICAL: 3,
  OFFICIAL_SOCIAL: 4,
  OSM_TAG: 5,
  CSV_IMPORT: 6,
} as const;

export type HttpFailureCategory =
  | 'dns_nxdomain'
  | 'dns_timeout'
  | 'tls_error'
  | 'connect_refused'
  | 'connect_timeout'
  | 'http_5xx'
  | 'http_4xx'
  | 'ssrf_blocked'
  | 'body_too_large'
  | 'robots_disallowed'
  | 'local_network_offline'
  | 'unknown_error';

export const NO_WEBSITE_DISPLAY_TEXT = 'No website found in checked sources.';
export const MAILBOX_EXISTENCE_NOTE = 'Mailbox existence: unknown';
export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
export const COLLECTOR_VERSION = 'phase3-webintel/1.0';

export interface WebsiteCandidate {
  url: string;
  domain: string;
  sourceOrigin: WebsiteSourceOrigin;
  sourceDetail: string;
  osmEmailDomains: string[];
}

export interface TlsObservation {
  checked: boolean;
  valid: boolean;
  authorizedError?: string | null;
  subjectCn?: string | null;
  subjectAltNames: string[];
  issuer?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  expired?: boolean;
}

export interface DnsObservation {
  checked: boolean;
  hasAddressRecords: boolean;
  aRecords: string[];
  aaaaRecords: string[];
  mxHosts: string[];
  hasValidMx: boolean;
  hasNullMx: boolean;
  errorCode?: string | null;
}

export interface PersonRoleSignal {
  personName: string | null;
  roleDesignation: string | null;
  email: string | null;
  phone: string | null;
  sourceUrl: string;
}

export interface HtmlSignals {
  title: string | null;
  metaDescription: string | null;
  ogSiteName: string | null;
  headerTitle: string | null;
  generator: string | null;
  viewportMeta: boolean;
  copyrightYear: number | null;
  copyrightSnippet: string | null;
  cms: string | null;
  bookingWidgets: string[];
  ecommerce: string[];
  contactLinks: string[];
  mailtoEmails: string[];
  telPhones: string[];
  whatsappLinks: string[];
  socialLinks: string[];
  textEmails: string[];
  textPhones: string[];
  personRoles?: PersonRoleSignal[];
  pageUrl?: string;
  visibleTextSample: string;
  visibleTextLength: number;
  scriptCount: number;
  needsJsRender: boolean;
  legacyJqueryVersion: string | null;
  hasMarquee: boolean;
  hasFlashEmbed: boolean;
  hasLegacyTableLayout: boolean;
  parkedMarkers: string[];
  lastModifiedHeader: string | null;
}

export interface OwnershipRuleHit {
  rule:
    | 'osm_website_tag'
    | 'phone_on_site'
    | 'name_similarity'
    | 'address_or_pin_on_site'
    | 'osm_email_domain_match'
    | 'denylisted_host'
    | 'parked_domain_markers';
  points: number;
  matched: boolean;
  detail: string;
}

export interface OwnershipScoreBreakdown {
  rawScore: number;
  clampedScore: number;
  isDenylisted: boolean;
  isParked: boolean;
  rules: OwnershipRuleHit[];
}

export interface OutdatedSignalDetail {
  code:
    | 'old_copyright_year'
    | 'missing_viewport_meta'
    | 'insecure_or_invalid_https'
    | 'legacy_html_or_jquery'
    | 'stale_last_modified_header';
  label: string;
  evidenceSummary: string;
}

export interface FetchCheckObservation {
  requestedUrl: string;
  finalUrl: string | null;
  status: number | null;
  https: boolean;
  redirects: string[];
  fetchMs: number;
  truncatedBody: boolean;
  failureCategory: HttpFailureCategory | null;
  errorMessage: string | null;
  lastModifiedHeader: string | null;
  dns: DnsObservation;
  tls: TlsObservation | null;
  isTargetFailure: boolean;
}

export interface ClassificationResult {
  classification: WebsiteClassification;
  outdatedSignals: OutdatedSignalDetail[];
  reason: string;
  nextRecheckAt: string | null;
  psiDeferredNote: string;
}
