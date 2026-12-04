import type {
  WebsiteBlock,
  WebsiteBlockAlign,
  WebsiteBlockPadding,
  WebsiteBlockSurface,
  WebsiteBlockType,
  WebsiteButtonStyle,
  WebsiteCornerRadius,
  WebsiteFontPairing,
  WebsiteFooterColumn,
  WebsiteFooterLayout,
  WebsiteHeaderLayout,
  WebsiteHeaderStyle,
  WebsiteNavLink,
  WebsiteNavMode,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
  WebsiteSocialLink,
  WebsiteSocialPlatform,
  WebsiteTemplateId,
  WebsiteThemePreset,
  WebsiteTrailingSlashMode,
} from './types.js';

export interface WebsiteTemplateMeta {
  id: WebsiteTemplateId;
  name: string;
  category: string;
  description: string;
  accentColor: string;
  tagline: string;
  recommendedSettings: Partial<WebsiteSiteSettings>;
  pages: Array<{
    slug: string;
    title: string;
    metaDescription: string;
    blocks: Array<Omit<WebsiteBlock, 'id'>>;
  }>;
}

export interface WebsiteBlockVariantOption {
  value: string;
  label: string;
}

export const BLOCK_VARIANT_OPTIONS: Partial<Record<WebsiteBlockType, WebsiteBlockVariantOption[]>> = {
  hero: [
    { value: 'split-right', label: 'Split (Visual Right)' },
    { value: 'centered', label: 'Centered Showcase' },
    { value: 'editorial-full', label: 'Editorial Asymmetric' },
  ],
  'bento-grid': [
    { value: 'asymmetric', label: 'Asymmetric Bento' },
    { value: 'three-up', label: 'Uniform 3-Column' },
  ],
  'product-showcase': [
    { value: 'cards', label: 'Catalog Grid' },
    { value: 'featured', label: 'Featured + Grid' },
  ],
  gallery: [
    { value: 'editorial', label: 'Editorial Grid' },
    { value: 'wide', label: 'Widescreen Showcase' },
  ],
  'split-content': [
    { value: 'media-left', label: 'Visual Left' },
    { value: 'media-right', label: 'Visual Right' },
  ],
  pricing: [
    { value: 'tiers', label: 'Plan Comparison' },
    { value: 'retainer', label: 'Service Packages' },
  ],
  timeline: [
    { value: 'steps', label: 'Numbered Process' },
    { value: 'releases', label: 'Release Log' },
  ],
  'comparison-table': [
    { value: 'matrix', label: 'Two-Column Matrix' },
    { value: 'specs', label: 'Specification Table' },
  ],
};

function makeEmptyBlock(type: WebsiteBlockType, id: string): WebsiteBlock {
  return {
    id,
    type,
    eyebrow: '',
    heading: '',
    body: '',
    ctaLabel: '',
    ctaHref: '',
    imageUrl: '',
    imageAlt: '',
    customHtml: '',
    customCss: '',
    items: [],
    variant: '',
    surface: 'default',
    align: 'left',
    secondaryCtaLabel: '',
    secondaryCtaHref: '',
    embedUrl: '',
    hidden: false,
    anchorId: '',
    padding: 'standard',
  };
}

