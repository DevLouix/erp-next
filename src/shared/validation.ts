import { z } from 'zod';

export const RESERVED_SUBDOMAINS = new Set([
  'www',
  'api',
  'admin',
  'auth',
  'login',
  'app',
  'apps',
  'bench',
  'cdn',
  'static',
  'assets',
  'mail',
  'smtp',
  'imap',
  'erp',
  'frappe',
  'platform',
  'status',
  'health',
  'root',
  'system',
]);

export const RESERVED_PAGE_SLUGS = new Set([
  'api',
  'assets',
  'files',
  'app',
  'desk',
  'login',
  'logout',
  'website',
  'robots',
  'sitemap',
]);

export const WEBSITE_TEMPLATES = [
  'professional-services',
  'modern-manufacturing',
  'retail-commerce',
  'consulting-studio',
] as const;

export const WEBSITE_BLOCK_TYPES = [
  'hero',
  'logo-strip',
  'feature-grid',
  'stats',
  'split-content',
  'testimonials',
  'case-studies',
  'pricing',
  'faq',
  'cta',
  'contact',
  'custom-content',
] as const;

export function slugifyCompanyName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return cleaned || 'workspace';
}

export function deriveSiteNaming(
  companyName: string,
  baseDomain: string,
  suffix?: string,
): { slug: string; siteName: string; hostname: string } {
  let slug = slugifyCompanyName(companyName);
  if (RESERVED_SUBDOMAINS.has(slug)) {
    slug = `${slug}-erp`;
  }
  const finalSlug = suffix ? `${slug}-${suffix}`.slice(0, 56) : slug;
  const hostname = `${finalSlug}.${baseDomain}`;
  return {
    slug: finalSlug,
    siteName: hostname,
    hostname,
  };
}

export function normalizeCustomDomain(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
  const domainRegex = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  if (!domainRegex.test(cleaned)) {
    throw new Error('Enter a valid fully-qualified domain name (e.g. erp.acme.com)');
  }
  return cleaned;
}

export function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
  valid: boolean;
} {
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^a-zA-Z0-9]/.test(password)) score += 1;

  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'];
  return {
    score,
    label: password.length < 12 ? 'Use at least 12 characters' : labels[score] ?? 'Strong',
    valid: password.length >= 12 && password.length <= 128,
  };
}

export function generateStrongPassword(length = 20): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+';
  const all = upper + lower + digits + symbols;
  const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)] ?? chars[0];
  const required = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  const rest = Array.from({ length: Math.max(0, length - required.length) }, () => pick(all));
  return [...required, ...rest].sort(() => Math.random() - 0.5).join('');
}

export const createInstanceSchema = z
  .object({
    companyName: z.string().trim().min(2, 'Company name must be at least 2 characters').max(100),
    adminPassword: z.string().min(12, 'Password must be at least 12 characters').max(128),
    confirmAdminPassword: z.string().min(1, 'Please confirm the administrator password'),
  })
  .refine((v) => v.adminPassword === v.confirmAdminPassword, {
    message: 'Administrator passwords do not match',
    path: ['confirmAdminPassword'],
  });

export const updateInstanceSchema = z.object({
  companyName: z.string().trim().min(2, 'Company name must be at least 2 characters').max(100),
});

export const rotateCredentialsSchema = z
  .object({
    adminPassword: z.string().min(12, 'Password must be at least 12 characters').max(128),
    confirmAdminPassword: z.string().min(1, 'Please confirm the administrator password'),
  })
  .refine((v) => v.adminPassword === v.confirmAdminPassword, {
    message: 'Administrator passwords do not match',
    path: ['confirmAdminPassword'],
  });

export const domainBodySchema = z.object({
  domain: z.string().trim().min(4).max(253),
});

export const confirmSiteSchema = z.object({
  confirmSiteName: z.string().trim().min(1, 'Confirm the exact workspace hostname'),
});

export const restoreBackupSchema = z.object({
  backupId: z.string().min(1),
  confirmSiteName: z.string().trim().min(1),
});

export const createWebsiteSchema = z.object({
  templateId: z.enum(WEBSITE_TEMPLATES),
});

export const websiteSettingsSchema = z.object({
  title: z.string().trim().min(1, 'Site title is required').max(120),
  tagline: z.string().trim().max(240),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Accent color must be a 6-digit hex code'),
  logoUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((v) => v === '' || /^https:\/\/[^\s]+$/i.test(v), 'Logo URL must start with https://'),
});

