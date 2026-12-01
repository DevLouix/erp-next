-- Additive schema extensions for unified app marketplace, scaling resources,
-- website domain alias worker routing, and HMAC outbound webhooks.

ALTER TABLE "instances"
  ADD COLUMN IF NOT EXISTS "installed_apps" JSONB NOT NULL DEFAULT '["erpnext"]'::jsonb,
  ADD COLUMN IF NOT EXISTS "resources" JSONB NOT NULL DEFAULT '{"tier":"starter","workers":2,"maxConnections":50,"storageQuotaGb":25,"storageUsedGb":3.2}'::jsonb;

ALTER TABLE "provisioning_jobs"
  ADD COLUMN IF NOT EXISTS "alias_id" TEXT,
  ADD COLUMN IF NOT EXISTS "app_id" TEXT;

CREATE TABLE IF NOT EXISTS "webhooks" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "events" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "signing_secret" TEXT NOT NULL,
  "delivery_count" INTEGER NOT NULL DEFAULT 0,
  "last_delivered_at" TIMESTAMP(3),
  "last_status_code" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "webhooks_pkey" PRIMARY KEY ("id")
);
