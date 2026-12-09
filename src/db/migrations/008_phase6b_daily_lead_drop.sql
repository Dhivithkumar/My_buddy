-- Phase 6b: Daily Lead Drop, Market Rotation, Country Compliance & Scheduled Send Windows

-- 1. Extend business with deterministic coordinate timezone and explicit UK human legal verification
ALTER TABLE business ADD COLUMN iana_timezone TEXT;
ALTER TABLE business ADD COLUMN timezone_confidence TEXT NOT NULL DEFAULT 'unknown'
  CHECK (timezone_confidence IN ('high', 'unknown'));
ALTER TABLE business ADD COLUMN timezone_source TEXT
  CHECK (timezone_source IN ('tz_lookup', 'human_entered', 'unknown'));
ALTER TABLE business ADD COLUMN entity_legal_kind TEXT NOT NULL DEFAULT 'unknown'
  CHECK (entity_legal_kind IN ('company', 'sole_trader', 'unknown'));
ALTER TABLE business ADD COLUMN entity_legal_verified_by_human INTEGER NOT NULL DEFAULT 0
  CHECK (entity_legal_verified_by_human IN (0, 1));
ALTER TABLE business ADD COLUMN entity_legal_verified_at TEXT;
ALTER TABLE business ADD COLUMN entity_legal_verification_note TEXT;

CREATE INDEX IF NOT EXISTS idx_business_country_legal
  ON business (country_code, entity_legal_kind, entity_legal_verified_by_human);

-- 2. Configurable market cells for fair, persistent rotation
CREATE TABLE IF NOT EXISTS market_cell (
  id TEXT PRIMARY KEY,
  country_code TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT,
  category_code TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order INTEGER NOT NULL,
  last_run_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'never'
    CHECK (last_status IN ('never', 'completed', 'partial', 'skipped', 'failed')),
  last_skip_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (country_code, city, category_code)
);
CREATE INDEX IF NOT EXISTS idx_market_cell_rotation
  ON market_cell (enabled, sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS market_rotation_state (
  id TEXT PRIMARY KEY,
  cursor_sort_order INTEGER NOT NULL DEFAULT 0,
  last_cell_id TEXT REFERENCES market_cell(id) ON DELETE SET NULL,
  total_cycles INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO market_rotation_state (id, cursor_sort_order, last_cell_id, total_cycles, updated_at)
VALUES ('default', 0, NULL, 0, '2026-11-27T00:00:00.000Z');

-- 3. Durable Daily Lead Drop cycle checkpoints and run metrics
CREATE TABLE IF NOT EXISTS daily_run (
  id TEXT PRIMARY KEY,
  run_date_local TEXT NOT NULL UNIQUE,
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('task_scheduler', 'manual')),
  status TEXT NOT NULL CHECK (status IN (
    'queued',
    'running',
    'paused_resource',
    'awaiting_drafts',
    'completed',
    'partial',
    'failed'
  )),
  fresh_discovered_count INTEGER NOT NULL DEFAULT 0,
  fresh_qualified_count INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  drafts_prepared_count INTEGER NOT NULL DEFAULT 0,
  markets_processed_count INTEGER NOT NULL DEFAULT 0,
  markets_skipped_count INTEGER NOT NULL DEFAULT 0,
  rejection_breakdown_json TEXT NOT NULL DEFAULT '{}',
  quota_or_power_notice TEXT,
  error_message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_daily_run_started ON daily_run (started_at DESC);

CREATE TABLE IF NOT EXISTS market_run_log (
  id TEXT PRIMARY KEY,
  daily_run_id TEXT NOT NULL REFERENCES daily_run(id) ON DELETE CASCADE,
  market_cell_id TEXT NOT NULL REFERENCES market_cell(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES campaign(id) ON DELETE SET NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('processed', 'skipped', 'failed')),
  skip_or_error_reason TEXT,
  raw_found INTEGER NOT NULL DEFAULT 0,
  fresh_added INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  qualified_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_market_run_log_daily
  ON market_run_log (daily_run_id, started_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_market_run_log_unique_cell_per_day
  ON market_run_log (daily_run_id, market_cell_id);

-- Strict first-ever-discovery ledger per daily run
CREATE TABLE IF NOT EXISTS daily_run_lead (
  id TEXT PRIMARY KEY,
  daily_run_id TEXT NOT NULL REFERENCES daily_run(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  market_cell_id TEXT NOT NULL REFERENCES market_cell(id) ON DELETE CASCADE,
  is_fresh INTEGER NOT NULL CHECK (is_fresh IN (0, 1)),
  qualification_status TEXT NOT NULL CHECK (
    qualification_status IN ('qualified', 'rejected', 'duplicate_skipped', 'drafted')
  ),
  rejection_reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (daily_run_id, business_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_run_lead_status
  ON daily_run_lead (daily_run_id, is_fresh, qualification_status);

-- 4. Durable recipient-local-time scheduled send queue + persistent human authorization bindings
CREATE TABLE IF NOT EXISTS scheduled_send (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL UNIQUE REFERENCES draft(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  recipient_timezone TEXT,
  timezone_confidence TEXT NOT NULL CHECK (timezone_confidence IN ('high', 'unknown')),
  status TEXT NOT NULL CHECK (status IN (
    'queued',
    'blocked_manual_review',
    'invalidated',
    'sending',
    'sent',
    'cancelled',
    'failed'
  )),
  next_window_start_utc TEXT,
  next_window_end_utc TEXT,
  approved_content_hash TEXT NOT NULL,
  authorized_contact_point_id TEXT,
  authorized_to_email TEXT NOT NULL,
  authorized_country_code TEXT NOT NULL,
  authorized_country_policy_tier TEXT NOT NULL,
  authorized_timezone TEXT,
  authorized_legal_verified INTEGER NOT NULL DEFAULT 0 CHECK (authorized_legal_verified IN (0, 1)),
  user_confirmed_at TEXT NOT NULL,
  invalidated_reason TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_send_due
  ON scheduled_send (status, next_window_start_utc ASC);
CREATE INDEX IF NOT EXISTS idx_scheduled_send_business
  ON scheduled_send (business_id, status);

-- 5. Persisted explicit human exceptions for Manual-Approval countries
CREATE TABLE IF NOT EXISTS country_lead_exception (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL UNIQUE REFERENCES business(id) ON DELETE CASCADE,
  country_code TEXT NOT NULL,
  policy_tier TEXT NOT NULL,
  approved_by_human INTEGER NOT NULL CHECK (approved_by_human = 1),
  verification_note TEXT NOT NULL,
  approved_at TEXT NOT NULL
);