export const pageSettingsSchema = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and hyphens only')
    .refine((v) => !RESERVED_PAGE_SLUGS.has(v), 'This page slug is reserved'),
  metaTitle: z.string().trim().max(160),
  metaDescription: z.string().trim().max(320),
});

export const websiteBlockSchema = z.object({
  id: z.string().min(1),
  type: z.enum(WEBSITE_BLOCK_TYPES),
  eyebrow: z.string().max(120),
  heading: z.string().max(240),
  body: z.string().max(4000),
  ctaLabel: z.string().max(80),
  ctaHref: z.string().max(512),
  imageUrl: z.string().max(2048),
  imageAlt: z.string().max(240),
  customHtml: z.string().max(20000),
  customCss: z.string().max(10000),
  items: z.array(
    z.object({
      title: z.string().max(160),
      body: z.string().max(1000),
      meta: z.string().max(160),
    }),
  ),
});

export const websitePageSchema = pageSettingsSchema.extend({
  id: z.string().min(1),
  blocks: z.array(websiteBlockSchema),
});

export const siteBackupSettingsSchema = z.object({
  automaticEnabled: z.boolean(),
  intervalHours: z.union([z.literal(24), z.literal(168)]),
  s3Endpoint: z.string().trim().nullable().optional().transform((v) => v || null),
  s3Bucket: z.string().trim().nullable().optional().transform((v) => v || null),
  s3Region: z.string().trim().nullable().optional().transform((v) => v || null),
  s3AccessKeyId: z.string().max(1024).optional(),
  s3SecretAccessKey: z.string().max(4096).optional(),
  clearS3Credentials: z.boolean().optional(),
});

export const ERP_APP_CATALOG = [
  { id: 'erpnext', name: 'ERPNext Core', category: 'Finance & Supply Chain', description: 'Accounting, inventory, purchasing, sales, manufacturing, and projects.' },
  { id: 'hrms', name: 'Frappe HR & Payroll', category: 'People Operations', description: 'Employee lifecycle, shift scheduling, leave approvals, and automated payroll.' },
  { id: 'payments', name: 'Payments Gateway', category: 'Finance', description: 'Unified Stripe, Razorpay, PayPal, and SEPA payment reconciliation.' },
  { id: 'webshop', name: 'B2B & Retail Webshop', category: 'Commerce', description: 'ERP-synced storefront catalog, shopping cart, and customer portal.' },
  { id: 'helpdesk', name: 'Customer Helpdesk', category: 'Support', description: 'SLA-driven ticketing, email ingestion, and knowledge base.' },
  { id: 'lms', name: 'Frappe Learning', category: 'Enablement', description: 'Internal onboarding courses, assessments, and certifications.' },
  { id: 'insights', name: 'Frappe Insights BI', category: 'Analytics', description: 'Cross-doctype SQL query builder, executive charts, and scheduled digests.' },
  { id: 'posawesome', name: 'POS Awesome', category: 'Retail', description: 'Offline-capable point of sale synced with warehouse stock levels.' },
] as const;

export const SCALING_TIER_SPECS = {
  starter: { tier: 'starter', label: 'Starter', workers: 2, maxConnections: 40, storageQuotaGb: 25, summary: '2 Gunicorn workers · 25 GB NVMe' },
  growth: { tier: 'growth', label: 'Growth', workers: 4, maxConnections: 120, storageQuotaGb: 100, summary: '4 Gunicorn workers · 100 GB NVMe' },
  enterprise: { tier: 'enterprise', label: 'Enterprise', workers: 8, maxConnections: 300, storageQuotaGb: 500, summary: '8 Gunicorn workers · 500 GB NVMe' },
} as const;

export const installAppSchema = z.object({
  appId: z.enum(['erpnext', 'hrms', 'payments', 'webshop', 'helpdesk', 'lms', 'insights', 'posawesome']),
});

export const updateScalingSchema = z.object({
  tier: z.enum(['starter', 'growth', 'enterprise']),
});

export const createWebhookSchema = z.object({
  name: z.string().trim().min(2, 'Webhook name is required').max(80),
  url: z
    .string()
    .trim()
    .url('Enter a valid HTTPS webhook endpoint')
    .refine((v) => /^https:\/\//i.test(v), 'Webhook endpoint must use HTTPS'),
  events: z.array(z.string().min(1)).min(1, 'Select at least one event topic'),
});
