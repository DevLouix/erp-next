import type {
  WebsiteBlock,
  WebsiteBlockType,
  WebsiteFontPairing,
  WebsiteHeaderStyle,
  WebsiteNavLink,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
  WebsiteTemplateId,
  WebsiteThemePreset,
  WebsiteTrailingSlashMode,
} from './types.js';

export interface WebsiteTemplateMeta {
  id: WebsiteTemplateId;
  name: string;
  description: string;
  accentColor: string;
  pages: Array<{
    slug: string;
    title: string;
    metaDescription: string;
    blocks: Array<Omit<WebsiteBlock, 'id'>>;
  }>;
}

export function newWebsiteBlock(type: WebsiteBlockType, id: string): WebsiteBlock {
  const labels: Record<WebsiteBlockType, string> = {
    hero: 'Operational clarity from quote to cash',
    'logo-strip': 'Trusted by high-growth teams',
    'feature-grid': 'Built for modern operations',
    stats: 'Measurable operational lift',
    'split-content': 'Connected directly to your ERP ledger',
    testimonials: 'What our customers say',
    'case-studies': 'Customer outcomes',
    pricing: 'Transparent plans that scale with you',
    faq: 'Frequently asked questions',
    cta: 'Ready to streamline operations?',
    contact: 'Speak with our team',
    'custom-content': 'Custom section',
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

function block(
  type: WebsiteBlockType,
  values: Partial<Omit<WebsiteBlock, 'id' | 'type'>> = {},
): Omit<WebsiteBlock, 'id'> {
  const base = newWebsiteBlock(type, '');
  return {
    type: base.type,
    eyebrow: values.eyebrow ?? base.eyebrow,
    heading: values.heading ?? base.heading,
    body: values.body ?? base.body,
    ctaLabel: values.ctaLabel ?? base.ctaLabel,
    ctaHref: values.ctaHref ?? base.ctaHref,
    imageUrl: values.imageUrl ?? base.imageUrl,
    imageAlt: values.imageAlt ?? base.imageAlt,
    customHtml: values.customHtml ?? base.customHtml,
    customCss: values.customCss ?? base.customCss,
    items: values.items ?? base.items,
  };
}

const TEMPLATES: WebsiteTemplateMeta[] = [
  {
    id: 'professional-services',
    name: 'Professional Services',
    description: 'Trust-led layout for consulting, finance, legal, and B2B advisory firms.',
    accentColor: '#1F5E43',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Practical advisory and operational execution backed by live ERP workflows.',
        blocks: [
          block('hero', {
            eyebrow: 'Advisory & Delivery',
            heading: 'Make your next operational move with confidence',
            body: 'Clear engagements, real-time project accounting, and a senior delivery team from blueprint to handover.',
            ctaLabel: 'Book a consultation',
            ctaHref: '/contact',
          }),
          block('logo-strip', {
            heading: 'Trusted by mid-market finance and operations teams',
            items: [
              { title: 'Northbridge Logistics', body: '', meta: '' },
              { title: 'Vanguard Precision', body: '', meta: '' },
              { title: 'Kestrel Capital', body: '', meta: '' },
            ],
          }),
          block('feature-grid', {
            heading: 'Expertise made measurable',
            items: [
              {
                title: 'Unified Project Accounting',
                body: 'Track billable milestones, retainer burn, and revenue recognition inside one ledger.',
                meta: '',
              },
              {
                title: 'Senior Delivery Leads',
                body: 'Work directly with principals who understand supply chain, tax, and compliance.',
                meta: '',
              },
              {
                title: 'Client Portal Ready',
                body: 'Share live invoices, deliverables, and support tickets straight from ERPNext.',
                meta: '',
              },
            ],
          }),
          block('cta', {
            heading: 'Let us scope your roadmap',
            body: 'Share your current operational bottlenecks and receive an implementation timeline.',
            ctaLabel: 'Contact our team',
            ctaHref: '/contact',
          }),
        ],
      },
      {
        slug: 'services',
        title: 'Services',
        metaDescription: 'Explore advisory, implementation, and managed operations capabilities.',
        blocks: [
          block('hero', {
            eyebrow: 'Practice Areas',
            heading: 'Services structured around measurable outcomes',
            body: 'Every engagement connects executive strategy directly to repeatable daily processes.',
          }),
          block('pricing', {
            heading: 'Engagement models',
            items: [
              { title: 'Diagnostic Sprint', body: '2-week process audit and target architecture plan.', meta: '$4,500 fixed' },
              { title: 'Core Rollout', body: 'End-to-end ERP configuration, data migration, and team training.', meta: '$12,000 / phase' },
              { title: 'Managed Retainer', body: 'Ongoing optimization, custom reports, and quarterly close support.', meta: '$2,800 / mo' },
            ],
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Connect with our consulting desk.',
        blocks: [
          block('contact', {
            eyebrow: 'Get in touch',
            heading: 'Start a conversation with our partners',
            body: 'Inquiries route straight into our ERPNext CRM lead pipeline for same-day response.',
            ctaLabel: 'Submit inquiry',
            ctaHref: '#inquiry',
          }),
        ],
      },
    ],
  },
  {
    id: 'modern-manufacturing',
    name: 'Modern Manufacturing',
    description: 'Precision industrial catalog with BOM capabilities, quality specs, and RFQ intake.',
    accentColor: '#1E40AF',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'ISO-certified contract manufacturing with real-time shop floor visibility.',
        blocks: [
          block('hero', {
            eyebrow: 'Precision Manufacturing',
            heading: 'Engineered components delivered on schedule',
            body: 'Multi-axis machining, automated quality inspection, and live batch traceability linked to ERPNext.',
            ctaLabel: 'Request a quote',
            ctaHref: '/contact',
          }),
          block('stats', {
            heading: 'Production benchmarks',
            items: [
              { title: '99.4%', body: 'On-time shipment rate across 140+ active SKUs', meta: 'Last 12 months' },
              { title: '±0.005mm', body: 'Verified CNC tolerance on aerospace alloys', meta: 'CMM inspected' },
              { title: '48 hrs', body: 'Standard engineering turnaround on DFM quotes', meta: 'RFQ SLA' },
            ],
          }),
          block('feature-grid', {
            heading: 'Shop-floor capabilities',
            items: [
              { title: 'Multi-Level BOMs', body: 'Full revision control and automated material requirement planning.', meta: '' },
              { title: 'Lot & Serial Traceability', body: 'End-to-end genealogy from raw billet receipt to final shipment.', meta: '' },
              { title: 'Quality Inspection Gates', body: 'Inline SPC checks documented prior to warehouse release.', meta: '' },
            ],
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Request Quote',
        metaDescription: 'Upload specifications or request a production run.',
        blocks: [
          block('contact', {
            eyebrow: 'RFQ Desk',
            heading: 'Send your drawings and target volumes',
            body: 'RFQs sync directly with our ERPNext Quotation and BOM estimating workflow.',
          }),
        ],
      },
    ],
  },
  {
    id: 'retail-commerce',
    name: 'Retail & Commerce',
    description: 'Clean storefront backed by live ERP inventory, multi-warehouse fulfillment, and pricing.',
    accentColor: '#B45309',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Direct-to-buyer storefront synchronized with real-time warehouse stock.',
        blocks: [
          block('hero', {
            eyebrow: 'Direct Storefront',
            heading: 'Curated essentials, live stock accuracy',
            body: 'Every order reserves warehouse inventory immediately and triggers automated dispatch tracking.',
            ctaLabel: 'Browse catalog',
            ctaHref: '/catalog',
          }),
          block('feature-grid', {
            heading: 'Why buyers reorder with us',
            items: [
              { title: 'Real-Time Stock Sync', body: 'Zero overselling with instant bin-level inventory reservation.', meta: '' },
              { title: 'Tiered Wholesale Pricing', body: 'Automatic price lists for retail and trade accounts.', meta: '' },
              { title: 'Instant Tax & Invoicing', body: 'Compliant PDF invoices generated on checkout.', meta: '' },
            ],
          }),
        ],
      },
      {
        slug: 'catalog',
        title: 'Catalog',
        metaDescription: 'Featured product lines synchronized from Item Master.',
        blocks: [
          block('case-studies', {
            heading: 'Featured product collections',
            items: [
              { title: 'Core Workspace Hardware', body: 'Modular aluminum mounts, hubs, and desk systems.', meta: 'In stock · 48h dispatch' },
              { title: 'Bulk Trade Packs', body: 'Pre-kitted pallets with volume discount pricing rules.', meta: 'Trade accounts' },
            ],
          }),
        ],
      },
    ],
  },
  {
    id: 'consulting-studio',
    name: 'Consulting Studio',
    description: 'Editorial studio presence with case studies, team principles, and retainer packages.',
    accentColor: '#334155',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        metaDescription: 'Independent systems architecture and enterprise transformation studio.',
        blocks: [
          block('hero', {
            eyebrow: 'Systems Architecture',
            heading: 'Design systems that scale without complexity',
            body: 'We partner with leadership teams to unify fragmented operational tools into resilient platforms.',
            ctaLabel: 'View case studies',
            ctaHref: '/work',
          }),
          block('testimonials', {
            heading: 'Client perspectives',
            items: [
              {
                title: 'We consolidated four legacy tools into one unified ERP workflow in eight weeks.',
                body: 'Elena Vance, COO at Meridian Freight',
                meta: 'Verified engagement',
              },
            ],
          }),
        ],
      },
      {
        slug: 'work',
        title: 'Work',
        metaDescription: 'Selected enterprise modernization outcomes.',
        blocks: [
          block('case-studies', {
            heading: 'Selected transformations',
            items: [
              { title: 'Meridian Freight Group', body: 'Cut month-end close from 14 days to 3 days with automated inter-company journals.', meta: 'Logistics' },
              { title: 'Solis BioLabs', body: 'Implemented batch-tracked procurement and cold-chain warehouse controls.', meta: 'Life Sciences' },
            ],
          }),
        ],
      },
    ],
  },
];

