# erp-next — ERPNext multi-tenant hosting platform

A small SaaS control plane that lets customers sign in with **Truemoi** and create
their own **ERPNext** sites on **one existing Frappe Bench deployment**. Sites are
provisioned with Frappe's built-in multitenancy: one shared application codebase,
one existing MariaDB server, and a separate database + site directory per customer.
Each ready ERP workspace can also have an optional public website on its own
dedicated Frappe site.

```
Hosting platform (this repo)                 Existing Frappe Bench (unchanged)
├── Truemoi OAuth (@truemoi/sdk)             ├── shared ERPNext application code
├── Customer dashboard                       ├── existing MariaDB
├── Platform API (Fastify)                    │   ├── customer-a database
├── Platform DB (PostgreSQL/Prisma)          │   └── customer-b database
└── Provisioning worker  ───────────────►     └── sites/
                                                  ├── a.apps.example.com/
                                                  └── b.apps.example.com/
```

The platform database stores **metadata only** (accounts, ownership, provisioning
state). Customer ERPNext business data never leaves each site's own database.

The Bench can be one you already run, **or** you can bring up the whole stack —
Frappe/ERPNext Bench included — with the bundled `docker-compose.yml` (see
[One-command stack](#one-command-stack)). Only the queued platforms' metadata is
backed up here; each site's own ERPNext data stays in MariaDB.

## Why this shape

- **No per-customer infrastructure.** The worker only calls supported `bench`
  commands against the deployment that already exists.
- **No shell.** Every external command is run with `execFile(file, args[])` with
  `shell: false`; nothing from the browser is ever interpolated into a command.
- **Ownership is enforced server-side** on every instance route, and the
  authenticated session is the only source of identity (a frontend-supplied user
  id is ignored).
- **The job queue lives in PostgreSQL** (`SELECT … FOR UPDATE SKIP LOCKED`), so no
  extra Redis/queue service is required and restarts never lose provisioning work.

## Requirements

- Node.js 20+ (developed on Node 24) and pnpm, for running the platform directly.
- PostgreSQL 14+ (Docker Compose provided for local use).
- An existing Frappe Bench with ERPNext installed, reachable by the worker — **or**
  Docker + Docker Compose to run the Bench from this repo.
- A Truemoi OAuth application (client id/secret) with this platform's callback
  registered as a redirect URI.

## One-command stack

> All deployment options (direct processes, single-host Compose, an existing
> reverse proxy, Dokploy, and Kubernetes) are compared in
> [`docs/deployment.md`](./docs/deployment.md).

`docker-compose.yml` runs the **entire** product — the Frappe/ERPNext Bench and the
hosting platform — on one host:

```bash
cp .env.example .env          # fill in Truemoi creds + secrets
pnpm stack:up                 # docker compose up -d --build
# API + dashboard:  http://localhost:${PLATFORM_API_PORT:-3000}
# Frappe ingress:   http://localhost:${FRAPPE_HTTP_PORT:-8080}
```

Every published host port is driven by an env var (`PLATFORM_API_PORT`,
`PLATFORM_DB_PORT`, `FRAPPE_HTTP_PORT`, `PLATFORM_TEST_DB_PORT`), so the stack can
share a host with other containers without editing `docker-compose.yml`. The
in-container ports stay fixed, so service-to-service networking is unaffected;
remember to keep `PUBLIC_BASE_URL` (and `TEST_DATABASE_URL`) in sync with any
ports you change.

Services are namespaced: `platform-*` for the hosting platform, `frappe-*` for the
Bench. Under the pinned Compose project name (`COMPOSE_PROJECT_NAME`, default
`erpnext`) containers appear as `erpnext-platform-api-1`, `erpnext-frappe-db-1`, etc.

| Service | Role |
| --- | --- |
| `platform-api` | Fastify API + dashboard (also runs `prisma migrate deploy` on boot). |
| `platform-worker` | Provisioning worker. Built **from the ERPNext image** so it has `bench` and the shared `sites` volume. |
| `platform-postgres` | Platform metadata database. |
| `frappe-backend`, `frappe-frontend`, `frappe-websocket` | Frappe web/app/ingress (`frappe-frontend` publishes `8080`). |
| `frappe-db` | Shared MariaDB; each site gets its own database on it. |
| `frappe-queue-short`, `frappe-queue-long`, `frappe-scheduler` | Frappe background workers/scheduler. |
| `frappe-redis-cache`, `frappe-redis-queue` | Frappe cache and queue brokers. |
| `frappe-configurator`, `frappe-create-site` | One-shot: configure `common_site_config.json`, then create `BOOTSTRAP_SITE`. |
| `platform-postgres-test` | Test-only DB on host port `5433` (opt-in integration test). |

The Frappe services follow the upstream
[`frappe_docker`](https://github.com/frappe/frappe_docker) `pwd.yml`; pin
`ERPNEXT_VERSION` in `.env` to the version you deploy. The bundled worker skips
Bench nginx setup because the separate `frappe-frontend` ingress routes by Host;
it checks site health over the internal Compose network.

### Deploying with `deploy.sh`

`deploy.sh` wraps the stack up with production guardrails. It checks Docker, then
checks that `.env` is production-ready (HTTPS `PUBLIC_BASE_URL`, a strong
`SESSION_COOKIE_SECRET`, non-placeholder DB/admin passwords, Truemoi settings and
a real `PROVISIONING_BASE_DOMAIN`). If values are missing it offers to
**auto-generate the secrets** and prompts you for the rest, then forces
`NODE_ENV=production` and `COOKIE_SECURE=true` before starting the services.

```bash
./deploy.sh                # interactive: fix missing values, confirm, deploy
./deploy.sh --auto         # auto-generate secrets, prompt only for the rest
./deploy.sh --auto -y      # non-interactive (fails if non-secret values are missing)
./deploy.sh --dry-run      # validate + print the plan; writes/starts nothing
./deploy.sh --force        # rotate all secrets
./deploy.sh --down         # stop the stack
```

| Flag | Effect |
| --- | --- |
| `-a`, `--auto` | Auto-generate secrets; prompt only for non-secret values. |
| `-y`, `--yes` | Skip the final confirmation. |
| `--force` | Regenerate all secrets (rotates credentials). |
| `--dry-run`, `--check` | Validate and print the plan; write/start nothing. |
| `--no-build` | Skip rebuilding images. |
| `--allow-insecure` | Permit an `http://` `PUBLIC_BASE_URL` (trusted staging only). |
| `--logs` | Follow `platform-api`/`platform-worker` logs after deploying. |
| `--down` | Stop the stack and exit. |

Generated secrets are written to `.env` (chmod `600`, gitignored). For a
confidential Truemoi client set `TRUEMOI_CLIENT_SECRET`; for a public client it can
stay empty.

### Deploying on Dokploy

Dokploy runs a Compose project and routes traffic with its own Traefik (which owns
80/443). Use the account's **Docker Compose** type, not Docker Stack.

1. Set every value from `.env.example` in Dokploy's **Environment** tab — Dokploy
   does not have your `.env` file.
2. Keep `docker-compose.yml` and `docker-compose.dokploy.yml` in the repository
   directory configured as the Compose file path. In **Advanced → Command**,
   start from Dokploy's displayed default command and add the overlay as a second
   `-f` file. For example, if the default command shows project
   `devlouix-erp-ucms77`, enter this as one line:

   ```text
   compose -p devlouix-erp-ucms77 -f ./docker-compose.yml -f ./docker-compose.dokploy.yml up -d --build --remove-orphans
   ```

   Dokploy prepends `docker`, so enter `compose`, not `docker compose`. Preserve
   your own project name, Compose paths, and any required options from the
   displayed default command. Do not add shell line continuations (`\`) or
   newlines; Dokploy rejects shell control characters in this field. A
   `COMPOSE_FILE` environment variable alone may not select the overlay when
   Dokploy supplies an explicit `-f` command. Redeploy after changing the
   command, then inspect **Preview Compose** to confirm both files were merged.
3. Set `PROVISIONING_BASE_DOMAIN` to the bare base domain (for example,
   `erpsite.devlouix.com`, not `*.erpsite.devlouix.com`). Set `PUBLIC_HOST`
   (bare platform hostname, e.g. `erp.example.com`), `DOKPLOY_NETWORK`
   (default `dokploy-network`) and the resolver names
   (`TRAEFIK_CERTRESOLVER`, `TRAEFIK_WILDCARD_CERTRESOLVER`).
4. DNS: point `*.${PROVISIONING_BASE_DOMAIN}` and `PUBLIC_HOST` at the Dokploy
   server.
5. Configure a **DNS-01** certificate resolver in Traefik (Cloudflare, Route53,
   …). The wildcard router requests one certificate for
   `*.${PROVISIONING_BASE_DOMAIN}`; HTTP-01 cannot issue wildcards.

The overlay exposes two routers: `Host(PUBLIC_HOST)` → `platform-api:3000`, and
`Host(*.PROVISIONING_BASE_DOMAIN)` → `frappe-frontend:8080` (with a wildcard TLS
cert). Dokploy's Domains form expects a single hostname and rejects wildcard
entries; this overlay defines the wildcard route with Traefik labels. Don't add
a duplicate sites route in the Domains tab. `platform-postgres-test` stays off
via its `test` profile.

## Public Website Builder

From a ready ERP workspace, open **Website** to create a public site from a
starter template. The owner can edit pages and reusable content sections, preview
drafts, publish or unpublish pages, update branding, and connect a separate
website domain after DNS verification. A website supports one primary domain and
up to 20 independently verified aliases; aliases permanently redirect to the
primary domain while preserving the requested path. Website domains route to the
Frappe frontend and do not replace the ERP workspace hostname. Deleting the ERP
workspace also removes its linked website site and website-domain routes.

The template gallery remains available in the builder. Applying a different
template replaces the site's pages; branding and domains are preserved, and a
live site publishes the replacement asynchronously. Until a homepage is
published, the public root shows an unindexed publication notice rather than a
Frappe login screen. Website editing stays in the ERP workspace's platform
builder; visitors do not need a Frappe account to view the public site.

Add the primary domain first, then add aliases from the website's domain panel.
Each hostname needs the displayed TXT verification record and must resolve to
the website ingress (typically with a CNAME; use your DNS provider's ALIAS/ANAME
record for an apex hostname). The primary domain cannot be detached while
aliases remain; remove aliases first.

Website page definitions and publishing state are stored in the platform
PostgreSQL database and synchronized as native Frappe Web Page documents on the
linked site. Custom HTML is allow-listed and sanitized; custom CSS is restricted
to `.custom-content` selectors and safe declarations. Custom JavaScript,
scripts, embeds, and external CSS resources are not supported. Portable platform
snapshots include website definitions and pages; restored domains require DNS
verification again and are not activated automatically. Include the platform
database and the shared Frappe `sites` volume in infrastructure-level backups to
preserve ERP business data and uploaded files.

## Quick start (run the platform directly)

```bash
cp .env.example .env          # then edit the values
# Set BACKUP_CREDENTIALS_ENCRYPTION_KEY to `openssl rand -base64 32` output;
# keep it stable and provide the same key to the API and worker.
pnpm install

# 1. Platform database
pnpm db:up                     # starts postgres + postgres-test
pnpm prisma:generate
pnpm prisma:deploy             # applies prisma/migrations

# 2. API + dashboard
pnpm dev                       # http://localhost:3000

# 3. Provisioning worker (usually a separate process / host)
pnpm worker
```

Then visit `http://localhost:3000`, click **Continue with Truemoi**, and create a
site from the dashboard.

## Environment variables

See [`.env.example`](./.env.example) for the full annotated list. The important
ones:

| Variable | Purpose |
| --- | --- |
| `PUBLIC_BASE_URL` | Public origin; OAuth redirect URI and CSRF origin check. |
| `DATABASE_URL` | PostgreSQL connection string for platform metadata. |
| `SESSION_COOKIE_SECRET` | ≥32 chars; reserved for signed-cookie use. |
| `TRUEMOI_CLIENT_ID` / `TRUEMOI_CLIENT_SECRET` | OAuth client. Secret only for confidential clients. |
| `TRUEMOI_AUTH_DOMAIN` / `TRUEMOI_API_URL` / `TRUEMOI_AUTH_REALM` | Truemoi endpoints (`@truemoi/sdk` config). |
| `TRUEMOI_ADMIN_ROLES` / `ADMIN_EMAILS` | Map Truemoi roles/emails to platform admins. |
| `PROVISIONING_BASE_DOMAIN` | Sites get `<slug>.<baseDomain>`; wildcard DNS required. |
| `BENCH_PATH` / `BENCH_BIN` | Bench directory and binary on the worker host. |
| `MARIADB_HOST` | MariaDB hostname passed to `bench new-site` as `--db-host` (for example, `frappe-db`). |
| `MARIADB_ROOT_PASSWORD` | MariaDB root password used by Bench; never logged. |
| `ERPNEXT_ADMIN_PASSWORD` | Legacy fallback for pre-existing provisioning jobs; new instances use their owner's password. |
| `BACKUP_CREDENTIALS_ENCRYPTION_KEY` | Required persistent base64-encoded 32-byte key used by API and worker for encrypted S3 and instance login credentials. Generate with `openssl rand -base64 32`; do not rotate without a credential migration. |

## Authentication (Truemoi)

The platform uses the **authorization code flow with PKCE** via `@truemoi/sdk`
(v0.0.5). Server-side flow:

1. `GET /auth/login` → `TruemoiOAuth.beginLogin()` generates state, PKCE verifier
   and nonce, registers the transaction with Truemoi (`POST /api/auth/state`), and
   stores it in `oauth_transactions`; the browser is redirected to the provider.
2. `GET /auth/callback` consumes the transaction **once** (so replays fail), calls
   `exchangeCode(code, redirectUri, codeVerifier, state, clientSecret)`, then
   `getUserInfo(accessToken)`.
3. The user is upserted keyed on the stable OAuth **subject** (`oauth_subject`),
   a platform session is created (opaque random token; only its SHA-256 hash is
   stored in the DB), and an httpOnly, SameSite=Lax cookie is set.

Register the redirect URI `${PUBLIC_BASE_URL}/auth/callback` in Truemoi. There is
no password-based auth in the platform.

## Roles, admin control and RBAC

- Every user has a platform `role` (`user` or `admin`).
- On each login the role is resolved from the Truemoi `role` claim
  (`TRUEMOI_ADMIN_ROLES`) and the `ADMIN_EMAILS` allow-list. A role granted
  manually in the platform database is preserved unless Truemoi explicitly grants
  admin — so operator promotions stick, but a revoked Truemoi admin is demoted.
- Admins can: list all users/instances, stop active provisioning, retry a failed
  provisioning job, change a user's role, disable/enable a user (disabling revokes all their sessions
  immediately), and read the audit log.
- Users can only ever see and manage their own instances. Cross-customer access
  returns **404** (not 403) so instance existence is not disclosed.
- See `src/auth/roles.ts`, `src/auth/middleware.ts`, `src/admin/adminService.ts`.

## Instance lifecycle

States: `queued → provisioning → installing → configuring → ready`, or `failed`.
Permanent deletion transitions through `deleting`.

- `POST /api/instances` validates the name, derives a strict `[a-z0-9-]` slug and
  `<slug>.<baseDomain>` hostname, requires an Administrator password to be set
  and confirmed, stores it encrypted, creates the instance as `queued`, and
  enqueues a job. No long work happens in the request.
- The worker claims one job atomically, then runs:
  `bench new-site` → `bench --site <s> install-app erpnext` (only if missing) →
  `bench --site <s> set-config host_name https://<hostname>` →
  optional `bench setup nginx` for deployments where Bench owns nginx →
  health check (`/api/method/ping`). In Compose the worker checks
  `http://frappe-frontend:8080` with the site hostname as the HTTP `Host` header;
  the frontend routes that hostname to the matching site via
  `FRAPPE_SITE_NAME_HEADER=$host`. The internal check uses Node's HTTP client
  because Fetch forbids overriding the `Host` header; without the tenant host,
  Frappe returns 404 for an unknown site. Only a passing health check marks the
  site `ready`.
- Provisioning jobs are persisted in PostgreSQL. The worker scans and claims due
  queued jobs immediately at startup and on every poll, so a platform or worker
  restart does not discard pending work. A running job whose lock is older than
  `PROVISION_LOCK_TIMEOUT_MS` is recovered: it is retried if attempts remain, or
  marked failed (including the instance status) when attempts are exhausted.
- Owners and admins can stop an active provisioning job from the instance page
  (admins can also stop from the admin instance list). Stop marks the job failed
  and prevents its worker from advancing the instance to ready. Any partial
  setup is left for a subsequent retry to clean up; stopping does not delete a
  ready site or its customer data.
- Failures record a **redacted** error, clean up the partial site, and retry with
  exponential backoff up to `PROVISION_MAX_ATTEMPTS`. Duplicate requests are prevented by
  unique `site_name`/`hostname`, a per-owner `Idempotency-Key`, and one active job
  per instance.
- ERPNext login is separate from platform sign-in: use username
  `Administrator` and the password supplied during instance creation. When the
  site is ready, its owner or an admin can reveal the saved password or queue a
  password change from the instance page. The current password stays active until
  Bench confirms the change. Passwords are encrypted with
  `BACKUP_CREDENTIALS_ENCRYPTION_KEY`, which must be the same persistent
  32-byte base64 key in API and worker deployments. Keep it backed up and do
  not rotate it without a credential migration.

- A ready instance can claim one custom hostname from its **Custom domain**
  panel. The owner publishes a tenant-specific TXT proof and a CNAME to the
  assigned platform hostname. The worker verifies ownership, configures the
  Frappe alias, then publishes an exact-host Traefik route through the watched
  file provider. Traefik obtains and renews HTTPS certificates. The
  hostname-to-tenant mapping is unique; deleting an instance is blocked until
  its custom domain has been detached.

### Custom domains on Dokploy

Custom domains are routed automatically without the Dokploy API. The platform
worker writes exact-host routes to a watched Traefik file-provider directory.
This requires one-time host-level Traefik setup; see
[Custom-domain ingress on Dokploy](./docs/deployment.md#custom-domains-for-tenant-sites).

1. In the instance's **Custom domain** panel, enter a hostname you control.
   Enter the hostname only, without `https://` or a page path.
2. Copy the displayed TXT ownership record and CNAME record into your DNS
   provider. For a root/apex domain, use an ALIAS/ANAME/CNAME-flattening record
   or A/AAAA records using the IP addresses returned for the assigned platform
   hostname. Disable DNS proxying while connecting so verification can see the
   platform ingress directly.
3. Select **Check DNS and continue** after publishing the records. If DNS has
   not propagated yet, the page explains what failed and you can retry later.
   After verification, the platform configures Frappe, installs the exact-host
   Traefik route, and requests a certificate from its configured resolver.
4. Follow the setup status on the instance page. When it shows **Connected**,
   open `https://<custom-hostname>`. Traefik must be reachable on ports 80/443
   and have persistent ACME storage.

To detach a hostname, use **Disconnect domain** and wait for removal to finish.
The worker removes the Traefik route before the Frappe alias; then remove the
hostname's DNS record.
Unknown hostnames never match a catch-all tenant route.

## Reverse proxy, DNS and TLS

- Create a wildcard DNS record `*.${PROVISIONING_BASE_DOMAIN}` → the server that
  runs nginx/Frappe.
- In Compose, the separate `frappe-frontend` uses the incoming Host header for
  site routing, so Bench nginx configuration/reload is skipped. Other topologies
  may set `PROVISION_ROUTING_MODE` to `best-effort` or `strict`; `bench setup
  nginx` generates files but does not reload a separately managed ingress.
- Terminate TLS with a wildcard certificate for `*.${PROVISIONING_BASE_DOMAIN}`
  at the existing reverse proxy (or via `bench setup lets-encrypt` if that matches
  your deployment). The platform itself should also be served over HTTPS in
  production; set `COOKIE_SECURE=true`.

## Backup, export and import

Platform state (users, instances and jobs) can be exported as a JSON snapshot and
imported into another platform deployment. It does **not** contain ERPNext
business data, audit history, sessions, OAuth transactions, or tokens. It does
include encrypted instance login-password ciphertext for recovery; restore
requires the same `BACKUP_CREDENTIALS_ENCRYPTION_KEY` used at export.

Tenant data is backed up separately using Bench's full backup (MariaDB database
and public/private files, plus Bench's site configuration needed for recovery).
A backup is accepted only when all four artifacts are present and non-empty, and
artifacts are published to the archive volume only after their copied sizes are
verified. Users can request one from the instance page;
administrators can enable daily or weekly automatic backups and configure an
S3-compatible endpoint, bucket, region, access key ID, and secret access key
through the admin panel. Credentials are encrypted with AES-256-GCM before they
are persisted in PostgreSQL and are never returned by the settings API. Set the
same `BACKUP_CREDENTIALS_ENCRYPTION_KEY` deployment secret on the API and worker;
generate it with `openssl rand -base64 32` and keep it backed up. S3 uploads also
request server-side AES-256 encryption. The site configuration contains database/encryption secrets,
so it is downloadable by administrators only; tenant owners can still download
the database and files. Local archives are retained on the persistent
`frappe-backups` volume. Automatic retention deletion is
disabled; off-host backup of the volume is still required for disaster recovery.
From a ready workspace's **Backups** tab, an owner can restore any completed
backup for that workspace by selecting it and typing the exact workspace
hostname. The worker first creates a safety backup, restores the database and
files while preserving current site configuration, then health-checks the site.
If restore or health verification fails, it attempts to roll back from the
safety backup; failed operations remain visible in workspace status and audit
history. Restores require a managed Administrator password and a compatible
Frappe/ERPNext version. Test disaster-recovery restores on a non-production
site before relying on them.
The backup-volume initializer assigns ownership to the official Frappe image's
runtime identity (UID 1000, GID 0); it uses numeric IDs because the production
image does not necessarily define a group named `frappe`.

Permanent instance deletion requires typing the exact hostname and confirming
again in the browser. Before `bench drop-site` runs, the worker creates and
verifies a full local site backup. If the backup fails, deletion does not proceed
and the job is retried. A pre-deletion archive remains visible to the site owner
and administrators after the instance record is removed.

- **Dashboard:** an admin opens `/admin` and uses the backup panel to download a
  snapshot, save a named snapshot, or restore from a file (with a dry-run preview).
- **HTTP API** (admin only): `GET /api/admin/backup/export`,
  `POST /api/admin/backup`, `GET /api/admin/backup`,
  `GET /api/admin/backup/:id/download`, `DELETE /api/admin/backup/:id`, and
  `POST /api/admin/backup/import` (body: `{ "snapshot": … }` or a bare snapshot).
- **CLI** (portable, works against any database):

  ```bash
  pnpm backup:export ./platform-backup.json
  pnpm backup:import ./platform-backup.json --dry-run
  pnpm backup:import ./platform-backup.json --base-domain new.example.com
  ```

Import is a **merge** keyed on OAuth subject and site name: existing records are
updated, new ones created, and nothing is deleted. Non-ready instances are
re-queued so the worker reconciles them against the target Bench, except instances
captured in `deleting` state; those are imported as failed for manual review and
are never automatically deleted or provisioned. A platform snapshot does not
contain the Frappe database or files, and importing one does not restore a
tenant site. Restore the corresponding full-site artifacts with a compatible
Bench/Frappe version before treating a previously-ready instance as available.
`--base-domain` rewrites every site hostname for a new domain. Treat snapshot
files as sensitive: they contain account emails and ownership.

## Where the worker runs

The worker needs filesystem access to the Bench directory, so run it **on the
Bench host** as a dedicated, least-privileged OS user (e.g. the Frappe user). If
the API runs elsewhere, the recommended split is: API + dashboard + PostgreSQL on
one host, worker on the Bench host, sharing the platform database. The bundled
compose stack does exactly this: `platform-worker` is built from the ERPNext
image and mounted on the shared `sites` volume; `platform-api` receives only a
read-only mount of the dedicated backup volume. Do not expose the Bench
directory or privileged credentials to customers.

## Security notes

- Ownership is checked on every instance API call; admins are the only exception.
- Site names/hostnames are restricted to a strict allow-list and reserved names
  (`www`, `api`, `admin`, …) are rejected.
- Database/administrator secrets are passed to `bench` as arguments, stripped from
  all stdout/stderr before logging, and never returned by the API.
- State-changing requests with a mismatched `Origin` are rejected (CSRF defence),
  and cookies are httpOnly + SameSite=Lax.
- **Isolation caveat:** separate databases and Frappe sites provide data separation
  and per-site access control, but they share one application process and one
  MariaDB server. This is **not** complete compute isolation. Customers cannot run
  arbitrary server commands or install arbitrary apps.

## API reference

All routes except `/auth/*` and `/login` require an authenticated session.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/instances` | Create an instance. Body includes `name`, `adminPassword`, and `confirmAdminPassword` (12–128 characters); optional `Idempotency-Key` header. Returns `201 { instance }`. |
| `GET` | `/api/instances` | List the caller's instances (all, for admins). |
| `GET` | `/api/instances/:id` | Get one instance (ownership enforced). |
| `GET` | `/api/instances/:id/credentials` | Recover the saved ERPNext `Administrator` login for a ready instance; response is non-cacheable. |
| `POST` | `/api/instances/:id/credentials` | Queue an Administrator password change. Body includes `adminPassword` and `confirmAdminPassword`. |
| `PATCH` | `/api/instances/:id` | Update the display name only; technical site name and URL are unchanged. |
| `DELETE` | `/api/instances/:id` | Queue permanent deletion; body must include `{ "confirmSiteName": "<exact hostname>" }`. A full backup is verified first. |
| `GET` | `/api/instances/:id/backups` | List full database/files backups for an owned instance. |
| `POST` | `/api/instances/:id/backups` | Queue a full Bench backup for an owned, ready instance. |
| `POST` | `/api/instances/:id/backups/restore` | Restore a completed same-workspace backup; body requires `backupId` and exact `confirmSiteName`. |
| `GET` | `/api/site-backups` | List backups visible to the caller, including archives of deleted sites. |
| `GET` | `/api/site-backups/:id/files/:kind` | Download the database, public-files, or private-files artifact. |
| `POST` | `/api/admin/instances/:id/retry` | Admin: re-queue a failed instance. |
| `GET` | `/api/admin/users` | Admin: list users. |
| `GET` | `/api/admin/instances` | Admin: list all instances. |
| `GET` / `PUT` | `/api/admin/site-backup-settings` | Admin: configure daily/weekly backups and the optional S3-compatible target. |
| `GET` | `/api/admin/site-backups` | Admin: list full-site backups, including pre-deletion archives. |
| `POST` | `/api/admin/users/:id/role` | Admin: `{ "role": "user" \| "admin" }`. |
| `POST` | `/api/admin/users/:id/disabled` | Admin: `{ "disabled": true \| false }`. |
| `GET` | `/api/admin/audit` | Admin: recent audit entries. |
| `GET` | `/api/admin/backup/export` | Admin: download a full JSON snapshot of platform state. |
| `POST` | `/api/admin/backup` | Admin: store a named snapshot in the platform DB. |
| `GET` | `/api/admin/backup` | Admin: list stored snapshots. |
| `GET` | `/api/admin/backup/:id/download` | Admin: download a stored snapshot. |
| `DELETE` | `/api/admin/backup/:id` | Admin: delete a stored snapshot. |
| `POST` | `/api/admin/backup/import` | Admin: merge a snapshot (`{ snapshot }` or bare); supports `dryRun`, `baseDomainOverride`. |

## Testing

```bash
pnpm test          # unit + HTTP tests against an in-memory store (no DB needed)
pnpm typecheck

# Optional: run the Prisma integration test against a real PostgreSQL
TEST_DATABASE_URL=postgresql://erpnext:erpnext@localhost:5433/erpnext_platform_test pnpm test
```

Covered by tests: OAuth state validation and replay rejection, session
protection, role resolution, cross-customer isolation, admin authorization,
duplicate-request/idempotency, name validation, the full provisioning happy path,
retry/backoff, exhausted-failure cleanup, secret redaction, command construction
(no shell interpolation), and backup export/import (admin-only, sessions/tokens
excluded, dry-run, idempotent merge, base-domain override).

## Deployment checklist

1. Provision PostgreSQL and run `pnpm prisma:deploy` (the compose `platform-api`
   does this automatically on boot).
2. Set all variables from `.env.example`; use real secrets and `NODE_ENV=production`.
3. Run the API behind TLS (`pnpm start` or `pnpm stack:up`, or your process manager).
4. Run `pnpm worker` on the Bench host (or the `platform-worker` container).
5. Ensure wildcard DNS + TLS for `*.${PROVISIONING_BASE_DOMAIN}`.
6. Register `${PUBLIC_BASE_URL}/auth/callback` in Truemoi and set an admin role/email.
7. Sign in, create a site, confirm it reaches `ready` and opens over HTTPS.
8. Take an initial `pnpm backup:export` and schedule periodic snapshots; test a
   `pnpm backup:import … --dry-run` restore on a spare instance.
9. Configure the S3 target and worker secrets if required, and ensure the
   `frappe-backups` volume is included in off-host disaster recovery.

## Out of scope (by design)

Billing/subscriptions, payments, multiple ERPNext servers or scheduling,
Kubernetes, dedicated infrastructure per customer, and analytics/metering.
