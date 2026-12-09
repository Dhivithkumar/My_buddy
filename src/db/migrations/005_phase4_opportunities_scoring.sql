-- Phase 4: Opportunities Engine + Deterministic Lead Scoring

-- Add idempotent deduplication key support on existing durable job queue
ALTER TABLE jobs ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_active_dedupe
  ON jobs (dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');

-- Layer 4: Playbook-driven opportunities backed by immutable facts/evidence
CREATE TABLE IF NOT EXISTS opportunity (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  service_id TEXT REFERENCES service(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  problem_text TEXT NOT NULL,
  evidence_fact_ids_json TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL,
  inferred INTEGER NOT NULL CHECK (inferred IN (0, 1)),
  confidence TEXT NOT NULL CHECK (confidence IN ('low', 'med', 'high')),
  confidence_reason TEXT NOT NULL,
  missing_info_json TEXT NOT NULL,
  angle TEXT NOT NULL,
  playbook_category TEXT NOT NULL,
  playbook_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  input_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code, playbook_version)
);

CREATE INDEX IF NOT EXISTS idx_opportunity_business_status
  ON opportunity (business_id, status, confidence);
CREATE INDEX IF NOT EXISTS idx_opportunity_service
  ON opportunity (service_id);
CREATE INDEX IF NOT EXISTS idx_opportunity_code
  ON opportunity (code);

-- Layer 4: Deterministic explainable lead scores with versioned weights & history
CREATE TABLE IF NOT EXISTS score (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES campaign(id) ON DELETE CASCADE,
  total REAL NOT NULL,
  displayed_total INTEGER NOT NULL,
  components_json TEXT NOT NULL,
  weights_version TEXT NOT NULL,
  input_fingerprint TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
  computed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_score_campaign_current
  ON score (campaign_id, is_current, total DESC);
CREATE INDEX IF NOT EXISTS idx_score_business_current
  ON score (business_id, is_current, computed_at DESC);