export function listWebsiteTemplates(): WebsiteTemplateMeta[] {
  return TEMPLATES;
}

export function getWebsiteTemplate(id: WebsiteTemplateId): WebsiteTemplateMeta {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
}

export function createTemplatePages(templateId: WebsiteTemplateId, idFactory: () => string): WebsitePage[] {
  const tpl = getWebsiteTemplate(templateId);
  return tpl.pages.map((page) => ({
    id: idFactory(),
    slug: page.slug,
    title: page.title,
    metaTitle: page.title,
    metaDescription: page.metaDescription,
    blocks: page.blocks.map((b) => ({
      ...b,
      id: idFactory(),
      items: b.items.map((item) => ({ ...item })),
    })),
  }));
}

export function normalizeWebsiteBlock(raw: unknown, fallbackId = 'blk_0'): WebsiteBlock {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawType = typeof rec.type === 'string' ? rec.type : 'hero';
  const base = newWebsiteBlock(rawType as WebsiteBlockType, typeof rec.id === 'string' && rec.id ? rec.id : fallbackId);
  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  return {
    ...base,
    id: typeof rec.id === 'string' && rec.id ? rec.id : base.id,
    type: base.type,
    eyebrow: typeof rec.eyebrow === 'string' ? rec.eyebrow : '',
    heading: typeof rec.heading === 'string' ? rec.heading : base.heading,
    body: typeof rec.body === 'string' ? rec.body : '',
    ctaLabel: typeof rec.ctaLabel === 'string' ? rec.ctaLabel : '',
    ctaHref: typeof rec.ctaHref === 'string' ? rec.ctaHref : '',
    imageUrl: typeof rec.imageUrl === 'string' ? rec.imageUrl : '',
    imageAlt: typeof rec.imageAlt === 'string' ? rec.imageAlt : '',
    customHtml: typeof rec.customHtml === 'string' ? rec.customHtml : '',
    customCss: typeof rec.customCss === 'string' ? rec.customCss : '',
    items: rawItems.map((it) => {
      const item = it && typeof it === 'object' ? (it as Record<string, unknown>) : {};
      return {
        title: typeof item.title === 'string' ? item.title : '',
        body: typeof item.body === 'string' ? item.body : '',
        meta: typeof item.meta === 'string' ? item.meta : '',
      };
    }),
  };
}

