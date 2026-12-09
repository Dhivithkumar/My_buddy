-- Phase 7: Evidence Depth (PSI Mobile Cache, Enhanced Detectors, Hidden Render & Screenshots,
-- Multi-channel Drafts, Preview Mockups)

-- 1. Rebuild evidence safely (under foreign_keys = OFF handled by migrate.ts) to widen kind CHECK
CREATE TABLE evidence_new (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'http_check',
    'html_signal',
    'dns_mx',
    'ct_lookup',
    'osm_tag',
    'manual_note',
    'psi_mobile',
    'detector',
    'js_render',
    'screenshot'
  )),
  url TEXT,
  observed_at TEXT NOT NULL,
  value_json TEXT NOT NULL,
  artifact_path TEXT,
  collector_version TEXT NOT NULL
);

INSERT INTO evidence_new (
  id, business_id, kind, url, observed_at, value_json, artifact_path, collector_version
)
SELECT id, business_id, kind, url, observed_at, value_json, artifact_path, collector_version
FROM evidence;

DROP TABLE evidence;
ALTER TABLE evidence_new RENAME TO evidence;

CREATE INDEX IF NOT EXISTS idx_evidence_business_kind ON evidence (business_id, kind);
CREATE INDEX IF NOT EXISTS idx_evidence_observed_at ON evidence (observed_at DESC);

-- 2. Rebuild draft safely to permit 'email', 'whatsapp', and 'call' local drafts while preserving FKs
CREATE TABLE draft_new (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  opportunity_id TEXT REFERENCES opportunity(id) ON DELETE SET NULL,
  contact_point_id TEXT REFERENCES contact_point(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp', 'call')),
  tone TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  body_html TEXT NOT NULL,
  ai_conclusion_id TEXT REFERENCES ai_conclusion(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN (
    'GENERATING',
    'DRAFT',
    'AWAITING_APPROVAL',
    'REJECTED',
    'APPROVED',
    'SENDING',
    'FAILED',
    'SENT'
  )),
  approved_at TEXT,
  content_hash TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO draft_new (
  id, business_id, opportunity_id, contact_point_id, channel, tone, language,
  subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
  last_error, created_at, updated_at
)
SELECT
  id, business_id, opportunity_id, contact_point_id, channel, tone, language,
  subject, body, body_html, ai_conclusion_id, status, approved_at, content_hash,
  last_error, created_at, updated_at
FROM draft;

DROP TABLE draft;
ALTER TABLE draft_new RENAME TO draft;

CREATE INDEX IF NOT EXISTS idx_draft_business ON draft (business_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_draft_status ON draft (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_draft_channel_status ON draft (channel, status, updated_at DESC);

-- 3. PageSpeed Insights 30-day per-domain mobile cache
CREATE TABLE IF NOT EXISTS psi_cache (
  domain TEXT PRIMARY KEY,
  requested_url TEXT NOT NULL,
  strategy TEXT NOT NULL CHECK (strategy = 'mobile'),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rate_limited', 'unavailable')),
  performance_score REAL,
  metrics_json TEXT NOT NULL,
  audit_snapshot_json TEXT NOT NULL,
  evidence_id TEXT REFERENCES evidence(id) ON DELETE SET NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_psi_cache_expires ON psi_cache (expires_at);

-- 4. One-page concept preview mockups for NO_WEBSITE_FOUND businesses
CREATE TABLE IF NOT EXISTS preview_mockup (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  template_version TEXT NOT NULL,
  label TEXT NOT NULL,
  sourced_fields_json TEXT NOT NULL,
  artifact_path TEXT NOT NULL,
  reviewed_by_human INTEGER NOT NULL DEFAULT 0 CHECK (reviewed_by_human IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_preview_mockup_biz ON preview_mockup (business_id, created_at DESC);
