CREATE TABLE "website_domain_aliases" (
    "id" TEXT NOT NULL,
    "website_id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "verification_token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_at" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "website_domain_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "website_domain_aliases_domain_key" ON "website_domain_aliases"("domain");
CREATE INDEX "website_domain_aliases_website_id_status_idx" ON "website_domain_aliases"("website_id", "status");

ALTER TABLE "website_domain_aliases"
ADD CONSTRAINT "website_domain_aliases_website_id_fkey"
FOREIGN KEY ("website_id") REFERENCES "websites"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