export function newWebsiteBlock(type: WebsiteBlockType, id: string): WebsiteBlock {
  const presets: Record<WebsiteBlockType, Partial<Omit<WebsiteBlock, 'id' | 'type'>>> = {
    hero: {
      eyebrow: 'Platform Overview',
      heading: 'Operational clarity built for ambitious teams',
      body: 'Unify customer experiences, commerce workflows, and real-time operational records in one cohesive digital flagship.',
      ctaLabel: 'Get started',
      ctaHref: '/contact',
      secondaryCtaLabel: 'Explore capabilities',
      secondaryCtaHref: '#capabilities',
      variant: 'split-right',
      surface: 'default',
      align: 'left',
    },
    'bento-grid': {
      eyebrow: 'Architecture',
      heading: 'Every workflow engineered to work together',
      body: 'Combine modular capabilities into one cohesive experience without sacrificing speed or brand craft.',
      variant: 'asymmetric',
      surface: 'default',
      items: [
        {
          title: 'Unified Operational Core',
          body: 'Synchronize catalog pricing, orders, and customer inquiries directly with live records so teams never reconcile CSVs.',
          meta: 'Real-time sync',
          badge: '01 Core',
          highlighted: true,
        },
        {
          title: 'Edge Routing & Redirects',
          body: 'Zero-downtime 301/302 rules, custom domains, and clean canonical URLs out of the box.',
          meta: 'Sub-20ms edge',
          badge: '02 Delivery',
        },
        {
          title: 'Structured Data & SEO',
          body: 'Automatic XML sitemaps, OpenGraph metadata, and granular indexing controls per domain.',
          meta: 'Search ready',
          badge: '03 Discovery',
        },
        {
          title: 'Direct Lead Capture',
          body: 'Forms and newsletter signups post straight to your CRM pipeline with validation and audit trail.',
          meta: 'Zero third-party glue',
          badge: '04 Pipeline',
        },
      ],
    },
    'product-showcase': {
      eyebrow: 'Featured Releases',
      heading: 'Crafted products ready for immediate order',
      body: 'Transparent availability, technical specifications, and streamlined direct ordering.',
      variant: 'featured',
      surface: 'default',
      items: [
        {
          title: 'Flagship Pro Edition',
          body: 'Precision-engineered centerpiece built for demanding daily workloads with extended warranty.',
          meta: '$1,290 · In stock',
          badge: 'Signature',
          ctaLabel: 'Request quote',
          href: '/contact',
          highlighted: true,
        },
        {
          title: 'Studio Modular Kit',
          body: 'Expandable multi-unit bundle tailored for growing teams and multi-location rollouts.',
          meta: '$640 · Ships in 48h',
          badge: 'Bestseller',
          ctaLabel: 'View specs',
          href: '/contact',
        },
        {
          title: 'Enterprise Fleet Pack',
          body: 'Pre-configured 10-unit deployment kit with dedicated onboarding and SLA support.',
          meta: '$4,800 · Trade pricing',
          badge: 'Volume',
          ctaLabel: 'Order kit',
          href: '/contact',
        },
      ],
    },
    gallery: {
      eyebrow: 'Visual Showcase',
      heading: 'Selected spaces, installations, and finishes',
      body: 'Inspect detail at full scale across recent commissions and flagship environments.',
      variant: 'editorial',
      surface: 'muted',
      items: [
        {
          title: 'Zurich Flagship Atelier',
          body: 'Architectural millwork paired with acoustic timber ceilings and natural daylighting.',
          meta: 'Commercial Interior · 2026',
          badge: 'Zurich',
        },
        {
          title: 'Series IV Precision Housing',
          body: 'Bead-blasted anodized enclosure machined to ±0.01mm tolerances in small batches.',
          meta: 'Industrial Design · Batch 14',
          badge: 'Hardware',
        },
        {
          title: 'Kyoto Tea & Listening Room',
          body: 'Hand-troweled lime plaster, charred cedar joinery, and custom brass hardware.',
          meta: 'Hospitality · 420 sqm',
          badge: 'Kyoto',
        },
      ],
    },
    'feature-grid': {
      eyebrow: 'Capabilities',
      heading: 'Built for modern operations',
      body: 'Clear foundations that scale effortlessly from first launch to global multi-brand footprint.',
      items: [
        {
          title: 'Real-Time Synchronization',
          body: 'Every storefront update and inquiry flows seamlessly between your public flagship and core ERP.',
          meta: 'Always current',
          badge: 'Sync',
        },
        {
          title: 'Multi-Domain Orchestration',
          body: 'Attach primary domains and regional aliases with isolated routing from admin workspaces.',
          meta: 'Global DNS',
          badge: 'Scale',
        },
        {
          title: 'Performance by Default',
          body: 'Clean semantic HTML, font subsetting, and tabular numeric precision on every screen.',
          meta: '99+ Core Vitals',
          badge: 'Speed',
        },
      ],
    },
    'split-content': {
      eyebrow: 'Deep Integration',
      heading: 'Connected directly to your operational ledger',
      body: 'Eliminate brittle middleware and manual exports. Customer inquiries create CRM leads, product listings reflect true stock, and redirects keep legacy equity intact.',
      ctaLabel: 'Explore architecture',
      ctaHref: '/contact',
      secondaryCtaLabel: 'Read documentation',
      secondaryCtaHref: '#faq',
      variant: 'media-left',
      surface: 'default',
    },
    stats: {
      eyebrow: 'Verified Impact',
      heading: 'Measurable operational lift',
      surface: 'muted',
      items: [
        { title: '99.98%', body: 'Observed uptime across global customer storefronts', meta: 'Rolling 12 months' },
        { title: '3.4x', body: 'Faster quote-to-close turnaround with direct CRM intake', meta: 'Enterprise cohort' },
        { title: '42 ms', body: 'Median time-to-first-byte for cached public routes', meta: 'Global edge' },
        { title: '$0', body: 'Third-party CMS seat fees across unlimited team editors', meta: 'Included' },
      ],
    },
    'comparison-table': {
      eyebrow: 'Clear Comparison',
      heading: 'Why modern teams switch from fragmented stacks',
      body: 'Replace patchwork plugins and brittle spreadsheets with an integrated platform.',
      variant: 'matrix',
      surface: 'default',
      items: [
        {
          title: 'ERP & Inventory Sync | Native two-way sync | Fragile third-party webhooks',
          body: 'Native data parity across catalog, inquiries, and invoicing.',
          meta: 'Data Integrity',
          highlighted: true,
        },
        {
          title: 'Admin & Storefront Isolation | Separate domains & portals | Shared login exposure',
          body: 'Keep internal ERP administration locked behind its dedicated workspace host.',
          meta: 'Security',
        },
        {
          title: 'URL Redirects & SEO | Built-in 301/302 & sitemaps | Paid enterprise add-ons',
          body: 'Full wildcard redirects, canonical tags, and per-site robots.txt control.',
          meta: 'Growth',
        },
        {
          title: 'Publishing Speed | Instant edge rendering | Slow CI rebuild queues',
          body: 'Preview drafts live and publish across every custom domain in seconds.',
          meta: 'Velocity',
        },
      ],
    },
    timeline: {
      eyebrow: 'How It Works',
      heading: 'From blueprint to live flagship in four clear stages',
      body: 'Predictable milestones with full stakeholder visibility at every handoff.',
      variant: 'steps',
      surface: 'default',
      items: [
        {
          title: 'Architecture & Brand System',
          body: 'Select typography, palette tokens, and domain routing rules tailored to your audience.',
          meta: 'Phase 01 · Day 1',
          badge: '01',
        },
        {
          title: 'Modular Page Assembly',
          body: 'Compose hero narratives, bento highlights, catalogs, and conversion funnels visually.',
          meta: 'Phase 02 · Days 2–4',
          badge: '02',
        },
        {
          title: 'CRM & Redirect Verification',
          body: 'Validate 301 migration rules, metadata tags, and inquiry webhooks prior to launch.',
          meta: 'Phase 03 · Day 5',
          badge: '03',
        },
        {
          title: 'Global Custom Domain Cutover',
          body: 'Verify DNS records and publish live with zero interruption to internal ERP teams.',
          meta: 'Phase 04 · Launch',
          badge: '04',
        },
      ],
    },
    pricing: {
      eyebrow: 'Transparent Pricing',
      heading: 'Plans that scale cleanly with your volume',
      body: 'Predictable commitments with full source portability and zero hidden bandwidth surcharges.',
      variant: 'tiers',
      surface: 'muted',
      items: [
        {
          title: 'Starter Flagship',
          body: 'Complete multi-page brand site, custom domain SSL, and live CRM inquiry routing.',
          meta: '$290 / mo',
          badge: 'Core',
          ctaLabel: 'Start with Starter',
          href: '/contact',
        },
        {
          title: 'Growth Platform',
          body: 'Unlimited pages, redirect rules engine, multi-alias routing, and priority implementation.',
          meta: '$690 / mo',
          badge: 'Most Popular',
          ctaLabel: 'Choose Growth',
          href: '/contact',
          highlighted: true,
        },
        {
          title: 'Enterprise Global',
          body: 'Dedicated infrastructure, custom CSS/HTML components, SLA guarantees, and concierge rollout.',
          meta: 'Custom',
          badge: 'Enterprise',
          ctaLabel: 'Talk to sales',
          href: '/contact',
        },
      ],
    },
    testimonials: {
      eyebrow: 'Customer Stories',
      heading: 'What leadership teams report after launch',
      surface: 'muted',
      items: [
        {
          title: '“Replacing three disconnected marketing tools cut our campaign launch cycle from three weeks to an afternoon.”',
          body: 'Claire Lindqvist · VP Operations, Nordvik Robotics',
          meta: 'Verified Deployment',
        },
        {
          title: '“Our customer storefront now reflects live warehouse stock while keeping internal ERP access completely isolated.”',
          body: 'Marcus Chen · Director of Commerce, Harbor & Loom',
          meta: 'B2B & Retail',
        },
      ],
    },
    'case-studies': {
      eyebrow: 'Proven Outcomes',
      heading: 'Selected customer transformations',
      items: [
        {
          title: 'Meridian Freight Group',
          body: 'Unified 14 regional service portals onto one clean domain architecture with automated quote intake.',
          meta: '+64% qualified inbound',
          badge: 'Logistics',
          ctaLabel: 'Read brief',
          href: '/contact',
        },
        {
          title: 'Solis Precision Labs',
          body: 'Launched an ISO-compliant engineering spec showcase wired directly into BOM estimating.',
          meta: '48h RFQ SLA',
          badge: 'Manufacturing',
          ctaLabel: 'Request case study',
          href: '/contact',
        },
      ],
    },
    team: {
      eyebrow: 'Leadership',
      heading: 'Principals accountable for every engagement',
      body: 'Work directly with seasoned engineers, designers, and domain specialists.',
      items: [
        {
          title: 'Helena Vance',
          body: 'Leads enterprise architecture, multi-entity rollouts, and zero-downtime domain migrations.',
          meta: 'Managing Principal · Zurich',
          badge: 'Architecture',
        },
        {
          title: 'Devon Alverez',
          body: 'Directs brand design systems, conversion typography, and accessible frontend craft.',
          meta: 'Head of Design Systems · New York',
          badge: 'Design',
        },
        {
          title: 'Kenji Takahashi',
          body: 'Specializes in supply chain synchronization, Webshop inventory, and high-throughput APIs.',
          meta: 'Staff Systems Lead · Tokyo',
          badge: 'Systems',
        },
      ],
    },
    'logo-strip': {
      eyebrow: 'Trusted Worldwide',
      heading: 'Powering digital flagships across modern enterprises',
      surface: 'default',
      items: [
        { title: 'Northbridge Logistics', body: '', meta: '' },
        { title: 'Kestrel Capital', body: '', meta: '' },
        { title: 'Vanguard Precision', body: '', meta: '' },
        { title: 'Atelier Vermeer', body: '', meta: '' },
        { title: 'Helios BioLabs', body: '', meta: '' },
      ],
    },
    'video-embed': {
      eyebrow: 'Product Walkthrough',
      heading: 'See the platform in motion',
      body: 'Three-minute guided tour covering custom blocks, live domain routing, and direct ERP lead intake.',
      embedUrl: '',
      ctaLabel: 'Book live demo',
      ctaHref: '/contact',
      surface: 'default',
    },
    faq: {
      eyebrow: 'Questions & Answers',
      heading: 'Frequently asked questions',
      body: 'Everything teams typically verify before launching on their custom domain.',
      items: [
        {
          title: 'Is our internal ERP admin portal exposed on our marketing domain?',
          body: 'No. Your public website routes exclusively on its own dedicated hostname and custom domains, completely isolated from /app workspace logins.',
          meta: 'Security',
        },
        {
          title: 'Can we migrate legacy URLs without losing search rankings?',
          body: 'Yes. Configure unlimited exact and wildcard 301/302 redirect rules with query string preservation directly inside the Website Studio.',
          meta: 'SEO & Routing',
        },
        {
          title: 'Where do contact and newsletter form submissions go?',
          body: 'Every submission posts to your ERP-backed inquiry pipeline, emitting structured domain events for immediate follow-up.',
          meta: 'CRM Intake',
        },
      ],
    },
    newsletter: {
      eyebrow: 'Dispatches',
      heading: 'Subscribe to product notes and quarterly releases',
      body: 'Occasional engineering dispatches and release benchmarks—never noisy marketing blasts.',
      ctaLabel: 'Subscribe',
      surface: 'contrast',
      align: 'center',
    },
    cta: {
      eyebrow: 'Ready When You Are',
      heading: 'Launch a flagship website worthy of your product',
      body: 'Start with curated blocks, connect your domain in minutes, and scale without replatforming.',
      ctaLabel: 'Schedule a walkthrough',
      ctaHref: '/contact',
      secondaryCtaLabel: 'View pricing',
      secondaryCtaHref: '/services',
      surface: 'contrast',
      align: 'center',
    },
    contact: {
      eyebrow: 'Direct Desk',
      heading: 'Speak with our team',
      body: 'Share your timeline, domain goals, or technical questions. Every message routes directly to our team.',
      ctaLabel: 'Send inquiry',
      ctaHref: '#inquiry',
      surface: 'muted',
    },
    'custom-content': {
      eyebrow: 'Custom HTML',
      heading: 'Custom section',
      body: '',
      customHtml:
        '<div class="section-inner"><p class="eyebrow">Custom Component</p><h2>Tailored HTML & Embed Block</h2><p class="section-copy">Drop in sanitized HTML tables, custom SVG diagrams, or bespoke announcements styled with your theme tokens.</p></div>',
    },
  };

  const base = makeEmptyBlock(type, id);
  const preset = presets[type] ?? {};
  return {
    ...base,
    ...preset,
    items: (preset.items ?? []).map((it) => ({ ...it })),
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
    variant: values.variant ?? base.variant ?? '',
    surface: values.surface ?? base.surface ?? 'default',
    align: values.align ?? base.align ?? 'left',
    secondaryCtaLabel: values.secondaryCtaLabel ?? base.secondaryCtaLabel ?? '',
    secondaryCtaHref: values.secondaryCtaHref ?? base.secondaryCtaHref ?? '',
    embedUrl: values.embedUrl ?? base.embedUrl ?? '',
  };
}

