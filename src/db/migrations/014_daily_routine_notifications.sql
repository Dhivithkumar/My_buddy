-- 014_daily_routine_notifications.sql
-- Tracks daily website research depth, verified contacts, preset provenance, and notification timestamps.

ALTER TABLE daily_run ADD COLUMN website_researched_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_run ADD COLUMN contacts_verified_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_run ADD COLUMN notification_sent_at TEXT;
ALTER TABLE daily_run ADD COLUMN preset_id TEXT;
