-- Milestone 2: Custom Categories, Source Health & Coverage, Qualified Discovery Goals & Search Presets

-- 1. Custom & built-in business categories stored in SQLite (replaces 5-category ceiling)
CREATE TABLE IF NOT EXISTS category (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'custom' CHECK (source IN ('built_in', 'custom')),
  osm_tags_json TEXT NOT NULL DEFAULT '[]',
  overture_terms_json TEXT NOT NULL DEFAULT '[]',
  fsq_terms_json TEXT NOT NULL DEFAULT '[]',
  wikidata_terms_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_category_active ON category (active, name);

INSERT OR IGNORE INTO category (
  code, name, description, source, osm_tags_json, overture_terms_json, fsq_terms_json, wikidata_terms_json, active, created_at, updated_at
) VALUES
  (
    'dental',
    'Dental',
    'Dental clinics, orthodontists, and oral care practices.',
    'built_in',
    '["amenity=dentist","healthcare=dentist"]',
    '["dentist","orthodontist","dental_clinic","oral_surgeon"]',
    '["dentist","dental"]',
    '["dentistry","dental clinic"]',
    1,
    '2026-11-26T00:00:00.000Z',
    '2026-11-26T00:00:00.000Z'
  ),
  (
    'restaurant',
    'Restaurant',
    'Restaurants, cafes, bakeries, and food establishments.',
    'built_in',
    '["amenity=restaurant","amenity=cafe","amenity=fast_food"]',
    '["restaurant","cafe","fast_food_restaurant","bakery","coffee_shop"]',
    '["restaurant","cafe","bakery","coffee","diner","fast food"]',
    '["restaurant","cafe"]',
    1,
    '2026-11-26T00:00:00.000Z',
    '2026-11-26T00:00:00.000Z'
  ),
  (
    'real-estate',
    'Real estate',
    'Real estate brokers, property managers, and agencies.',
    'built_in',
    '["office=estate_agent"]',
    '["real_estate_agent","real_estate_agency","property_management"]',
    '["real estate","property"]',
    '["real estate agency"]',
    1,
    '2026-11-26T00:00:00.000Z',
    '2026-11-26T00:00:00.000Z'
  ),
  (
    'auto-workshop',
    'Auto workshop',
    'Car repair garages, mechanics, tire shops, and detailing workshops.',
    'built_in',
    '["shop=car_repair"]',
    '["auto_repair","car_repair","tire_shop","auto_detailing"]',
    '["auto repair","automotive","car repair","garage","mechanic"]',
    '["automobile repair shop"]',
    1,
    '2026-11-26T00:00:00.000Z',
    '2026-11-26T00:00:00.000Z'
  ),
  (
    'textile-manufacturing',
    'Textile/manufacturing',
    'Textile manufacturers, garment units, apparel exporters, and tailors.',
    'built_in',
    '["craft=tailor","shop=clothes","industrial=factory","man_made=works"]',
    '["textile","clothing_manufacturer","garment","tailor","apparel","manufacturing"]',
    '["textile","apparel","garment","clothing","tailor","factory"]',
    '["textile industry","clothing industry","manufacturer"]',
    1,
    '2026-11-26T00:00:00.000Z',
    '2026-11-26T00:00:00.000Z'
  );

-- 2. Extend source attribution catalog with Wikidata & pasted URL list intake
INSERT OR IGNORE INTO source (id, code, licence, attribution_text, created_at) VALUES
  ('01J0000000000000000SRC0007', 'wikidata', 'CC0-1.0', 'Wikidata public knowledge base via SPARQL endpoint (CC0-1.0)', '2026-12-01T00:00:00.000Z'),
  ('01J0000000000000000SRC0008', 'url_list', 'user_provided', 'User-submitted URL or business list', '2026-12-01T00:00:00.000Z');

-- 3. Discovery source availability & health state
CREATE TABLE IF NOT EXISTS source_health (
  source_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (
    status IN ('healthy', 'degraded', 'unavailable', 'needs_setup', 'disabled', 'unknown')
  ),
  licence_label TEXT NOT NULL,
  last_checked_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO source_health (source_code, display_name, enabled, status, licence_label, updated_at) VALUES
  ('osm_overpass', 'OpenStreetMap (Live Map Discovery)', 1, 'needs_setup', 'ODbL-1.0 (Free)', '2026-12-01T00:00:00.000Z'),
  ('overture', 'Overture Maps Places (Local File Only)', 1, 'needs_setup', 'CDLA-Permissive-2.0 (Free)', '2026-12-01T00:00:00.000Z'),
  ('foursquare_os', 'Foursquare OS Places (Local File Only)', 1, 'needs_setup', 'Apache-2.0 (Free)', '2026-12-01T00:00:00.000Z'),
  ('wikidata', 'Wikidata Companies & Organizations', 1, 'healthy', 'CC0-1.0 (Free)', '2026-12-01T00:00:00.000Z'),
  ('csv_import', 'Spreadsheet Import (CSV)', 1, 'healthy', 'Your Own List', '2026-12-01T00:00:00.000Z'),
  ('url_list', 'Direct Website List Intake', 1, 'healthy', 'Your Own List', '2026-12-01T00:00:00.000Z');

-- 4. Track natural-language prompt & qualified lead target on campaigns and runs
ALTER TABLE campaign ADD COLUMN search_prompt TEXT;
ALTER TABLE campaign ADD COLUMN goal_qualified_count INTEGER;
ALTER TABLE campaign ADD COLUMN pipeline_mode TEXT NOT NULL DEFAULT 'discovery_only';

ALTER TABLE discovery_run ADD COLUMN qualified_matched_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discovery_run ADD COLUMN raw_checked_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discovery_run ADD COLUMN source_coverage_json TEXT NOT NULL DEFAULT '{}';

-- 5. Search presets & saved natural-language searches
CREATE TABLE IF NOT EXISTS search_preset (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  config_json TEXT NOT NULL,
  last_used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_preset_used ON search_preset (last_used_at DESC, updated_at DESC);
