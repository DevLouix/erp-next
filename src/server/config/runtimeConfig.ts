import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const boolString = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === '') return defaultValue;
      return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
    });

const intString = (defaultValue: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? defaultValue : Number.parseInt(v, 10)))
    .refine((n) => Number.isFinite(n), 'must be an integer');

const runtimeEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: intString(3000),
  SERVE_STATIC: boolString(false),
  PUBLIC_BASE_URL: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  BACKUP_CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),
  PROVISIONING_BASE_DOMAIN: z.string().min(1).default('apps.erp-control.io'),

  // Real Frappe Bench worker settings
  BENCH_RUNNER_MODE: z.enum(['auto', 'real', 'simulated']).default('auto'),
  BENCH_PATH: z.string().default('/home/frappe/frappe-bench'),
  BENCH_BIN: z.string().default('bench'),
  MARIADB_HOST: z.string().optional(),
  MARIADB_ROOT_PASSWORD: z.string().optional(),
  ERPNEXT_ADMIN_PASSWORD: z.string().optional(),
  PROVISION_MAX_ATTEMPTS: intString(5),
  PROVISION_LOCK_TIMEOUT_MS: intString(15 * 60_000),
  PROVISION_ROUTING_MODE: z.enum(['strict', 'best-effort', 'skip']).default('best-effort'),
  WORKER_POLL_INTERVAL_MS: intString(600),
  HEALTHCHECK_BASE_URL: z.string().optional(),
  HEALTHCHECK_TIMEOUT_MS: intString(120_000),
  HEALTHCHECK_INTERVAL_MS: intString(5_000),

  // Platform object & file storage
  STORAGE_PATH: z.string().optional(),
  STORAGE_MAX_FILE_MB: intString(20),
  STORAGE_PUBLIC_BASE_URL: z.string().optional(),

  // Traefik custom domain ingress
  CUSTOM_DOMAIN_INGRESS_MODE: z.enum(['disabled', 'traefik-file']).default('disabled'),
  CUSTOM_DOMAIN_ROUTES_DIR: z.string().default('/var/lib/erpnext/custom-domain-routes'),
  CUSTOM_DOMAIN_UPSTREAM_URL: z.string().default('http://frappe-frontend:8080'),
  WEBSITE_DOMAIN_UPSTREAM_URL: z.string().default('http://frappe-frontend:8080'),
  CUSTOM_DOMAIN_CERT_RESOLVER: z.string().regex(/^[A-Za-z0-9_-]+$/).default('letsencrypt'),
  CUSTOM_DOMAIN_HTTP_ENTRYPOINT: z.string().regex(/^[A-Za-z0-9_-]+$/).default('web'),
  CUSTOM_DOMAIN_HTTPS_ENTRYPOINT: z.string().regex(/^[A-Za-z0-9_-]+$/).default('websecure'),

  // Truemoi OAuth & Session
  SESSION_COOKIE_SECRET: z.string().optional(),
  SESSION_COOKIE_NAME: z.string().default('erpnext_platform_session'),
  SESSION_TTL_HOURS: intString(24 * 7),
  COOKIE_SECURE: boolString(false),
  PLATFORM_ADMIN_PASSCODE: z.string().optional(),
  ALLOW_INSECURE_OPERATOR_SANDBOX: boolString(false),
  TRUEMOI_CLIENT_ID: z.string().optional(),
  TRUEMOI_CLIENT_SECRET: z.string().optional(),
  TRUEMOI_AUTH_DOMAIN: z.string().optional(),
  TRUEMOI_API_URL: z.string().default('https://api.truemoi.com'),
  TRUEMOI_AUTH_REALM: z.string().default('truemoi'),
  TRUEMOI_SCOPES: z.string().default('openid email profile offline_access'),
  TRUEMOI_ADMIN_ROLES: csv,
  ADMIN_EMAILS: csv,
});

export interface RuntimeConfig extends Omit<z.infer<typeof runtimeEnvSchema>, 'BACKUP_CREDENTIALS_ENCRYPTION_KEY'> {
  BACKUP_CREDENTIALS_ENCRYPTION_KEY: string;
  persistenceMode: 'prisma' | 'memory';
  provisioningMode: 'frappe-bench' | 'simulated';
  ingressMode: 'traefik-file' | 'disabled';
  authMode: 'truemoi-oauth' | 'operator-session';
  isProduction: boolean;
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const parsed = runtimeEnvSchema.parse(env);
  const hasDatabase = Boolean(parsed.DATABASE_URL && parsed.DATABASE_URL.trim().length > 0);
  const hasBenchCredentials = Boolean(
    parsed.MARIADB_ROOT_PASSWORD &&
      parsed.MARIADB_ROOT_PASSWORD !== 'change-me' &&
      parsed.ERPNEXT_ADMIN_PASSWORD,
  );
  const useRealBench =
    parsed.BENCH_RUNNER_MODE === 'real' ||
    (parsed.BENCH_RUNNER_MODE === 'auto' && hasBenchCredentials);
  const hasOAuth = Boolean(
    parsed.TRUEMOI_CLIENT_ID &&
      parsed.TRUEMOI_CLIENT_ID !== 'your-truemoi-client-id' &&
      parsed.TRUEMOI_AUTH_DOMAIN,
  );
  const isProduction = parsed.NODE_ENV === 'production';
  const configuredEncryptionKey = parsed.BACKUP_CREDENTIALS_ENCRYPTION_KEY?.trim() ?? '';
  if (isProduction && hasDatabase && !configuredEncryptionKey) {
    console.warn(
      '[security] BACKUP_CREDENTIALS_ENCRYPTION_KEY is not configured; using ephemeral key for this process.',
    );
  }
  const encryptionKey =
    configuredEncryptionKey || randomBytes(32).toString('hex');

  return {
    ...parsed,
    BACKUP_CREDENTIALS_ENCRYPTION_KEY: encryptionKey,
    COOKIE_SECURE: env.COOKIE_SECURE !== undefined ? parsed.COOKIE_SECURE : isProduction,
    persistenceMode: hasDatabase ? 'prisma' : 'memory',
    provisioningMode: useRealBench ? 'frappe-bench' : 'simulated',
    ingressMode: parsed.CUSTOM_DOMAIN_INGRESS_MODE,
    authMode: hasOAuth ? 'truemoi-oauth' : 'operator-session',
    isProduction,
  };
}
