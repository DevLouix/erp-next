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
  'saas-platform',
  'luxury-editorial',
  'retail-commerce',
  'professional-services',
  'modern-manufacturing',
  'consulting-studio',
  'hospitality-venue',
  'docs-changelog',
] as const;

export const WEBSITE_BLOCK_TYPES = [
  'hero',
  'bento-grid',
  'product-showcase',
  'gallery',
  'feature-grid',
  'split-content',
  'stats',
  'comparison-table',
  'timeline',
  'pricing',
  'testimonials',
  'case-studies',
  'team',
  'logo-strip',
  'video-embed',
  'faq',
  'newsletter',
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

export const WEBSITE_THEME_PRESETS = [
  'editorial-light',
  'executive-slate',
  'warm-stone',
  'high-contrast',
  'obsidian-noir',
  'midnight-emerald',
  'nordic-frost',
  'cobalt-studio',
] as const;

export const WEBSITE_FONT_PAIRINGS = [
  'jakarta-dm',
  'playfair-source',
  'manrope-mono',
  'bricolage-public',
  'outfit-jakarta',
  'cormorant-dm',
] as const;

export const WEBSITE_HEADER_STYLES = ['sticky', 'minimal', 'static'] as const;
export const WEBSITE_HEADER_LAYOUTS = ['left', 'centered', 'split'] as const;
export const WEBSITE_NAV_MODES = ['pages-and-custom', 'custom-only', 'pages-only'] as const;
export const WEBSITE_FOOTER_LAYOUTS = ['simple', 'columns', 'centered'] as const;
export const WEBSITE_TRAILING_SLASH_MODES = ['ignore', 'strip', 'append'] as const;
export const WEBSITE_CORNER_RADII = ['sharp', 'balanced', 'soft'] as const;
export const WEBSITE_BUTTON_STYLES = ['pill', 'rounded', 'square'] as const;
export const WEBSITE_BLOCK_SURFACES = ['default', 'muted', 'contrast', 'accent'] as const;
export const WEBSITE_BLOCK_ALIGNS = ['left', 'center'] as const;
export const WEBSITE_BLOCK_PADDINGS = ['compact', 'standard', 'spacious'] as const;
export const WEBSITE_SOCIAL_PLATFORMS = [
  'linkedin',
  'x',
  'github',
  'youtube',
  'instagram',
  'website',
] as const;

function isSafeLinkHref(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  if (v.startsWith('#')) return true;
  return /^(https?:|mailto:|tel:)/i.test(v);
}

export function isSafeMediaUrlOrEmpty(value: string): boolean {
  const v = value.trim();
  if (v === '') return true;
  if (/^https:\/\/[^\s]+$/i.test(v)) return true;
  if (
    (v.startsWith('/media/') || v.startsWith('/files/')) &&
    !v.startsWith('//') &&
    !/[\s\\<>'"]/.test(v) &&
    !v.includes('..')
  ) {
    return true;
  }
  return false;
}

export function isSafeCustomCss(value: string): boolean {
  if (!value) return true;
  const lower = value.toLowerCase();
  return (
    !lower.includes('<') &&
    !lower.includes('expression(') &&
    !lower.includes('javascript:') &&
    !lower.includes('@import')
  );
}

export function normalizeRedirectSourcePath(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '/';
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      cleaned = new URL(cleaned).pathname;
    } catch {
      return '/';
    }
  }
  const withoutQuery = cleaned.split('?')[0]?.split('#')[0] ?? cleaned;
  let normalized = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.toLowerCase();
}

export const websiteNavLinkSchema = z.object({
  label: z.string().trim().min(1, 'Link label is required').max(48),
  href: z
    .string()
    .trim()
    .min(1, 'Link destination is required')
    .max(512)
    .refine(isSafeLinkHref, 'Link must be a relative path (/...) or http(s)/mailto/tel URL'),
  external: z.boolean().optional(),
});

