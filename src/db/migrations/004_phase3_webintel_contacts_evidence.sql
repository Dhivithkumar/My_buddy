INSERT OR IGNORE INTO source (id, code, licence, attribution_text, created_at) VALUES
  ('01J0000000000000000SRC0006', 'website', 'public_web', 'Direct observation from public website HTTP/HTML/DNS/TLS', '2026-11-26T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('http_check', 'html_signal', 'dns_mx', 'ct_lookup', 'osm_tag', 'manual_note')),
  url TEXT,
  observed_at TEXT NOT NULL,
  value_json TEXT NOT NULL,
  artifact_path TEXT,
  collector_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_business_kind ON evidence (business_id, kind);
CREATE INDEX IF NOT EXISTS idx_evidence_observed_at ON evidence (observed_at DESC);

CREATE TABLE IF NOT EXISTS website (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  source_origin TEXT NOT NULL CHECK (source_origin IN (
    'osm_tag',
    'discovery_raw',
    'email_domain',
    'social_link',
    'candidate_probe',
    'ct_log',
    'human_entered'
  )),
  classification TEXT NOT NULL CHECK (classification IN (
    'CONFIRMED_OFFICIAL_WEBSITE',
    'WEBSITE_FOUND_BUT_UNVERIFIED',
    'WEBSITE_INACCESSIBLE',
    'WEBSITE_POSSIBLY_OUTDATED',
    'NO_WEBSITE_FOUND',
    'INSUFFICIENT_EVIDENCE'
  )),
  ownership_score INTEGER NOT NULL,
  ownership_signals_json TEXT NOT NULL,
  http_status INTEGER,
  final_url TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_target_failure_at TEXT,
  next_recheck_at TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, domain)
);
CREATE INDEX IF NOT EXISTS idx_website_business ON website (business_id);
CREATE INDEX IF NOT EXISTS idx_website_classification ON website (classification);
CREATE INDEX IF NOT EXISTS idx_website_recheck ON website (next_recheck_at);

CREATE TABLE IF NOT EXISTS contact_point (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('email', 'phone', 'whatsapp', 'social', 'contact_page')),
  value TEXT NOT NULL,
  value_norm TEXT NOT NULL,
  source_evidence_id TEXT REFERENCES evidence(id),
  verification_level TEXT NOT NULL CHECK (verification_level IN (
    'syntax_valid',
    'domain_exists',
    'mx_present',
    'published_on_official_site',
    'human_confirmed',
    'invalid'
  )),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK (suppressed IN (0, 1)),
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, type, value_norm)
);
CREATE INDEX IF NOT EXISTS idx_contact_point_value_norm ON contact_point (value_norm);
CREATE INDEX IF NOT EXISTS idx_contact_point_business ON contact_point (business_id);

CREATE TABLE IF NOT EXISTS fact (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('observed', 'verified', 'superseded', 'rejected')),
  evidence_ids_json TEXT NOT NULL,
  confirmed_by TEXT NOT NULL CHECK (confirmed_by IN ('rule', 'human')),
  source_rank INTEGER NOT NULL,
  superseded_by_id TEXT REFERENCES fact(id),
  has_conflict INTEGER NOT NULL DEFAULT 0 CHECK (has_conflict IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fact_business_key_status ON fact (business_id, key, status);

CREATE TABLE IF NOT EXISTS ct_cache (
  query_key TEXT PRIMARY KEY,
  response_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
