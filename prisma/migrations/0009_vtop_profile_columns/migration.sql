ALTER TABLE "user_profiles"
  ADD COLUMN IF NOT EXISTS "vtop_username" TEXT,
  ADD COLUMN IF NOT EXISTS "vtop_password_encrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "vtop_cookies_encrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "vtop_portal" TEXT DEFAULT 'VTOP';

ALTER TABLE "user_profiles" ALTER COLUMN "vtop_portal" SET DEFAULT 'VTOP';

ALTER TABLE "campus_events"
  ADD COLUMN IF NOT EXISTS "external_event_id" TEXT,
  ADD COLUMN IF NOT EXISTS "external_source" TEXT,
  ADD COLUMN IF NOT EXISTS "vtop_action_payload" JSONB;

CREATE UNIQUE INDEX IF NOT EXISTS "campus_events_external_event_id_key"
  ON "campus_events"("external_event_id");