export const websiteFooterColumnSchema = z.object({
  heading: z.string().trim().min(1, 'Column heading is required').max(48),
  links: z.array(websiteNavLinkSchema).max(8, 'Maximum 8 links per footer column'),
});

export const websiteSocialLinkSchema = z.object({
  platform: z.enum(WEBSITE_SOCIAL_PLATFORMS),
  url: z
    .string()
    .trim()
    .min(1, 'Social URL is required')
    .max(512)
    .refine((v) => /^https?:\/\/[^\s]+$/i.test(v), 'Social URL must start with http(s)://'),
  label: z.string().trim().max(48).optional(),
});

export const websiteSiteSettingsSchema = z.object({
  homePageSlug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Home page slug must be lowercase alphanumeric')
    .optional(),
  themePreset: z.enum(WEBSITE_THEME_PRESETS).optional(),
  fontPairing: z.enum(WEBSITE_FONT_PAIRINGS).optional(),
  headerStyle: z.enum(WEBSITE_HEADER_STYLES).optional(),
  showHeader: z.boolean().optional(),
  headerLayout: z.enum(WEBSITE_HEADER_LAYOUTS).optional(),
  headerNavMode: z.enum(WEBSITE_NAV_MODES).optional(),
  headerShowLogo: z.boolean().optional(),
  headerShowTitle: z.boolean().optional(),
  showHeaderCta: z.boolean().optional(),
  headerCtaLabel: z.string().trim().max(48).optional(),
  headerCtaHref: z
    .string()
    .trim()
    .max(512)
    .refine(isSafeLinkHref, 'Header CTA URL must start with /, #, https://, or http://')
    .optional(),
  headerSecondaryCtaLabel: z.string().trim().max(48).optional(),
  headerSecondaryCtaHref: z
    .string()
    .trim()
    .max(512)
    .refine(isSafeLinkHref, 'Header secondary link must start with /, #, https://, or http://')
    .optional(),
  customNavLinks: z.array(websiteNavLinkSchema).max(12, 'Maximum 12 header links').optional(),
  showFooter: z.boolean().optional(),
  footerLayout: z.enum(WEBSITE_FOOTER_LAYOUTS).optional(),
  footerDescription: z.string().trim().max(320).optional(),
  footerColumns: z.array(websiteFooterColumnSchema).max(4, 'Maximum 4 footer columns').optional(),
  footerSocialLinks: z.array(websiteSocialLinkSchema).max(8, 'Maximum 8 social links').optional(),
  footerShowNewsletter: z.boolean().optional(),
  footerText: z.string().trim().max(240).optional(),
  footerLinks: z.array(websiteNavLinkSchema).max(12, 'Maximum 12 footer links').optional(),
  preFooterEnabled: z.boolean().optional(),
  preFooterEyebrow: z.string().trim().max(80).optional(),
  preFooterHeading: z.string().trim().max(160).optional(),
  preFooterBody: z.string().trim().max(600).optional(),
  preFooterCtaLabel: z.string().trim().max(48).optional(),
  preFooterCtaHref: z
    .string()
    .trim()
    .max(512)
    .refine(isSafeLinkHref, 'Pre-footer CTA URL must start with /, #, https://, or http://')
    .optional(),
  preFooterSecondaryCtaLabel: z.string().trim().max(48).optional(),
  preFooterSecondaryCtaHref: z
    .string()
    .trim()
    .max(512)
    .refine(isSafeLinkHref, 'Pre-footer secondary URL must start with /, #, https://, or http://')
    .optional(),
  preFooterSurface: z.enum(WEBSITE_BLOCK_SURFACES).optional(),
  showBackToTop: z.boolean().optional(),
  cookieBannerEnabled: z.boolean().optional(),
  cookieBannerText: z.string().trim().max(280).optional(),
  faviconUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(isSafeMediaUrlOrEmpty, 'Favicon URL must be https:// or a platform /media/ asset')
    .optional(),
  ogImageUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(isSafeMediaUrlOrEmpty, 'Social Share Image URL must be https:// or a platform /media/ asset')
    .optional(),
  searchEngineIndexing: z.boolean().optional(),
  trailingSlashMode: z.enum(WEBSITE_TRAILING_SLASH_MODES).optional(),
  announcementEnabled: z.boolean().optional(),
  announcementText: z.string().trim().max(180).optional(),
  announcementHref: z
    .string()
    .trim()
    .max(512)
    .refine(isSafeLinkHref, 'Announcement link must start with /, #, https://, or http://')
    .optional(),
  analyticsId: z
    .string()
    .trim()
    .max(80)
    .refine(
      (v) =>
        v === '' ||
        /^G-[A-Z0-9]{4,16}$/i.test(v) ||
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(v),
      'Enter a GA4 Measurement ID (G-XXXXXXXX) or analytics domain',
    )
    .optional(),
  customCss: z
    .string()
    .max(20000)
    .refine(isSafeCustomCss, 'Custom CSS cannot contain HTML tags, @import, or script expressions')
    .optional(),
  cornerRadius: z.enum(WEBSITE_CORNER_RADII).optional(),
  buttonStyle: z.enum(WEBSITE_BUTTON_STYLES).optional(),
});