export function normalizeWebsitePages(rawPages: unknown): WebsitePage[] {
  if (!Array.isArray(rawPages)) return [];
  return rawPages.map((raw, pageIdx) => {
    const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    // Support both unified `blocks` and legacy `draftBlocks` / `publishedBlocks` stored in Postgres
    const rawBlocks = Array.isArray(rec.blocks)
      ? rec.blocks
      : Array.isArray(rec.draftBlocks)
        ? rec.draftBlocks
        : Array.isArray(rec.publishedBlocks)
          ? rec.publishedBlocks
          : [];
    const slug =
      typeof rec.slug === 'string' && rec.slug.trim()
        ? rec.slug.trim()
        : pageIdx === 0
          ? 'home'
          : `page-${pageIdx + 1}`;
    const title =
      typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : slug === 'home' ? 'Home' : slug;
    return {
      id: typeof rec.id === 'string' && rec.id ? rec.id : `pg_${pageIdx}`,
      slug,
      title,
      metaTitle: typeof rec.metaTitle === 'string' ? rec.metaTitle : title,
      metaDescription: typeof rec.metaDescription === 'string' ? rec.metaDescription : '',
      blocks: rawBlocks.map((b, blkIdx) => normalizeWebsiteBlock(b, `blk_${pageIdx}_${blkIdx}`)),
    };
  });
}