const TEMPLATES: WebsiteTemplateMeta[] = [
  {
    id: 'saas-platform',
    name: 'SaaS & AI Platform',
    category: 'Software & Tech',
    description: 'High-conversion product flagship with asymmetric bento grid, comparison matrix, tiered pricing, and changelog.',
    accentColor: '#2563EB',
    tagline: 'Command every workflow from one unified operating layer.',
    recommendedSettings: {
      themePreset: 'cobalt-studio',
      fontPairing: 'bricolage-public',
      cornerRadius: 'balanced',
      buttonStyle: 'rounded',
      headerStyle: 'sticky',
      headerCtaLabel: 'Request Demo',
      headerCtaHref: '/contact',
      announcementEnabled: true,
      announcementText: '2026 Platform Release · Instant Custom Domain Edge Routing is live',
      announcementHref: '/product',
    },
    pages: [
      {
        slug: 'home',
        title: 'Platform',
        metaDescription: 'Unified SaaS and operational control plane built for velocity and reliability.',
        blocks: [
          block('hero', {
            eyebrow: 'Operating System for Modern Teams',
            heading: 'Ship faster with one system of record from lead to ledger',
            body: 'Replace fragmented tools with crisp workflows, real-time analytics, and isolated customer portals that deploy in minutes.',
            ctaLabel: 'Book a live demo',
            ctaHref: '/contact',
            secondaryCtaLabel: 'Explore architecture',
            secondaryCtaHref: '/product',
            variant: 'split-right',
          }),
          block('logo-strip', {
            heading: 'Trusted by high-velocity software & operations teams',
            items: [
              { title: 'LinearGrid', body: '', meta: '' },
              { title: 'Vektor AI', body: '', meta: '' },
              { title: 'Northstar Pay', body: '', meta: '' },
              { title: 'Kinetix Cloud', body: '', meta: '' },
              { title: 'Cobalt Labs', body: '', meta: '' },
            ],
          }),
          block('bento-grid', {
            eyebrow: 'Core Architecture',
            heading: 'Designed for teams who refuse brittle glue code',
            body: 'Every capability shares one clean data model, security boundary, and design language.',
            variant: 'asymmetric',
          }),
          block('stats', {
            eyebrow: 'Production Telemetry',
            heading: 'Performance proven at global scale',
            surface: 'muted',
            items: [
              { title: '99.99%', body: 'Multi-region availability SLA across customer domains', meta: 'Verified uptime' },
              { title: '38 ms', body: 'Global edge median latency for published pages', meta: 'Edge network' },
              { title: '4.2x', body: 'Faster campaign launch from brief to live domain', meta: 'Customer benchmark' },
            ],
          }),
          block('comparison-table', {
            eyebrow: 'Platform Comparison',
            heading: 'Legacy CMS stacks vs. Unified Flagship',
          }),
          block('pricing', {
            eyebrow: 'Pricing',
            heading: 'Predictable tiers for every stage',
          }),
          block('cta', {
            heading: 'See how it fits your stack in 20 minutes',
            body: 'Walk through multi-domain routing, bento pages, and ERP lead sync with a solutions architect.',
            ctaLabel: 'Schedule Walkthrough',
            ctaHref: '/contact',
            secondaryCtaLabel: 'Explore Product',
            secondaryCtaHref: '/product',
          }),
        ],
      },
      {
        slug: 'product',
        title: 'Architecture',
        metaDescription: 'Deep dive into security isolation, redirects, and modular blocks.',
        blocks: [
          block('hero', {
            eyebrow: 'Product Deep Dive',
            heading: 'Public storefront velocity without exposing admin systems',
            body: 'Separate hostnames, strict CSP defaults, and instantaneous edge rendering keep operations airtight.',
            variant: 'centered',
            align: 'center',
          }),
          block('split-content', {
            eyebrow: 'Live Preview to Edge Publish',
            heading: 'Design once, deploy cleanly across every brand domain',
            body: 'Authors assemble pages from structured blocks while engineering teams maintain strict governance over redirects, headers, and indexing.',
            ctaLabel: 'Request security brief',
            ctaHref: '/contact',
          }),
          block('video-embed', {
            eyebrow: 'Platform Tour',
            heading: 'Three-minute studio walkthrough',
            body: 'Inspect block composition, theme tokens, and live domain cutover.',
          }),
          block('faq', {
            heading: 'Technical FAQ',
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Demo',
        metaDescription: 'Schedule an architecture review or technical demo.',
        blocks: [
          block('contact', {
            eyebrow: 'Solutions Desk',
            heading: 'Book a tailored platform walkthrough',
            body: 'Tell us about your team size, custom domains, and operational workflows.',
            ctaLabel: 'Request Demo',
          }),
          block('newsletter'),
        ],
      },
    ],
  },
  {
    id: 'luxury-editorial',
    name: 'Luxury & Editorial Studio',
    category: 'Design & Architecture',
    description: 'Gallery-grade editorial layout with refined serif typography, warm stone palette, and lookbook grids.',
    accentColor: '#7C2D12',
    tagline: 'Timeless spatial craft and bespoke private commissions.',
    recommendedSettings: {
      themePreset: 'warm-stone',
      fontPairing: 'cormorant-dm',
      cornerRadius: 'sharp',
      buttonStyle: 'square',
      headerStyle: 'minimal',
      headerCtaLabel: 'Private Inquiry',
      headerCtaHref: '/inquire',
    },
    pages: [
      {
        slug: 'home',
        title: 'Atelier',
        metaDescription: 'Architectural interiors, bespoke objects, and considered spaces.',
        blocks: [
          block('hero', {
            eyebrow: 'Architectural Atelier · Est. 2016',
            heading: 'Quiet permanence shaped in stone, timber, and natural light',
            body: 'We partner with private collectors, cultural institutions, and hospitality founders across Europe and North America.',
            ctaLabel: 'Explore Commissions',
            ctaHref: '/collection',
            secondaryCtaLabel: 'Book Studio Visit',
            secondaryCtaHref: '/inquire',
            variant: 'editorial-full',
          }),
          block('gallery', {
            eyebrow: 'Selected Works',
            heading: 'Spaces calibrated for stillness and longevity',
            body: 'Each commission balances tactile raw materials with exacting joinery and acoustic calm.',
            variant: 'editorial',
            surface: 'default',
          }),
          block('split-content', {
            eyebrow: 'Material Ethos',
            heading: 'Sourced from quarries and forests within three hundred kilometers',
            body: 'Every stone slab, kiln-dried oak plank, and patinated bronze fitting is selected by hand prior to fabrication.',
            ctaLabel: 'Read our monograph',
            ctaHref: '/collection',
            variant: 'media-right',
            surface: 'muted',
          }),
          block('testimonials', {
            eyebrow: 'Patron Reflections',
            heading: 'Voices from completed residences and galleries',
            items: [
              {
                title: '“The studio translated an elusive mood into a home that feels grounded in every season.”',
                body: 'Henrik & Sofia Lindholm · Private Residence, Stockholm',
                meta: 'Completed 2025',
              },
              {
                title: '“Rare discipline over proportion, acoustics, and natural light from first sketch to final hanging.”',
                body: 'Galerie Moreau · Rue de Seine, Paris',
                meta: 'Exhibition Space',
              },
            ],
          }),
          block('newsletter', {
            eyebrow: 'Seasonal Monograph',
            heading: 'Receive twice-yearly studio notes and exhibition invitations',
            body: 'Quietly curated essays on material research and newly completed works.',
            ctaLabel: 'Join Monograph',
          }),
        ],
      },
      {
        slug: 'collection',
        title: 'Commissions',
        metaDescription: 'Editions, furniture objects, and multi-stage studio methodology.',
        blocks: [
          block('hero', {
            eyebrow: 'Objects & Methodology',
            heading: 'Numbered editions crafted alongside architectural commissions',
            body: 'Available exclusively by direct inquiry with documented provenance.',
            variant: 'centered',
            align: 'center',
          }),
          block('product-showcase', {
            eyebrow: 'Numbered Editions',
            heading: 'Signature studio pieces',
            items: [
              {
                title: 'Monolith Travertine Dining Table',
                body: 'Honed Roman travertine slabs with concealed bronze structural spine.',
                meta: 'Edition of 12 · $14,500',
                badge: '2026 Edition',
                ctaLabel: 'Inquire',
                href: '/inquire',
                highlighted: true,
              },
              {
                title: 'Atelier Sconce No. 04',
                body: 'Hand-spun blackened brass shade with warm dim-to-amber luminaire.',
                meta: 'Made to order · $1,850',
                badge: 'Lighting',
                ctaLabel: 'Request tear sheet',
                href: '/inquire',
              },
              {
                title: 'Kyoto Low Lounge Chair',
                body: 'Fumed European oak frame upholstered in undyed Belgian bouclé.',
                meta: '8-week lead time · $4,200',
                badge: 'Seating',
                ctaLabel: 'Reserve',
                href: '/inquire',
              },
            ],
          }),
          block('timeline', {
            eyebrow: 'Commission Process',
            heading: 'Four deliberate phases from site study to handover',
          }),
        ],
      },
      {
        slug: 'inquire',
        title: 'Inquire',
        metaDescription: 'Arrange a private studio consultation.',
        blocks: [
          block('contact', {
            eyebrow: 'Private Desk',
            heading: 'Discuss an upcoming residence or exhibition',
            body: 'Please share your location, approximate square footage, and desired timeline.',
            ctaLabel: 'Submit Inquiry',
          }),
        ],
      },
    ],
  },
  {
    id: 'retail-commerce',
    name: 'Flagship Storefront',
    category: 'Retail & E-Commerce',
    description: 'High-craft direct-to-buyer storefront with product showcase cards, trust guarantees, and ERP stock sync.',
    accentColor: '#B45309',
    tagline: 'Direct-to-buyer goods synchronized with live warehouse stock.',
    recommendedSettings: {
      themePreset: 'nordic-frost',
      fontPairing: 'outfit-jakarta',
      cornerRadius: 'soft',
      buttonStyle: 'pill',
      headerStyle: 'sticky',
      headerCtaLabel: 'Browse Catalog',
      headerCtaHref: '/catalog',
      announcementEnabled: true,
      announcementText: 'Complimentary 48-hour dispatch on trade & flagship orders over $500',
      announcementHref: '/catalog',
    },
    pages: [
      {
        slug: 'home',
        title: 'Storefront',
        metaDescription: 'Direct-to-buyer essentials synchronized with real-time warehouse stock.',
        blocks: [
          block('hero', {
            eyebrow: 'Direct From Workshop',
            heading: 'Everyday hardware built with repairable precision',
            body: 'Every purchase reserves live bin inventory, dispatches within 48 hours, and generates instant VAT-ready invoicing.',
            ctaLabel: 'Shop Signature Line',
            ctaHref: '/catalog',
            secondaryCtaLabel: 'Trade Accounts',
            secondaryCtaHref: '/contact',
            variant: 'split-right',
          }),
          block('product-showcase', {
            eyebrow: 'Signature Collection',
            heading: 'Bestsellers ready for immediate dispatch',
            body: 'Live stock levels verified directly against our central fulfillment ledger.',
            variant: 'featured',
          }),
          block('stats', {
            eyebrow: 'Fulfillment Standards',
            heading: 'Operational speed customers can count on',
            surface: 'muted',
            items: [
              { title: '48 hrs', body: 'Average warehouse pick, pack, and carrier handoff', meta: 'Same-week delivery' },
              { title: '99.6%', body: 'Real-time inventory accuracy across 3 fulfillment hubs', meta: 'Zero oversell' },
              { title: '5 Year', body: 'Comprehensive hardware & spare-part guarantee', meta: 'Repairable build' },
            ],
          }),
          block('feature-grid', {
            eyebrow: 'Why Order Direct',
            heading: 'Built for both studio buyers and procurement teams',
          }),
          block('testimonials', {
            eyebrow: 'Verified Buyers',
            heading: 'Rated 4.9 / 5 across 800+ studio orders',
          }),
          block('newsletter', {
            eyebrow: 'Restock Alerts',
            heading: 'First access to seasonal colorways and small-batch drops',
            body: 'Only notified when new batches enter warehouse inventory.',
            ctaLabel: 'Notify Me',
          }),
        ],
      },
      {
        slug: 'catalog',
        title: 'Catalog',
        metaDescription: 'Compare signature kits, finishes, and trade packs.',
        blocks: [
          block('hero', {
            eyebrow: 'Complete Catalog',
            heading: 'Modular hardware & studio bundles',
            variant: 'centered',
            align: 'center',
          }),
          block('product-showcase', {
            heading: 'All available configurations',
            variant: 'cards',
          }),
          block('comparison-table', {
            eyebrow: 'Retail vs. Trade',
            heading: 'Compare individual orders & wholesale accounts',
            items: [
              {
                title: 'Pricing Model | Published MSRP | Volume-tiered price lists',
                body: 'Automatic wholesale discounts starting at 10 units.',
                meta: 'Commercial',
                highlighted: true,
              },
              {
                title: 'Invoicing & Terms | Instant card & checkout | Net-30 consolidated invoicing',
                body: 'Compliant PDF invoices generated straight from ERPNext.',
                meta: 'Finance',
              },
              {
                title: 'Fulfillment | Express parcel courier | Palletized & tracked freight',
                body: 'Multi-warehouse routing selects the nearest stocked hub.',
                meta: 'Logistics',
              },
            ],
          }),
          block('faq', {
            heading: 'Shipping, Returns & Warranty FAQ',
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Trade & Support',
        metaDescription: 'Open a wholesale trade account or request product support.',
        blocks: [
          block('contact', {
            eyebrow: 'Trade Desk',
            heading: 'Open a trade account or request a bulk quote',
            body: 'Share required SKUs and delivery region for custom volume pricing.',
            ctaLabel: 'Request Trade Pricing',
          }),
        ],
      },
    ],
  },
  {
    id: 'professional-services',
    name: 'Executive Advisory',
    category: 'Consulting & Finance',
    description: 'Trust-led layout for consulting, legal, accounting, and B2B advisory firms with engagement models and team profiles.',
    accentColor: '#1F5E43',
    tagline: 'Practical advisory backed by live operational execution.',
    recommendedSettings: {
      themePreset: 'editorial-light',
      fontPairing: 'playfair-source',
      cornerRadius: 'balanced',
      buttonStyle: 'rounded',
      headerStyle: 'sticky',
      headerCtaLabel: 'Book Consultation',
      headerCtaHref: '/contact',
    },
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
            secondaryCtaLabel: 'Explore services',
            secondaryCtaHref: '/services',
            variant: 'split-right',
          }),
          block('logo-strip', {
            heading: 'Trusted by mid-market finance and operations teams',
          }),
          block('feature-grid', {
            eyebrow: 'Core Disciplines',
            heading: 'Expertise made measurable',
            items: [
              {
                title: 'Unified Project Accounting',
                body: 'Track billable milestones, retainer burn, and revenue recognition inside one ledger.',
                meta: 'Finance',
              },
              {
                title: 'Senior Delivery Leads',
                body: 'Work directly with principals who understand supply chain, tax, and compliance.',
                meta: 'Leadership',
              },
              {
                title: 'Client Portal Ready',
                body: 'Share live invoices, deliverables, and support tickets straight from ERPNext.',
                meta: 'Transparency',
              },
            ],
          }),
          block('case-studies', {
            eyebrow: 'Client Outcomes',
            heading: 'Recent enterprise engagements',
          }),
          block('team', {
            eyebrow: 'Practice Partners',
            heading: 'Senior principals leading every mandate',
          }),
          block('cta', {
            heading: 'Let us scope your operational roadmap',
            body: 'Share your current bottlenecks and receive a structured implementation timeline within 48 hours.',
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
            variant: 'centered',
            align: 'center',
          }),
          block('pricing', {
            heading: 'Engagement models',
            variant: 'retainer',
            items: [
              {
                title: 'Diagnostic Sprint',
                body: '2-week process audit, stakeholder interviews, and target architecture blueprint.',
                meta: '$4,500 fixed',
                badge: '2 Weeks',
                ctaLabel: 'Scope Diagnostic',
                href: '/contact',
              },
              {
                title: 'Core Rollout',
                body: 'End-to-end ERP configuration, data migration, and structured team enablement.',
                meta: '$12,000 / phase',
                badge: 'Recommended',
                ctaLabel: 'Book Rollout',
                href: '/contact',
                highlighted: true,
              },
              {
                title: 'Managed Retainer',
                body: 'Ongoing optimization, custom BI reporting, and quarterly close support.',
                meta: '$2,800 / mo',
                badge: 'Ongoing',
                ctaLabel: 'Inquire',
                href: '/contact',
              },
            ],
          }),
          block('timeline', {
            eyebrow: 'Engagement Cadence',
            heading: 'How partners take you from audit to autonomy',
          }),
          block('faq', {
            heading: 'Common Client Questions',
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
    category: 'Industrial & Hardware',
    description: 'High-contrast industrial catalog with BOM capabilities, tolerance tables, shop-floor gallery, and RFQ intake.',
    accentColor: '#1D4ED8',
    tagline: 'ISO-certified precision engineering with live shop-floor traceability.',
    recommendedSettings: {
      themePreset: 'high-contrast',
      fontPairing: 'manrope-mono',
      cornerRadius: 'sharp',
      buttonStyle: 'square',
      headerStyle: 'sticky',
      headerCtaLabel: 'Request RFQ',
      headerCtaHref: '/contact',
    },
    pages: [
      {
        slug: 'home',
        title: 'Overview',
        metaDescription: 'ISO-certified contract manufacturing with real-time shop floor visibility.',
        blocks: [
          block('hero', {
            eyebrow: 'Precision Manufacturing · ISO 9001 & AS9100',
            heading: 'Engineered components delivered on tolerance and on schedule',
            body: 'Multi-axis machining, automated CMM inspection, and full lot traceability linked directly to ERPNext work orders.',
            ctaLabel: 'Request an RFQ',
            ctaHref: '/contact',
            secondaryCtaLabel: 'Inspect Capabilities',
            secondaryCtaHref: '/capabilities',
            variant: 'split-right',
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
            eyebrow: 'Production Discipline',
            heading: 'Shop-floor capabilities',
            items: [
              { title: 'Multi-Level BOMs', body: 'Full revision control and automated material requirement planning.', meta: 'Engineering' },
              { title: 'Lot & Serial Traceability', body: 'End-to-end genealogy from raw billet receipt to final shipment.', meta: 'Compliance' },
              { title: 'Quality Inspection Gates', body: 'Inline SPC checks documented prior to warehouse release.', meta: 'Metrology' },
            ],
          }),
          block('timeline', {
            eyebrow: 'Production Workflow',
            heading: 'From STEP file upload to certified batch delivery',
          }),
          block('cta', {
            heading: 'Need tight tolerances on your next production run?',
            body: 'Send CAD packages and target quantities for a comprehensive DFM review.',
            ctaLabel: 'Submit RFQ Drawings',
            ctaHref: '/contact',
          }),
        ],
      },
      {
        slug: 'capabilities',
        title: 'Capabilities',
        metaDescription: 'Machine park specifications, tolerances, and materials matrix.',
        blocks: [
          block('hero', {
            eyebrow: 'Technical Specifications',
            heading: 'Machining centers, inspection cells, and finishing lines',
            variant: 'centered',
            align: 'center',
          }),
          block('comparison-table', {
            eyebrow: 'Engineering Matrix',
            heading: 'Prototype Runs vs. High-Volume Production',
            variant: 'specs',
            items: [
              {
                title: 'Batch Size | 1–50 units (Rapid DFM) | 500–50,000 units (Dedicated Cells)',
                body: 'Seamless scaling without re-validating tooling.',
                meta: 'Volume',
                highlighted: true,
              },
              {
                title: 'Lead Time | 5–7 business days | Scheduled KanBan weekly releases',
                body: 'ERP safety-stock triggers keep assembly lines fed.',
                meta: 'Cadence',
              },
              {
                title: 'Certification | First-article CMM report | Full PPAP Level 3 & material certs',
                body: 'Traceable certificates uploaded per lot.',
                meta: 'Quality',
              },
            ],
          }),
          block('gallery', {
            eyebrow: 'Shop Floor',
            heading: 'Inside our climate-controlled machining facility',
          }),
          block('faq', {
            heading: 'Engineering & Quality FAQ',
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Request Quote',
        metaDescription: 'Submit specifications or request a production run.',
        blocks: [
          block('contact', {
            eyebrow: 'RFQ Desk',
            heading: 'Send your drawings and target volumes',
            body: 'RFQs sync directly with our ERPNext Quotation and BOM estimating workflow.',
            ctaLabel: 'Submit RFQ',
          }),
        ],
      },
    ],
  },
  {
    id: 'consulting-studio',
    name: 'Creative & Digital Agency',
    category: 'Creative Studio',
    description: 'Dark obsidian studio presence showcasing flagship client work, video reels, case studies, and leadership.',
    accentColor: '#10B981',
    tagline: 'Digital flagships, design systems, and brand architecture.',
    recommendedSettings: {
      themePreset: 'obsidian-noir',
      fontPairing: 'outfit-jakarta',
      cornerRadius: 'balanced',
      buttonStyle: 'pill',
      headerStyle: 'sticky',
      headerCtaLabel: 'Start a Project',
      headerCtaHref: '/contact',
    },
    pages: [
      {
        slug: 'home',
        title: 'Studio',
        metaDescription: 'Independent systems architecture and digital flagship studio.',
        blocks: [
          block('hero', {
            eyebrow: 'Independent Design & Systems Studio',
            heading: 'We craft flagship digital products built to outlast trends',
            body: 'Partnering with ambitious founders and product leaders across brand identity, web architecture, and operational platforms.',
            ctaLabel: 'Explore Selected Work',
            ctaHref: '/work',
            secondaryCtaLabel: 'Book Intro Call',
            secondaryCtaHref: '/contact',
            variant: 'centered',
            align: 'center',
          }),
          block('logo-strip', {
            heading: 'Selected partners and alumni ventures',
          }),
          block('bento-grid', {
            eyebrow: 'Studio Practice',
            heading: 'Strategy, craft, and production engineering under one roof',
            variant: 'asymmetric',
          }),
          block('case-studies', {
            eyebrow: 'Featured Case Studies',
            heading: 'Recent launches with measurable business lift',
            items: [
              {
                title: 'Meridian Freight Group',
                body: 'Cut month-end close from 14 days to 3 days and redesigned their global client portal.',
                meta: '+58% enterprise conversion',
                badge: 'Logistics',
                ctaLabel: 'View case study',
                href: '/work',
              },
              {
                title: 'Solis BioLabs',
                body: 'Complete visual identity, technical product catalog, and batch-tracked procurement hub.',
                meta: '3.1x qualified RFQs',
                badge: 'Life Sciences',
                ctaLabel: 'View case study',
                href: '/work',
              },
            ],
          }),
          block('testimonials', {
            heading: 'Client perspectives',
          }),
          block('cta', {
            heading: 'Have a flagship launch on your Q3–Q4 roadmap?',
            body: 'We take on four partner engagements per quarter to preserve principal attention.',
            ctaLabel: 'Discuss your brief',
            ctaHref: '/contact',
          }),
        ],
      },
      {
        slug: 'work',
        title: 'Work',
        metaDescription: 'Selected digital flagships, video reels, and team principles.',
        blocks: [
          block('gallery', {
            eyebrow: 'Portfolio',
            heading: 'Selected visual systems and digital flagships',
            variant: 'wide',
          }),
          block('video-embed', {
            eyebrow: 'Showreel',
            heading: '2026 Studio Motion & Interaction Reel',
            body: 'A two-minute compilation of interactive flagship experiences and design systems.',
          }),
          block('team', {
            eyebrow: 'The Team',
            heading: 'Senior designers and systems engineers',
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        metaDescription: 'Inquire about studio availability and retainer packages.',
        blocks: [
          block('contact', {
            eyebrow: 'New Business',
            heading: 'Share your timeline and ambitions',
            body: 'Partners respond personally within one business day.',
            ctaLabel: 'Send Brief',
          }),
        ],
      },
    ],
  },
  {
    id: 'hospitality-venue',
    name: 'Hospitality & Venue',
    category: 'Hospitality & Travel',
    description: 'Warm emerald sanctuary layout for boutique hotels, retreats, event venues, and culinary residencies.',
    accentColor: '#D97706',
    tagline: 'Considered hospitality, seasonal dining, and private gatherings.',
    recommendedSettings: {
      themePreset: 'midnight-emerald',
      fontPairing: 'cormorant-dm',
      cornerRadius: 'soft',
      buttonStyle: 'pill',
      headerStyle: 'minimal',
      headerCtaLabel: 'Reserve Stay',
      headerCtaHref: '/contact',
    },
    pages: [
      {
        slug: 'home',
        title: 'Sanctuary',
        metaDescription: 'Boutique alpine sanctuary with seasonal dining and private event spaces.',
        blocks: [
          block('hero', {
            eyebrow: 'Sanctuary & Culinary House',
            heading: 'An intimate refuge between pine ridge and coastal mist',
            body: 'Twenty-four timber suites, wood-fired coastal cuisine, and thermal cedar baths designed for unhurried gatherings.',
            ctaLabel: 'Request a Reservation',
            ctaHref: '/contact',
            secondaryCtaLabel: 'Explore Suites & Experiences',
            secondaryCtaHref: '/experiences',
            variant: 'editorial-full',
          }),
          block('gallery', {
            eyebrow: 'The Grounds',
            heading: 'Suites, cedar bathhouse, and dining conservatory',
            variant: 'editorial',
          }),
          block('split-content', {
            eyebrow: 'Seasonal Table',
            heading: 'Harvested daily from orchard beds and coastal fishermen',
            body: 'Our tasting menu shifts every three weeks with wood-fired sourdough, fermented botanicals, and natural cellars.',
            ctaLabel: 'View Seasonal Packages',
            ctaHref: '/experiences',
            variant: 'media-left',
            surface: 'muted',
          }),
          block('testimonials', {
            eyebrow: 'Guest Book',
            heading: 'Reflections from recent stays and private retreats',
            items: [
              {
                title: '“Quiet luxury without a trace of pretense. The morning cedar bath and hearth breakfast are unforgettable.”',
                body: 'Clara & Thomas Reid · Autumn Residency Guests',
                meta: 'Suite 08',
              },
              {
                title: '“Hosted our leadership offsite for 22 people—every meal, transfer, and acoustic room ran effortlessly.”',
                body: 'Alistair Penn · Managing Partner, Arbour Ventures',
                meta: 'Private Buyout',
              },
            ],
          }),
          block('faq', {
            heading: 'Before You Arrive',
            items: [
              {
                title: 'Are full-property private buyouts available for retreats?',
                body: 'Yes. Exclusive multi-night buyouts accommodate up to 48 overnight guests with tailored culinary menus and AV support.',
                meta: 'Events',
              },
              {
                title: 'How do seasonal dietary accommodations work?',
                body: 'Note preferences when requesting your stay; our kitchen crafts full botanical and allergen-safe progressions.',
                meta: 'Dining',
              },
            ],
          }),
        ],
      },
      {
        slug: 'experiences',
        title: 'Suites & Stays',
        metaDescription: 'Browse curated suites, seasonal retreats, and private event packages.',
        blocks: [
          block('product-showcase', {
            eyebrow: 'Curated Stays',
            heading: 'Suites and seasonal retreat packages',
            items: [
              {
                title: 'Ridge Canopy Suite',
                body: 'Private soaking tub, wood stove, and panoramic forest terrace for two guests.',
                meta: '$680 / night · Breakfast included',
                badge: 'Most Requested',
                ctaLabel: 'Check Availability',
                href: '/contact',
                highlighted: true,
              },
              {
                title: 'Three-Night Culinary Residency',
                body: 'Three nights lodging paired with hearth tasting dinners and cellar flights.',
                meta: '$2,450 per couple',
                badge: 'Seasonal Package',
                ctaLabel: 'Reserve Package',
                href: '/contact',
              },
              {
                title: 'Full Sanctuary Leadership Buyout',
                body: 'Exclusive access to all 24 suites, conservatory hall, and bathhouse.',
                meta: 'Custom · Up to 48 guests',
                badge: 'Private Event',
                ctaLabel: 'Inquire for Dates',
                href: '/contact',
              },
            ],
          }),
          block('newsletter', {
            eyebrow: 'Seasonal Calendar',
            heading: 'Receive winter solstice and summer guest-chef announcements',
            ctaLabel: 'Join Guest List',
          }),
        ],
      },
      {
        slug: 'contact',
        title: 'Reservations',
        metaDescription: 'Request suite availability or private buyout dates.',
        blocks: [
          block('contact', {
            eyebrow: 'Concierge Desk',
            heading: 'Reserve your stay or private gathering',
            body: 'Share preferred dates, party size, and any special arrangements.',
            ctaLabel: 'Request Dates',
          }),
        ],
      },
    ],
  },
  {
    id: 'docs-changelog',
    name: 'Developer Hub & Changelog',
    category: 'Developer & Docs',
    description: 'Clean technical hub with dark slate palette, feature specs, video walkthroughs, and chronological release logs.',
    accentColor: '#38BDF8',
    tagline: 'Developer documentation, API specifications, and release dispatches.',
    recommendedSettings: {
      themePreset: 'executive-slate',
      fontPairing: 'manrope-mono',
      cornerRadius: 'sharp',
      buttonStyle: 'rounded',
      headerStyle: 'sticky',
      headerCtaLabel: 'API Support',
      headerCtaHref: '/support',
    },
    pages: [
      {
        slug: 'home',
        title: 'Overview',
        metaDescription: 'API architecture, webhooks, and developer guides.',
        blocks: [
          block('hero', {
            eyebrow: 'Developer Platform · v4.2',
            heading: 'Clean APIs, typed webhooks, and predictable edge routing',
            body: 'Build resilient integrations with idempotent endpoints, signed HMAC events, and instant sandbox inspection.',
            ctaLabel: 'Read Release Notes',
            ctaHref: '/changelog',
            secondaryCtaLabel: 'Contact Engineering',
            secondaryCtaHref: '/support',
            variant: 'centered',
            align: 'center',
          }),
          block('bento-grid', {
            eyebrow: 'Primitives',
            heading: 'Everything required for production reliability',
            variant: 'asymmetric',
          }),
          block('comparison-table', {
            eyebrow: 'Endpoint Guarantees',
            heading: 'Sandbox Evaluation vs. Production SLA',
            variant: 'specs',
            items: [
              {
                title: 'Rate Ceiling | 120 req/min per token | 10,000 req/min burst-enabled',
                body: 'Standard Retry-After headers on all throttled endpoints.',
                meta: 'Throughput',
                highlighted: true,
              },
              {
                title: 'Webhook Delivery | Best-effort console log | Exponential backoff + HMAC-SHA256',
                body: 'Automatic replay and dead-letter visibility.',
                meta: 'Reliability',
              },
              {
                title: 'Custom Domains | Platform preview paths | Multi-alias TLS automation',
                body: 'Automated DNS TXT challenge & certificate provisioning.',
                meta: 'Networking',
              },
            ],
          }),
          block('cta', {
            heading: 'Ready to integrate your ERP webhooks?',
            body: 'Inspect recent changelog milestones or speak directly with our platform engineers.',
            ctaLabel: 'Browse Changelog',
            ctaHref: '/changelog',
          }),
        ],
      },
      {
        slug: 'changelog',
        title: 'Changelog',
        metaDescription: 'Chronological platform releases and breaking-change notes.',
        blocks: [
          block('timeline', {
            eyebrow: 'Release History',
            heading: 'What shipped recently',
            variant: 'releases',
            items: [
              {
                title: 'v4.2 · Asymmetric Bento, Comparison Tables & 8 Design Themes',
                body: 'Expanded Website Studio with 20 modular blocks, per-block surface controls, and real-time iframe fidelity.',
                meta: 'Released Dec 2026 · Minor',
                badge: 'v4.2',
              },
              {
                title: 'v4.1 · Wildcard Redirect Rules & Hostname Isolation',
                body: 'Added /blog/* -> /work/$1 redirect rewriting with query preservation and strict /app ERP host isolation.',
                meta: 'Released Nov 2026 · Security',
                badge: 'v4.1',
              },
              {
                title: 'v4.0 · Signed Domain Event Outbox & Two-Way Frappe Sync',
                body: 'Transactional domain events now power instant storefront synchronization and automated S3 backups.',
                meta: 'Released Oct 2026 · Major',
                badge: 'v4.0',
              },
            ],
          }),
          block('faq', {
            heading: 'API & Versioning FAQ',
          }),
          block('newsletter', {
            eyebrow: 'Release Digest',
            heading: 'Get notified when new API versions or SDK releases ship',
            ctaLabel: 'Subscribe to Changelog',
          }),
        ],
      },
      {
        slug: 'support',
        title: 'Support',
        metaDescription: 'Reach engineering support for API keys, webhooks, or architecture help.',
        blocks: [
          block('contact', {
            eyebrow: 'Developer Relations',
            heading: 'Need assistance with a custom integration?',
            body: 'Include your workspace hostname and event type for prioritized triage.',
            ctaLabel: 'Open Ticket',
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

const VALID_SURFACES = new Set<WebsiteBlockSurface>(['default', 'muted', 'contrast', 'accent']);
const VALID_ALIGNS = new Set<WebsiteBlockAlign>(['left', 'center']);
const VALID_PADDINGS = new Set<WebsiteBlockPadding>(['compact', 'standard', 'spacious']);
const VALID_CORNER_RADII = new Set<WebsiteCornerRadius>(['sharp', 'balanced', 'soft']);
const VALID_BUTTON_STYLES = new Set<WebsiteButtonStyle>(['pill', 'rounded', 'square']);
const VALID_HEADER_LAYOUTS = new Set<WebsiteHeaderLayout>(['left', 'centered', 'split']);
const VALID_NAV_MODES = new Set<WebsiteNavMode>(['pages-and-custom', 'custom-only', 'pages-only']);
const VALID_FOOTER_LAYOUTS = new Set<WebsiteFooterLayout>(['simple', 'columns', 'centered']);
const VALID_SOCIAL_PLATFORMS = new Set<WebsiteSocialPlatform>([
  'linkedin',
  'x',
  'github',
  'youtube',
  'instagram',
  'website',
]);

export function normalizeWebsiteBlock(raw: unknown, fallbackId = 'blk_0'): WebsiteBlock {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawType = typeof rec.type === 'string' ? rec.type : 'hero';
  const base = makeEmptyBlock(rawType as WebsiteBlockType, typeof rec.id === 'string' && rec.id ? rec.id : fallbackId);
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
    variant: typeof rec.variant === 'string' ? rec.variant : '',
    surface: VALID_SURFACES.has(rec.surface as WebsiteBlockSurface)
      ? (rec.surface as WebsiteBlockSurface)
      : 'default',
    align: VALID_ALIGNS.has(rec.align as WebsiteBlockAlign)
      ? (rec.align as WebsiteBlockAlign)
      : 'left',
    secondaryCtaLabel: typeof rec.secondaryCtaLabel === 'string' ? rec.secondaryCtaLabel : '',
    secondaryCtaHref: typeof rec.secondaryCtaHref === 'string' ? rec.secondaryCtaHref : '',
    embedUrl: typeof rec.embedUrl === 'string' ? rec.embedUrl : '',
    hidden: Boolean(rec.hidden),
    anchorId: typeof rec.anchorId === 'string' ? rec.anchorId.trim().slice(0, 64) : '',
    padding: VALID_PADDINGS.has(rec.padding as WebsiteBlockPadding)
      ? (rec.padding as WebsiteBlockPadding)
      : 'standard',
    items: rawItems.map((it) => {
      const item = it && typeof it === 'object' ? (it as Record<string, unknown>) : {};
      return {
        title: typeof item.title === 'string' ? item.title : '',
        body: typeof item.body === 'string' ? item.body : '',
        meta: typeof item.meta === 'string' ? item.meta : '',
        badge: typeof item.badge === 'string' ? item.badge : '',
        imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '',
        href: typeof item.href === 'string' ? item.href : '',
        ctaLabel: typeof item.ctaLabel === 'string' ? item.ctaLabel : '',
        highlighted: Boolean(item.highlighted),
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
      hideInNav: Boolean(rec.hideInNav),
      hideHeader: Boolean(rec.hideHeader),
      hideFooter: Boolean(rec.hideFooter),
      hideAnnouncement: Boolean(rec.hideAnnouncement),
      hidePreFooter: Boolean(rec.hidePreFooter),
      blocks: rawBlocks.map((b, blkIdx) => normalizeWebsiteBlock(b, `blk_${pageIdx}_${blkIdx}`)),
    };
  });
}

const THEME_SET = new Set<WebsiteThemePreset>([
  'editorial-light',
  'executive-slate',
  'warm-stone',
  'high-contrast',
  'obsidian-noir',
  'midnight-emerald',
  'nordic-frost',
  'cobalt-studio',
]);
const FONT_SET = new Set<WebsiteFontPairing>([
  'jakarta-dm',
  'playfair-source',
  'manrope-mono',
  'bricolage-public',
  'outfit-jakarta',
  'cormorant-dm',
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
    showHeader: true,
    headerLayout: 'left',
    headerNavMode: 'pages-and-custom',
    headerShowLogo: true,
    headerShowTitle: true,
    showHeaderCta: true,
    headerCtaLabel: 'Contact us',
    headerCtaHref: '/contact',
    headerSecondaryCtaLabel: '',
    headerSecondaryCtaHref: '',
    customNavLinks: [],
    showFooter: true,
    footerLayout: 'simple',
    footerDescription: tagline || '',
    footerColumns: [],
    footerSocialLinks: [],
    footerShowNewsletter: false,
    footerText: websiteTitle ? `${websiteTitle}${tagline ? ` · ${tagline}` : ''}` : '',
    footerLinks: [],
    preFooterEnabled: false,
    preFooterEyebrow: 'Get Started',
    preFooterHeading: 'Ready to streamline operations with one unified system?',
    preFooterBody: 'Schedule a live walkthrough with our deployment engineers.',
    preFooterCtaLabel: 'Book a Demo',
    preFooterCtaHref: '/contact',
    preFooterSecondaryCtaLabel: '',
    preFooterSecondaryCtaHref: '',
    preFooterSurface: 'contrast',
    showBackToTop: true,
    cookieBannerEnabled: false,
    cookieBannerText: 'We use strictly necessary storage and privacy-first analytics to keep this site fast.',
    faviconUrl: '',
    ogImageUrl: '',
    searchEngineIndexing: true,
    trailingSlashMode: 'ignore',
    announcementEnabled: false,
    announcementText: '',
    announcementHref: '',
    analyticsId: '',
    customCss: '',
    cornerRadius: 'balanced',
    buttonStyle: 'pill',
  };
}

function normalizeNavLinks(raw: unknown, max = 12): WebsiteNavLink[] {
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
    .slice(0, max);
}

function normalizeFooterColumns(raw: unknown): WebsiteFooterColumn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const heading = typeof rec.heading === 'string' ? rec.heading.trim().slice(0, 48) : '';
      if (!heading) return null;
      return {
        heading,
        links: normalizeNavLinks(rec.links, 8),
      };
    })
    .filter((v): v is WebsiteFooterColumn => v !== null)
    .slice(0, 4);
}

function normalizeSocialLinks(raw: unknown): WebsiteSocialLink[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const url = typeof rec.url === 'string' ? rec.url.trim().slice(0, 512) : '';
      if (!url || !/^https?:\/\/[^\s]+$/i.test(url)) return null;
      const platform = VALID_SOCIAL_PLATFORMS.has(rec.platform as WebsiteSocialPlatform)
        ? (rec.platform as WebsiteSocialPlatform)
        : 'website';
      return {
        platform,
        url,
        ...(typeof rec.label === 'string' && rec.label.trim()
          ? { label: rec.label.trim().slice(0, 48) }
          : {}),
      };
    })
    .filter((v): v is WebsiteSocialLink => v !== null)
    .slice(0, 8);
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
    showHeader: typeof rec.showHeader === 'boolean' ? rec.showHeader : defaults.showHeader,
    headerLayout: VALID_HEADER_LAYOUTS.has(rec.headerLayout as WebsiteHeaderLayout)
      ? (rec.headerLayout as WebsiteHeaderLayout)
      : defaults.headerLayout,
    headerNavMode: VALID_NAV_MODES.has(rec.headerNavMode as WebsiteNavMode)
      ? (rec.headerNavMode as WebsiteNavMode)
      : defaults.headerNavMode,
    headerShowLogo:
      typeof rec.headerShowLogo === 'boolean' ? rec.headerShowLogo : defaults.headerShowLogo,
    headerShowTitle:
      typeof rec.headerShowTitle === 'boolean' ? rec.headerShowTitle : defaults.headerShowTitle,
    showHeaderCta:
      typeof rec.showHeaderCta === 'boolean' ? rec.showHeaderCta : defaults.showHeaderCta,
    headerCtaLabel:
      typeof rec.headerCtaLabel === 'string' ? rec.headerCtaLabel : defaults.headerCtaLabel,
    headerCtaHref:
      typeof rec.headerCtaHref === 'string' ? rec.headerCtaHref : defaults.headerCtaHref,
    headerSecondaryCtaLabel:
      typeof rec.headerSecondaryCtaLabel === 'string' ? rec.headerSecondaryCtaLabel : '',
    headerSecondaryCtaHref:
      typeof rec.headerSecondaryCtaHref === 'string' ? rec.headerSecondaryCtaHref : '',
    customNavLinks: normalizeNavLinks(rec.customNavLinks),
    showFooter: typeof rec.showFooter === 'boolean' ? rec.showFooter : defaults.showFooter,
    footerLayout: VALID_FOOTER_LAYOUTS.has(rec.footerLayout as WebsiteFooterLayout)
      ? (rec.footerLayout as WebsiteFooterLayout)
      : defaults.footerLayout,
    footerDescription:
      typeof rec.footerDescription === 'string' ? rec.footerDescription : defaults.footerDescription,
    footerColumns: normalizeFooterColumns(rec.footerColumns),
    footerSocialLinks: normalizeSocialLinks(rec.footerSocialLinks),
    footerShowNewsletter: Boolean(rec.footerShowNewsletter),
    footerText: typeof rec.footerText === 'string' ? rec.footerText : defaults.footerText,
    footerLinks: normalizeNavLinks(rec.footerLinks),
    preFooterEnabled: Boolean(rec.preFooterEnabled),
    preFooterEyebrow:
      typeof rec.preFooterEyebrow === 'string' ? rec.preFooterEyebrow : defaults.preFooterEyebrow,
    preFooterHeading:
      typeof rec.preFooterHeading === 'string' ? rec.preFooterHeading : defaults.preFooterHeading,
    preFooterBody:
      typeof rec.preFooterBody === 'string' ? rec.preFooterBody : defaults.preFooterBody,
    preFooterCtaLabel:
      typeof rec.preFooterCtaLabel === 'string' ? rec.preFooterCtaLabel : defaults.preFooterCtaLabel,
    preFooterCtaHref:
      typeof rec.preFooterCtaHref === 'string' ? rec.preFooterCtaHref : defaults.preFooterCtaHref,
    preFooterSecondaryCtaLabel:
      typeof rec.preFooterSecondaryCtaLabel === 'string' ? rec.preFooterSecondaryCtaLabel : '',
    preFooterSecondaryCtaHref:
      typeof rec.preFooterSecondaryCtaHref === 'string' ? rec.preFooterSecondaryCtaHref : '',
    preFooterSurface: VALID_SURFACES.has(rec.preFooterSurface as WebsiteBlockSurface)
      ? (rec.preFooterSurface as WebsiteBlockSurface)
      : defaults.preFooterSurface,
    showBackToTop:
      typeof rec.showBackToTop === 'boolean' ? rec.showBackToTop : defaults.showBackToTop,
    cookieBannerEnabled: Boolean(rec.cookieBannerEnabled),
    cookieBannerText:
      typeof rec.cookieBannerText === 'string' && rec.cookieBannerText
        ? rec.cookieBannerText
        : defaults.cookieBannerText,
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
    cornerRadius: VALID_CORNER_RADII.has(rec.cornerRadius as WebsiteCornerRadius)
      ? (rec.cornerRadius as WebsiteCornerRadius)
      : defaults.cornerRadius,
    buttonStyle: VALID_BUTTON_STYLES.has(rec.buttonStyle as WebsiteButtonStyle)
      ? (rec.buttonStyle as WebsiteButtonStyle)
      : defaults.buttonStyle,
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