export const websiteSettingsSchema = z.object({
  title: z.string().trim().min(1, 'Site title is required').max(120),
  tagline: z.string().trim().max(240),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Accent color must be a 6-digit hex code'),
  logoUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(isSafeMediaUrlOrEmpty, 'Logo URL must be https:// or a platform /media/ asset'),
  siteSettings: websiteSiteSettingsSchema.optional(),
});

export const websiteRedirectRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    sourcePath: z
      .string()
      .trim()
      .min(1, 'Source path is required')
      .max(256)
      .transform(normalizeRedirectSourcePath)
      .refine(
        (v) =>
          v !== '/' &&
          !v.startsWith('/api') &&
          !v.startsWith('/auth') &&
          !v.startsWith('/sites/') &&
          !/\s/.test(v),
        'Source path must be a clean sub-path (e.g. /old-page or /blog/*) and cannot override platform routes',
      )
      .refine(
        (v) => !v.includes('*') || /^\/(?:[^*]*)\*$/.test(v),
        'Wildcard (*) may only be placed at the end of a redirect path (e.g. /blog/*)',
      ),
    targetUrl: z
      .string()
      .trim()
      .min(1, 'Target URL or path is required')
      .max(1024)
      .refine(
        (v) => (v.startsWith('/') && !v.startsWith('//')) || /^https?:\/\/[^\s]+$/i.test(v),
        'Target must start with / (relative path) or http(s)://',
      ),
    statusCode: z.union([z.literal(301), z.literal(302)]),
    enabled: z.boolean(),
    preserveQuery: z.boolean(),
  })
  .refine(
    (rule) => {
      if (!rule.targetUrl.startsWith('/')) return true;
      const targetNorm = normalizeRedirectSourcePath(rule.targetUrl);
      return targetNorm !== rule.sourcePath;
    },
    { message: 'Redirect rule cannot point directly to itself', path: ['targetUrl'] },
  );

export const websiteRedirectsSchema = z
  .array(websiteRedirectRuleSchema)
  .max(100, 'Maximum of 100 redirect rules per website')
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    const activeTargets = new Map<string, string>();
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i]!;
      if (seen.has(rule.sourcePath)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate redirect source path "${rule.sourcePath}"`,
          path: [i, 'sourcePath'],
        });
      }
      seen.add(rule.sourcePath);
      if (rule.enabled && rule.targetUrl.startsWith('/')) {
        activeTargets.set(rule.sourcePath, normalizeRedirectSourcePath(rule.targetUrl));
      }
    }
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i]!;
      if (!rule.enabled || !rule.targetUrl.startsWith('/')) continue;
      const dest = normalizeRedirectSourcePath(rule.targetUrl);
      const hop = activeTargets.get(dest);
      if (hop === rule.sourcePath) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Redirect loop detected between "${rule.sourcePath}" and "${dest}"`,
          path: [i, 'targetUrl'],
        });
      }
    }
  });