const THEME_SET = new Set<WebsiteThemePreset>([
  'editorial-light',
  'executive-slate',
  'warm-stone',
  'high-contrast',
]);
const FONT_SET = new Set<WebsiteFontPairing>([
  'jakarta-dm',
  'playfair-source',
  'manrope-mono',
  'bricolage-public',
]);
const HEADER_SET = new Set<WebsiteHeaderStyle>(['sticky', 'minimal', 'static']);
const SLASH_SET = new Set<WebsiteTrailingSlashMode>(['ignore', 'strip', 'append']);

export function defaultWebsiteSiteSettings(
  websiteTitle = '',
  tagline = '',
): WebsiteSiteSettings {
  return {
    homePageSlug: 'home',
    themePreset: 'editorial-light',
    fontPairing: 'jakarta-dm',
    headerStyle: 'sticky',
    showHeaderCta: true,
    headerCtaLabel: 'Contact us',
    headerCtaHref: '/contact',
    customNavLinks: [],
    footerText: websiteTitle ? `${websiteTitle}${tagline ? ` · ${tagline}` : ''}` : '',
    footerLinks: [],
    faviconUrl: '',
    ogImageUrl: '',
    searchEngineIndexing: true,
    trailingSlashMode: 'ignore',
    announcementEnabled: false,
    announcementText: '',
    announcementHref: '',
    analyticsId: '',
    customCss: '',
  };
}

function normalizeNavLinks(raw: unknown): WebsiteNavLink[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const label = typeof rec.label === 'string' ? rec.label.trim() : '';
      const href = typeof rec.href === 'string' ? rec.href.trim() : '';
      if (!label || !href) return null;
      return {
        label: label.slice(0, 48),
        href: href.slice(0, 512),
        ...(rec.external ? { external: true } : {}),
      };
    })
    .filter((v): v is WebsiteNavLink => v !== null)
    .slice(0, 12);
}

