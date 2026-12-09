-- Phase 6: CRM Stage Machine, Notes & Activity Timeline, Follow-up Reminders & Insights

-- Extend business table cleanly with nullable CRM stage/lost metadata
ALTER TABLE business ADD COLUMN crm_stage_updated_at TEXT;
ALTER TABLE business ADD COLUMN lost_reason TEXT;
ALTER TABLE business ADD COLUMN lost_at TEXT;

CREATE INDEX IF NOT EXISTS idx_business_status ON business (status, merged_into_id);

-- Normalize legacy lowercase 'discovered' -> canonical 'Discovered'
UPDATE business
SET status = 'Discovered'
WHERE LOWER(status) = 'discovered';

-- Safely backfill already-confirmed sent prospects to 'Sent' (only when outbound message exists)
UPDATE business
SET status = 'Sent',
    crm_stage_updated_at = COALESCE(
      crm_stage_updated_at,
      (SELECT MAX(m.sent_at) FROM message m WHERE m.business_id = business.id AND m.direction = 'out')
    )
WHERE status = 'Discovered'
  AND EXISTS (
    SELECT 1 FROM message m WHERE m.business_id = business.id AND m.direction = 'out'
  );

-- Immutable append-only stage transition history (historical stage changes never overwritten)
CREATE TABLE IF NOT EXISTS crm_stage_history (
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
    'migration_backfill'
  )),
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_stage_history_biz
  ON crm_stage_history (business_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_crm_stage_history_to
  ON crm_stage_history (to_stage, created_at DESC);

-- Unified chronological prospect notes & system activity timeline
CREATE TABLE IF NOT EXISTS activity (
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
    'reopened'
  )),
  title TEXT NOT NULL,
  body TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_biz_created
  ON activity (business_id, created_at DESC, id DESC);

-- Persisted follow-up reminders displayed on Today & Business Detail
CREATE TABLE IF NOT EXISTS reminder (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  due_at TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'cancelled')),
  completed_at TEXT,
  cancelled_at TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  last_rescheduled_at TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminder_status_due
  ON reminder (status, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_reminder_business_due
  ON reminder (business_id, due_at ASC);

-- Record initial stage history & activity entries for existing backfilled 'Sent' businesses cleanly
INSERT OR IGNORE INTO crm_stage_history (id, business_id, from_stage, to_stage, source, reason, created_at)
SELECT
  'hist_bf_' || b.id,
  b.id,
  'Drafted',
  'Sent',
  'migration_backfill',
  'Backfilled from verified outbound Gmail send',
  COALESCE(b.crm_stage_updated_at, b.updated_at)
FROM business b
WHERE b.status = 'Sent'
  AND NOT EXISTS (
    SELECT 1 FROM crm_stage_history h WHERE h.business_id = b.id AND h.to_stage = 'Sent'
  );