export const websiteInquirySchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name').max(100),
  email: z.string().trim().email('Please enter a valid email address').max(180),
  company: z.string().trim().max(120).optional().default(''),
  message: z.string().trim().min(5, 'Please include a short message').max(2000),
  source: z.enum(['contact', 'newsletter', 'api']).optional().default('contact'),
});

export const updateWebsiteInquirySchema = z.object({
  status: z.enum(['new', 'contacted', 'qualified', 'archived']),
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
  hideInNav: z.boolean().optional(),
  hideHeader: z.boolean().optional(),
  hideFooter: z.boolean().optional(),
  hideAnnouncement: z.boolean().optional(),
  hidePreFooter: z.boolean().optional(),
});

export const websiteBlockSchema = z.object({
  id: z.string().min(1),
  type: z.enum(WEBSITE_BLOCK_TYPES),
  eyebrow: z.string().max(120),
  heading: z.string().max(240),
  body: z.string().max(4000),
  ctaLabel: z.string().max(80),
  ctaHref: z.string().max(512),
  imageUrl: z
    .string()
    .max(2048)
    .refine(isSafeMediaUrlOrEmpty, 'Block image URL must be https:// or a platform /media/ asset'),
  imageAlt: z.string().max(240),
  customHtml: z.string().max(20000),
  customCss: z.string().max(10000),
  variant: z.string().max(48).optional(),
  surface: z.enum(WEBSITE_BLOCK_SURFACES).optional(),
  align: z.enum(WEBSITE_BLOCK_ALIGNS).optional(),
  secondaryCtaLabel: z.string().max(80).optional(),
  secondaryCtaHref: z.string().max(512).optional(),
  embedUrl: z.string().max(2048).optional(),
  hidden: z.boolean().optional(),
  anchorId: z
    .string()
    .trim()
    .max(64)
    .regex(/^(?:[a-z0-9][a-z0-9-]*)?$/i, 'Anchor ID may only contain letters, numbers, and hyphens')
    .optional(),
  padding: z.enum(WEBSITE_BLOCK_PADDINGS).optional(),
  items: z.array(
    z.object({
      title: z.string().max(160),
      body: z.string().max(1000),
      meta: z.string().max(160),
      badge: z.string().max(80).optional(),
      imageUrl: z
        .string()
        .max(2048)
        .refine(isSafeMediaUrlOrEmpty, 'Item image URL must be https:// or a platform /media/ asset')
        .optional(),
      href: z.string().max(512).optional(),
      ctaLabel: z.string().max(60).optional(),
      highlighted: z.boolean().optional(),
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

export const STORAGE_SCOPES = ['workspace', 'website', 'platform'] as const;
export const STORAGE_VISIBILITIES = ['public', 'private'] as const;
export const STORAGE_FOLDERS = ['media', 'documents', 'brand', 'archives', 'general'] as const;

export const updateStorageFileSchema = z.object({
  visibility: z.enum(STORAGE_VISIBILITIES).optional(),
  folder: z.enum(STORAGE_FOLDERS).optional(),
  filename: z.string().trim().min(1).max(160).optional(),
});

export const importWebsiteBundleSchema = z.object({
  expectedVersion: z.number().int().min(1),
  mode: z.enum(['replace-all', 'pages-only', 'design-only']).optional().default('replace-all'),
  bundle: z.unknown(),
});

export const workspacePackageImportSchema = z.object({
  mode: z.enum(['replace-all', 'pages-only', 'design-only']).optional().default('replace-all'),
  importCompanyName: z.boolean().optional().default(true),
  bundle: z.unknown(),
});

export const copyStorageFileSchema = z.object({
  targetInstanceId: z.string().trim().min(1, 'Select a destination workspace'),
  visibility: z.enum(STORAGE_VISIBILITIES).optional(),
  folder: z.enum(STORAGE_FOLDERS).optional(),
  syncToFrappe: z.boolean().optional(),
});