export function normalizeWebsiteSiteSettings(
  raw: unknown,
  fallbackTitle = '',
  fallbackTagline = '',
): WebsiteSiteSettings {
  const defaults = defaultWebsiteSiteSettings(fallbackTitle, fallbackTagline);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const rec = raw as Record<string, unknown>;
  const homeSlug =
    typeof rec.homePageSlug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rec.homePageSlug.trim())
      ? rec.homePageSlug.trim()
      : defaults.homePageSlug;

  return {
    homePageSlug: homeSlug,
    themePreset: THEME_SET.has(rec.themePreset as WebsiteThemePreset)
      ? (rec.themePreset as WebsiteThemePreset)
      : defaults.themePreset,
    fontPairing: FONT_SET.has(rec.fontPairing as WebsiteFontPairing)
      ? (rec.fontPairing as WebsiteFontPairing)
      : defaults.fontPairing,
    headerStyle: HEADER_SET.has(rec.headerStyle as WebsiteHeaderStyle)
      ? (rec.headerStyle as WebsiteHeaderStyle)
      : defaults.headerStyle,
    showHeaderCta:
      typeof rec.showHeaderCta === 'boolean' ? rec.showHeaderCta : defaults.showHeaderCta,
    headerCtaLabel:
      typeof rec.headerCtaLabel === 'string' ? rec.headerCtaLabel : defaults.headerCtaLabel,
    headerCtaHref:
      typeof rec.headerCtaHref === 'string' ? rec.headerCtaHref : defaults.headerCtaHref,
    customNavLinks: normalizeNavLinks(rec.customNavLinks),
    footerText: typeof rec.footerText === 'string' ? rec.footerText : defaults.footerText,
    footerLinks: normalizeNavLinks(rec.footerLinks),
    faviconUrl: typeof rec.faviconUrl === 'string' ? rec.faviconUrl : '',
    ogImageUrl: typeof rec.ogImageUrl === 'string' ? rec.ogImageUrl : '',
    searchEngineIndexing:
      typeof rec.searchEngineIndexing === 'boolean' ? rec.searchEngineIndexing : true,
    trailingSlashMode: SLASH_SET.has(rec.trailingSlashMode as WebsiteTrailingSlashMode)
      ? (rec.trailingSlashMode as WebsiteTrailingSlashMode)
      : defaults.trailingSlashMode,
    announcementEnabled: Boolean(rec.announcementEnabled),
    announcementText: typeof rec.announcementText === 'string' ? rec.announcementText : '',
    announcementHref: typeof rec.announcementHref === 'string' ? rec.announcementHref : '',
    analyticsId: typeof rec.analyticsId === 'string' ? rec.analyticsId : '',
    customCss: typeof rec.customCss === 'string' ? rec.customCss : '',
  };
}

export function normalizeWebsiteRedirects(raw: unknown): WebsiteRedirectRule[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry, idx) => {
      const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const sourceRaw = typeof rec.sourcePath === 'string' ? rec.sourcePath.trim() : '';
      const targetRaw = typeof rec.targetUrl === 'string' ? rec.targetUrl.trim() : '';
      if (!sourceRaw || !targetRaw) return null;
      const sourcePath = sourceRaw.startsWith('/') ? sourceRaw.toLowerCase() : `/${sourceRaw.toLowerCase()}`;
      return {
        id: typeof rec.id === 'string' && rec.id ? rec.id : `redir_${idx}`,
        sourcePath,
        targetUrl: targetRaw,
        statusCode: (rec.statusCode === 302 ? 302 : 301) as 301 | 302,
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
        preserveQuery: typeof rec.preserveQuery === 'boolean' ? rec.preserveQuery : true,
      };
    })
    .filter((r): r is WebsiteRedirectRule => r !== null);
}

export function resolveHomePageSlug(pages: WebsitePage[], configuredSlug?: string): string {
  if (configuredSlug && pages.some((p) => p.slug === configuredSlug)) {
    return configuredSlug;
  }
  if (pages.some((p) => p.slug === 'home')) return 'home';
  return pages[0]?.slug ?? 'home';
}


