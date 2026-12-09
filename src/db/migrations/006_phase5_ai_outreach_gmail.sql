-- Phase 5: AI Outreach Drafts + Claim Validation + Approval + Gmail Integration

-- Encrypted secrets ciphertext blobs (keys & OAuth refresh/access tokens via Electron safeStorage only)
CREATE TABLE IF NOT EXISTS app_secret (
  key TEXT PRIMARY KEY,
  encrypted_blob BLOB NOT NULL,
  updated_at TEXT NOT NULL
);

-- Layer 4: Isolated AI conclusions (never directly verified facts)
CREATE TABLE IF NOT EXISTS ai_conclusion (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  task TEXT NOT NULL CHECK (task IN ('draft_slots', 'classify')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  output_json TEXT NOT NULL,
  usage_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_conclusion_business ON ai_conclusion (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_conclusion_hash ON ai_conclusion (input_hash);

-- Phase 5 v2: Deterministic slot-draft cache
CREATE TABLE IF NOT EXISTS ai_draft_cache (
  cache_key TEXT PRIMARY KEY,
  fact_ids_json TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  response_json TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Layer 5: Human-reviewed outreach drafts (email only in MVP)
CREATE TABLE IF NOT EXISTS draft (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  opportunity_id TEXT REFERENCES opportunity(id) ON DELETE SET NULL,
  contact_point_id TEXT REFERENCES contact_point(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel = 'email'),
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
CREATE INDEX IF NOT EXISTS idx_draft_business ON draft (business_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_draft_status ON draft (status, updated_at DESC);

-- Claims linked strictly to valid Phase 3 facts
CREATE TABLE IF NOT EXISTS draft_claim (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES draft(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  fact_id TEXT NOT NULL REFERENCES fact(id),
  approved INTEGER NOT NULL DEFAULT 0 CHECK (approved IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draft_claim_draft ON draft_claim (draft_id);

-- Global opt-out / bounce / manual suppression list
CREATE TABLE IF NOT EXISTS suppression (
  id TEXT PRIMARY KEY,
  value_norm TEXT NOT NULL UNIQUE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('email', 'domain', 'phone')),
  reason TEXT NOT NULL CHECK (reason IN ('opt_out', 'bounce', 'manual', 'complaint')),
  source_ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppression_value_norm ON suppression (value_norm);

-- Durable send lock / idempotency tracking
CREATE TABLE IF NOT EXISTS send_attempt (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES draft(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('locked', 'sent', 'failed')),
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_send_attempt_draft ON send_attempt (draft_id, state);

-- Sent/outbound messages with strict single outbound message per draft guard
CREATE TABLE IF NOT EXISTS message (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES draft(id),
  business_id TEXT NOT NULL REFERENCES business(id),
  contact_point_id TEXT NOT NULL REFERENCES contact_point(id),
  to_address TEXT NOT NULL,
  recipient_domain TEXT NOT NULL,
  gmail_message_id TEXT,
  gmail_thread_id TEXT,
  sent_at TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('out', 'in'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_message_outbound_draft_unique
  ON message (draft_id)
  WHERE direction = 'out';
CREATE INDEX IF NOT EXISTS idx_message_to_sent ON message (to_address, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_business_sent ON message (business_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_domain_sent ON message (recipient_domain, sent_at DESC);
