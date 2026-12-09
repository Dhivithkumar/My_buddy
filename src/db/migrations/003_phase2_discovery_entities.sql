CREATE TABLE IF NOT EXISTS source (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  licence TEXT NOT NULL,
  attribution_text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO source (id, code, licence, attribution_text, created_at) VALUES
  ('01J0000000000000000SRC0001', 'overture', 'CDLA-Permissive-2.0 / per-record sources', 'Overture Maps Foundation Places (per-record source licences preserved)', '2026-11-26T00:00:00.000Z'),
  ('01J0000000000000000SRC0002', 'foursquare_os', 'Apache-2.0', 'Foursquare Open Source Places (Apache-2.0)', '2026-11-26T00:00:00.000Z'),
  ('01J0000000000000000SRC0003', 'osm_overpass', 'ODbL-1.0', 'OpenStreetMap contributors via Overpass API (ODbL-1.0)', '2026-11-26T00:00:00.000Z'),
  ('01J0000000000000000SRC0004', 'csv_import', 'user_provided', 'User CSV import', '2026-11-26T00:00:00.000Z'),
  ('01J0000000000000000SRC0005', 'manual', 'user_provided', 'Manual entry by user', '2026-11-26T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS raw_record (
  id TEXT PRIMARY KEY,
  campaign_id TEXT REFERENCES campaign(id) ON DELETE SET NULL,
  source_id TEXT NOT NULL REFERENCES source(id),
  source_ref TEXT NOT NULL,
  record_licence TEXT,
  payload_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  UNIQUE (source_id, source_ref, payload_hash)
);

CREATE INDEX IF NOT EXISTS idx_raw_record_campaign ON raw_record (campaign_id);
CREATE INDEX IF NOT EXISTS idx_raw_record_source_ref ON raw_record (source_id, source_ref);
CREATE INDEX IF NOT EXISTS idx_raw_record_hash ON raw_record (payload_hash);

CREATE TABLE IF NOT EXISTS area_cache (
  id TEXT PRIMARY KEY,
  query TEXT NOT NULL UNIQUE,
  osm_relation_id INTEGER,
  display_name TEXT NOT NULL,
  country_code TEXT,
  bbox_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_extract (
  id TEXT PRIMARY KEY,
  source_code TEXT NOT NULL,
  release_version TEXT NOT NULL,
  region_key TEXT NOT NULL,
  local_path TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  checksum TEXT,
  licence_metadata TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'failed', 'evicted')),
  last_refresh_attempt TEXT,
  last_error TEXT,
  downloaded_at TEXT,
  last_used_at TEXT,
  UNIQUE (source_code, release_version, region_key)
);

CREATE INDEX IF NOT EXISTS idx_dataset_extract_status ON dataset_extract (source_code, status, last_used_at);

CREATE TABLE IF NOT EXISTS business (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  category_code TEXT NOT NULL,
  lat REAL,
  lon REAL,
  geohash7 TEXT,
  address_json TEXT NOT NULL DEFAULT '{}',
  city TEXT,
  state TEXT,
  country_code TEXT,
  primary_phone_e164 TEXT,
  primary_phone_raw TEXT,
  registrable_domain TEXT,
  website_raw TEXT,
  email_raw TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'discovered',
  do_not_contact INTEGER NOT NULL DEFAULT 0 CHECK (do_not_contact IN (0, 1)),
  merged_into_id TEXT REFERENCES business(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_name_norm ON business (name_norm);
CREATE INDEX IF NOT EXISTS idx_business_geohash7 ON business (geohash7);
CREATE INDEX IF NOT EXISTS idx_business_category ON business (category_code);
CREATE INDEX IF NOT EXISTS idx_business_phone ON business (primary_phone_e164);
CREATE INDEX IF NOT EXISTS idx_business_domain ON business (registrable_domain);
CREATE INDEX IF NOT EXISTS idx_business_merged_into ON business (merged_into_id);

CREATE VIRTUAL TABLE IF NOT EXISTS business_fts USING fts5(
  business_id UNINDEXED,
  display_name,
  city,
  address_text
);

CREATE TABLE IF NOT EXISTS business_source_link (
  business_id TEXT NOT NULL REFERENCES business(id),
  raw_record_id TEXT NOT NULL REFERENCES raw_record(id),
  match_method TEXT NOT NULL,
  match_confidence REAL NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (business_id, raw_record_id)
);

CREATE INDEX IF NOT EXISTS idx_bsl_raw_record ON business_source_link (raw_record_id);

CREATE TABLE IF NOT EXISTS campaign_business (
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES business(id),
  added_at TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'discovered',
  PRIMARY KEY (campaign_id, business_id)
);

CREATE INDEX IF NOT EXISTS idx_campaign_business_stage ON campaign_business (campaign_id, stage);

CREATE TABLE IF NOT EXISTS merge_candidate (
  id TEXT PRIMARY KEY,
  existing_business_id TEXT NOT NULL REFERENCES business(id),
  candidate_business_id TEXT NOT NULL REFERENCES business(id),
  match_method TEXT NOT NULL,
  similarity_score REAL,
  distance_meters REAL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'merged', 'rejected')),
  decided_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (existing_business_id, candidate_business_id)
);

CREATE INDEX IF NOT EXISTS idx_merge_candidate_status ON merge_candidate (status, created_at DESC);

CREATE TABLE IF NOT EXISTS discovery_run (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  job_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  current_stage TEXT NOT NULL,
  checkpoint_json TEXT NOT NULL,
  counters_json TEXT NOT NULL,
  last_error TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discovery_run_campaign ON discovery_run (campaign_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS campaign_event (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  stage TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_campaign_event_recent ON campaign_event (campaign_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quota_usage (
  service TEXT NOT NULL,
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (service, window_start)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log (entity, entity_id);
