ALTER TABLE "websites"
  ADD COLUMN IF NOT EXISTS "site_settings" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "redirects" JSONB NOT NULL DEFAULT '[]'::jsonb;
