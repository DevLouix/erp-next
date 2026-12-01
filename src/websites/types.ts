import { z } from 'zod';
import { sanitizeWebsiteCss, sanitizeWebsiteHtml } from './customContent.js';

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

export const WEBSITE_TEMPLATES = [
  'professional-services',
  'saas',
  'agency',
  'local-business',
] as const;

export type WebsiteTemplateId = (typeof WEBSITE_TEMPLATES)[number];
export type WebsiteBlockType = (typeof WEBSITE_BLOCK_TYPES)[number];
export type WebsiteStatus = 'draft' | 'published';
export type WebsiteDomainStatus = 'pending' | 'configuring' | 'active' | 'failed' | 'removing';
export type WebsiteSiteStatus = 'queued' | 'provisioning' | 'ready' | 'publishing' | 'failed';

const safeLink = z.string().trim().max(2048).refine(
  (value) => value === '' || value.startsWith('/') && !value.startsWith('//') ||
    /^https:\/\/[^\s]+$/i.test(value) ||
    /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(value) ||
    /^tel:\+?[0-9(). -]{3,30}$/i.test(value),
  'Use a local path, HTTPS URL, email link, or phone link',
);
const blockItemSchema = z.object({
  title: z.string().trim().max(180),
  body: z.string().trim().max(1200),
  meta: z.string().trim().max(180),
});
const RESERVED_PAGE_SLUGS = new Set(['index', 'assets', 'files', 'api', 'login', 'desk', 'app', 'private', 'public']);
export const websiteBlockSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(WEBSITE_BLOCK_TYPES),
  eyebrow: z.string().trim().max(100),
  heading: z.string().trim().max(180),
  body: z.string().trim().max(3000),
  ctaLabel: z.string().trim().max(80),
  ctaHref: safeLink,
  imageUrl: z.string().trim().max(2048).refine(
    (value) => value === '' || /^https:\/\/[^\s]+$/i.test(value),
    'Images must use an HTTPS URL',
  ),
  imageAlt: z.string().trim().max(240).default(''),
  customHtml: z.string().max(8000).default(''),
  customCss: z.string().max(4000).default('').transform((value, context) => {
    try {
      return sanitizeWebsiteCss(value);
    } catch (error) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: error instanceof Error ? error.message : 'Custom CSS is invalid',
      });
      return z.NEVER;
    }
  }),
  items: z.array(blockItemSchema).max(16),
}).transform((block) => ({
  ...block,
  customHtml: sanitizeWebsiteHtml(block.customHtml),
}));
export type WebsiteBlock = z.infer<typeof websiteBlockSchema>;

export const websitePageSchema = z.object({
  id: z.string().min(1).max(64),
  slug: z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine((value) => !RESERVED_PAGE_SLUGS.has(value), 'This page URL is reserved'),
  title: z.string().trim().min(1).max(120),
  metaTitle: z.string().trim().max(160),
  metaDescription: z.string().trim().max(320),
  draftBlocks: z.array(websiteBlockSchema).min(1).max(32),
  publishedBlocks: z.array(websiteBlockSchema).max(32).nullable(),
  status: z.enum(['draft', 'published']),
  publishedAt: z.coerce.date().nullable(),
});
export type WebsitePage = z.infer<typeof websitePageSchema>;

export const websiteSchema = z.object({
  id: z.string().min(1),
  instanceId: z.string().min(1),
  siteName: z.string().min(1).max(253),
  hostname: z.string().min(1).max(253),
  siteStatus: z.enum(['queued', 'provisioning', 'ready', 'publishing', 'failed']),
  siteError: z.string().nullable(),
  slug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  templateId: z.enum(WEBSITE_TEMPLATES),
  title: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(240),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  logoUrl: z.string().trim().max(2048).refine(
    (value) => value === '' || /^https:\/\/[^\s]+$/i.test(value),
    'Logo must use an HTTPS URL',
  ),
  status: z.enum(['draft', 'published']),
  pages: z.array(websitePageSchema).min(1).max(40),
  customDomain: z.string().nullable(),
  customDomainVerificationToken: z.string().nullable(),
  customDomainStatus: z.enum(['pending', 'configuring', 'active', 'failed', 'removing']).nullable(),
  customDomainCreatedAt: z.coerce.date().nullable(),
  customDomainVerifiedAt: z.coerce.date().nullable(),
  customDomainError: z.string().nullable(),
  version: z.number().int().min(1),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Website = z.infer<typeof websiteSchema>;

export const createWebsiteBody = z.object({
  templateId: z.enum(WEBSITE_TEMPLATES),
});

export const switchWebsiteTemplateBody = z.object({
  templateId: z.enum(WEBSITE_TEMPLATES),
});

export const websiteSettingsBody = z.object({
  title: z.string().trim().min(1).max(120),
  tagline: z.string().trim().max(240),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  logoUrl: z.string().trim().max(2048).refine(
    (value) => value === '' || /^https:\/\/[^\s]+$/i.test(value),
    'Logo must use an HTTPS URL',
  ),
});

export const websiteDomainBody = z.object({
  domain: z.string().trim().min(1).max(253),
});

export const pageSettingsBody = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine((value) => !RESERVED_PAGE_SLUGS.has(value), 'This page URL is reserved'),
  metaTitle: z.string().trim().max(160),
  metaDescription: z.string().trim().max(320),
});

export function newWebsiteBlock(type: WebsiteBlockType, id: string): WebsiteBlock {
  const labels: Record<WebsiteBlockType, string> = {
    hero: 'A clear promise customers understand',
    'logo-strip': 'Trusted by ambitious teams',
    'feature-grid': 'A better way to work',
    stats: 'Results that matter',
    'split-content': 'Built around your needs',
    testimonials: 'What customers say',
    'case-studies': 'Customer success stories',
    pricing: 'Plans that grow with you',
    faq: 'Frequently asked questions',
    cta: 'Ready to get started?',
    contact: 'Let’s talk',
    'custom-content': 'Custom content',
  };
  return {
    id,
    type,
    eyebrow: '',
    heading: labels[type],
    body: '',
    ctaLabel: '',
    ctaHref: '',
    imageUrl: '',
    imageAlt: '',
    customHtml: '',
    customCss: '',
    items: [],
  };
}
