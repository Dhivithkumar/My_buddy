-- Phase 8: Learning + Hardening (Reply Logging, Explainable Learning Weights,
-- SQLite Backups/Retention Metadata, Audit/CRM Timeline Extensions)

-- 1. Idempotent retention marker on business (preserves FK & audit/funnel integrity when PII is scrubbed)
ALTER TABLE business ADD COLUMN pii_scrubbed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_business_retention
  ON business (status, pii_scrubbed_at, lost_at, updated_at);

-- 2. Rebuild crm_stage_history cleanly to add 'system_reply_log' source
CREATE TABLE crm_stage_history_new (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL CHECK (to_stage IN (
    'Discovered',
    'Qualified',
    'Drafted',
    'Sent',
    'Replied',
    'Meeting',
    'Won',
    'Lost'
  )),
  source TEXT NOT NULL CHECK (source IN (
    'user_manual',
    'system_draft',
    'system_gmail_send',
    'system_reopen',
    'system_reply_log',
    'migration_backfill'
  )),
  reason TEXT,
  created_at TEXT NOT NULL
);

INSERT INTO crm_stage_history_new (id, business_id, from_stage, to_stage, source, reason, created_at)
SELECT id, business_id, from_stage, to_stage, source, reason, created_at
FROM crm_stage_history;

DROP TABLE crm_stage_history;
ALTER TABLE crm_stage_history_new RENAME TO crm_stage_history;

CREATE INDEX IF NOT EXISTS idx_crm_stage_history_biz
  ON crm_stage_history (business_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_crm_stage_history_to
  ON crm_stage_history (to_stage, created_at DESC);

-- 3. Rebuild activity cleanly to allow 'reply', 'reply_corrected', and 'retention_scrubbed'
CREATE TABLE activity_new (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'system')),
  type TEXT NOT NULL CHECK (type IN (
    'note',
    'stage_change',
    'reminder_created',
    'reminder_completed',
    'reminder_rescheduled',
    'reminder_cancelled',
    'draft_generated',
    'draft_approved',
    'email_sent',
    'marked_lost',
    'reopened',
    'reply',
    'reply_corrected',
    'retention_scrubbed'
  )),
  title TEXT NOT NULL,
  body TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);

INSERT INTO activity_new (id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at)
SELECT id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at
FROM activity;

DROP TABLE activity;
ALTER TABLE activity_new RENAME TO activity;

CREATE INDEX IF NOT EXISTS idx_activity_biz_created
  ON activity (business_id, created_at DESC, id DESC);

-- 4. Manual reply logging table linked strictly to confirmed outbound messages
CREATE TABLE IF NOT EXISTS reply (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id),
  outbound_message_id TEXT NOT NULL REFERENCES message(id),
  outcome TEXT NOT NULL CHECK (outcome IN (
    'interested',
    'not_interested',
    'meeting_requested',
    'asked_more_info',
    'not_now',
    'unsubscribe',
    'other'
  )),
  reply_date TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'corrected')),
  corrected_from_id TEXT REFERENCES reply(id),
  superseded_by_id TEXT REFERENCES reply(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reply_active_message
  ON reply (outbound_message_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_reply_business_date
  ON reply (business_id, reply_date DESC);

-- 5. Explainable scoring weights versions & suggestions
CREATE TABLE IF NOT EXISTS scoring_weights_version (
  version TEXT PRIMARY KEY,
  weights_json TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('system_default', 'learning_approved')),
  suggestion_id TEXT,
  approved_by_human INTEGER NOT NULL DEFAULT 0 CHECK (approved_by_human IN (0, 1)),
  approved_at TEXT,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO scoring_weights_version (
  version, weights_json, source, suggestion_id, approved_by_human, approved_at, created_at
) VALUES (
  'v1',
  '{"version":"v1","serviceFit":25,"websiteOpportunity":20,"contactQuality":20,"researchCompleteness":15,"legitimacy":10,"geographicFit":10,"insufficientEvidenceNormalizedValue":0}',
  'system_default',
  NULL,
  1,
  '2026-11-26T00:00:00.000Z',
  '2026-11-26T00:00:00.000Z'
);

CREATE TABLE IF NOT EXISTS weight_suggestion (
  id TEXT PRIMARY KEY,
  base_weights_version TEXT NOT NULL REFERENCES scoring_weights_version(version),
  dimension_key TEXT NOT NULL CHECK (dimension_key IN (
    'serviceFit',
    'websiteOpportunity',
    'contactQuality',
    'researchCompleteness',
    'legitimacy',
    'geographicFit'
  )),
  scope_label TEXT NOT NULL,
  current_weight REAL NOT NULL,
  suggested_weight REAL NOT NULL,
  proposed_weights_json TEXT NOT NULL,
  sample_size INTEGER NOT NULL,
  reply_count INTEGER NOT NULL,
  reply_rate REAL NOT NULL,
  baseline_reply_rate REAL NOT NULL,
  reason_text TEXT NOT NULL,
  uncertainty_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  decided_weights_version TEXT REFERENCES scoring_weights_version(version),
  decided_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_weight_suggestion_status
  ON weight_suggestion (status, created_at DESC);

-- 6. Explicit data deletion & retention execution log
CREATE TABLE IF NOT EXISTS deletion_request (
  id TEXT PRIMARY KEY,
  business_id TEXT REFERENCES business(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('single_prospect', 'retention_12m_sweep')),
  reason TEXT NOT NULL,
  affected_records_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('previewed', 'completed', 'cancelled')),
  executed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deletion_request_created
  ON deletion_request (created_at DESC);
