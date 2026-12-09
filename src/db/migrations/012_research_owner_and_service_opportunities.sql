-- Milestone 3: Decision-maker/Role Attribution on Contacts & Service-Agnostic Opportunity Rules Matrix

ALTER TABLE contact_point ADD COLUMN person_name TEXT;
ALTER TABLE contact_point ADD COLUMN role_designation TEXT;
ALTER TABLE contact_point ADD COLUMN source_url TEXT;
ALTER TABLE contact_point ADD COLUMN collected_at TEXT;

CREATE INDEX IF NOT EXISTS idx_contact_point_person ON contact_point (business_id, person_name);

CREATE TABLE IF NOT EXISTS service_opportunity_rule (
  id TEXT PRIMARY KEY,
  service_code TEXT NOT NULL,
  opportunity_code TEXT NOT NULL,
  title TEXT NOT NULL,
  problem_summary TEXT NOT NULL,
  angle TEXT NOT NULL,
  trigger_condition TEXT NOT NULL CHECK (trigger_condition IN (
    'no_website',
    'website_outdated',
    'website_inaccessible',
    'missing_booking',
    'missing_ecommerce',
    'missing_whatsapp_or_lead_form',
    'poor_mobile_or_performance',
    'category_default'
  )),
  confidence TEXT NOT NULL DEFAULT 'medium' CHECK (confidence IN ('low', 'med', 'high')),
  priority INTEGER NOT NULL DEFAULT 50,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_service_opp_rule_service ON service_opportunity_rule (service_code, active);

INSERT OR IGNORE INTO service_opportunity_rule (
  id, service_code, opportunity_code, title, problem_summary, angle, trigger_condition, confidence, priority, active, created_at, updated_at
) VALUES
  (
    '01J000000000000000SOR0001',
    'business_website',
    'svc_business_website_no_site',
    'Launch an official business website',
    'No official business website was verified in checked sources, making it harder for customers to check offerings, timings, and verified contacts.',
    'owned_web_presence',
    'no_website',
    'high',
    95,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0002',
    'website_redesign',
    'svc_redesign_outdated_site',
    'Modernize mobile-unfriendly or outdated website',
    'Checked technical signals show outdated markup, missing mobile viewport, or insecure HTTPS configuration that hurts customer trust.',
    'modern_mobile_refresh',
    'website_outdated',
    'high',
    92,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0003',
    'website_redesign',
    'svc_redesign_inaccessible_site',
    'Restore or rebuild unreachable business website',
    'The linked website URL failed reachability checks across multiple attempts, causing lost customer visits.',
    'reliability_rebuild',
    'website_inaccessible',
    'high',
    90,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0004',
    'website_redesign',
    'svc_redesign_slow_mobile',
    'Improve mobile page performance and speed',
    'Observed performance or rendering checks show heavy client scripts or slow mobile load indicators.',
    'mobile_speed_upgrade',
    'poor_mobile_or_performance',
    'med',
    75,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0005',
    'booking_system',
    'svc_booking_missing_flow',
    'Add online appointment and enquiry booking',
    'Checked website pages do not expose an online appointment booking or scheduling flow.',
    'online_booking_flow',
    'missing_booking',
    'med',
    82,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0006',
    'ecommerce_setup',
    'svc_ecommerce_missing_catalog',
    'Enable online product catalog and ordering',
    'No online storefront, cart, or checkout flow was detected on the business website.',
    'online_catalog_orders',
    'missing_ecommerce',
    'med',
    80,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0007',
    'lead_gen_enquiries',
    'svc_lead_gen_missing_capture',
    'Add direct WhatsApp and quote capture flow',
    'Checked business presence lacks an instant web quote form or WhatsApp click-to-chat path for inbound enquiries.',
    'instant_lead_capture',
    'missing_whatsapp_or_lead_form',
    'med',
    84,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0008',
    'automation_ai',
    'svc_automation_instant_reply',
    'Automate enquiry routing and WhatsApp follow-up',
    'Prospect shows active customer demand signals without an automated online enquiry or triage assistant.',
    'enquiry_automation',
    'missing_whatsapp_or_lead_form',
    'med',
    72,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  ),
  (
    '01J000000000000000SOR0009',
    'web_application',
    'svc_webapp_portal_modernization',
    'Build custom customer/order portal',
    'Technical inspection shows heavy script architecture or multi-step workflow gaps suitable for a streamlined web portal.',
    'custom_web_portal',
    'poor_mobile_or_performance',
    'low',
    60,
    1,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  );
