CREATE TABLE "websites" (
    "id" TEXT NOT NULL,
    "instance_id" TEXT NOT NULL,
    "site_name" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "site_status" TEXT NOT NULL DEFAULT 'queued',
    "site_error" TEXT,
    "slug" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "tagline" TEXT NOT NULL DEFAULT '',
    "accent_color" TEXT NOT NULL DEFAULT '#46685f',
    "logo_url" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "pages" JSONB NOT NULL DEFAULT '[]',
    "custom_domain" TEXT,
    "custom_domain_verification_token" TEXT,
    "custom_domain_status" TEXT,
    "custom_domain_created_at" TIMESTAMP(3),
    "custom_domain_verified_at" TIMESTAMP(3),
    "custom_domain_error" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "websites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "websites_instance_id_key" ON "websites"("instance_id");
CREATE UNIQUE INDEX "websites_site_name_key" ON "websites"("site_name");
CREATE UNIQUE INDEX "websites_hostname_key" ON "websites"("hostname");
CREATE UNIQUE INDEX "websites_slug_key" ON "websites"("slug");
CREATE UNIQUE INDEX "websites_custom_domain_key" ON "websites"("custom_domain");
CREATE INDEX "websites_status_updated_at_idx" ON "websites"("status", "updated_at");

ALTER TABLE "websites"
ADD CONSTRAINT "websites_instance_id_fkey"
FOREIGN KEY ("instance_id") REFERENCES "instances"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
