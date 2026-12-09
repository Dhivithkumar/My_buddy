-- Milestone 4: Hardened Mode 3 Auto-Send Authorization, Immutable Execution Audit Log, and Stop-on-Reply Follow-Up Sequences

CREATE TABLE IF NOT EXISTS auto_send_authorization (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL UNIQUE REFERENCES campaign(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  suspended_reason TEXT,
  policy_snapshot_json TEXT NOT NULL,
  policy_snapshot_hash TEXT NOT NULL,
  test_batch_required_count INTEGER NOT NULL DEFAULT 3,
  test_batch_reviewed_count INTEGER NOT NULL DEFAULT 0,
  test_batch_approved INTEGER NOT NULL DEFAULT 0 CHECK (test_batch_approved IN (0, 1)),
  authorized_by_human_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auto_send_auth_enabled ON auto_send_authorization (enabled, updated_at DESC);

CREATE TABLE IF NOT EXISTS auto_send_execution_log (
  id TEXT PRIMARY KEY,
  authorization_id TEXT NOT NULL REFERENCES auto_send_authorization(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL,
  business_id TEXT NOT NULL,
  draft_id TEXT,
  sequence_step INTEGER NOT NULL DEFAULT 1,
  decision TEXT NOT NULL CHECK (decision IN ('sent', 'queued_window', 'held_manual', 'skipped', 'suspended')),
  reason TEXT NOT NULL,
  executed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auto_send_log_campaign ON auto_send_execution_log (campaign_id, executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_auto_send_log_auth ON auto_send_execution_log (authorization_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS followup_sequence (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL UNIQUE REFERENCES campaign(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  approved_hash TEXT NOT NULL,
  approved_by_human_at TEXT,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS followup_enrollment (
  id TEXT PRIMARY KEY,
  sequence_id TEXT NOT NULL REFERENCES followup_sequence(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  current_step INTEGER NOT NULL DEFAULT 1,
  next_send_at TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('active', 'paused', 'completed', 'stopped_reply', 'stopped_unsubscribe', 'stopped_dnc', 'stopped_pause')
  ),
  last_sent_draft_id TEXT,
  stopped_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (sequence_id, business_id)
);

CREATE INDEX IF NOT EXISTS idx_followup_enroll_due ON followup_enrollment (status, next_send_at);
