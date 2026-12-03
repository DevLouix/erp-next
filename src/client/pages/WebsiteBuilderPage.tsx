import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Globe,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  LayoutTemplate,
  Monitor,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  Instance,
  StorageFolder,
  Website,
  WebsiteBlock,
  WebsiteBlockAlign,
  WebsiteBlockItem,
  WebsiteBlockSurface,
  WebsiteBlockType,
  WebsiteButtonStyle,
  WebsiteCornerRadius,
  WebsiteFontPairing,
  WebsiteHeaderStyle,
  WebsiteNavLink,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
  WebsiteTemplateId,
  WebsiteThemePreset,
  WebsiteTrailingSlashMode,
} from '../../shared/types.js';
import {
  BLOCK_VARIANT_OPTIONS,
  defaultWebsiteSiteSettings,
  listWebsiteTemplates,
  newWebsiteBlock,
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import { renderSharedWebsitePage } from '../../shared/siteRenderer.js';
import {
  WEBSITE_BLOCK_ALIGNS,
  WEBSITE_BLOCK_SURFACES,
  WEBSITE_BUTTON_STYLES,
  WEBSITE_CORNER_RADII,
  WEBSITE_FONT_PAIRINGS,
  WEBSITE_HEADER_STYLES,
  WEBSITE_THEME_PRESETS,
  WEBSITE_TRAILING_SLASH_MODES,
} from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
import { MediaPickerModal } from '../components/MediaPickerModal.js';
import { StatusText } from '../components/StatusText.js';

interface WebsiteBuilderPageProps {
  instances: Instance[];
  websites: Website[];
  selectedInstanceId: string | null;
  onSelectInstance: (id: string) => void;
  onOpenWorkspace?: (instanceId: string) => void;
  onRefresh: () => void;
}

type BuilderTab = 'pages' | 'settings' | 'redirects' | 'domains';
type MobilePane = 'editor' | 'preview';
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

const THEME_META: Record<
  WebsiteThemePreset,
  { label: string; bgHex: string; inkHex: string }
> = {
  'editorial-light': { label: 'Editorial Light', bgHex: '#ffffff', inkHex: '#17231f' },
  'executive-slate': { label: 'Executive Slate', bgHex: '#0f172a', inkHex: '#f8fafc' },
  'warm-stone': { label: 'Warm Stone', bgHex: '#faf8f5', inkHex: '#1c1917' },
  'high-contrast': { label: 'High Contrast', bgHex: '#f4f4f5', inkHex: '#09090b' },
  'obsidian-noir': { label: 'Obsidian Noir', bgHex: '#09090b', inkHex: '#fafafa' },
  'midnight-emerald': { label: 'Midnight Emerald', bgHex: '#061a15', inkHex: '#f3f7f5' },
  'nordic-frost': { label: 'Nordic Frost', bgHex: '#f5f8fc', inkHex: '#0f1c2e' },
  'cobalt-studio': { label: 'Cobalt Studio', bgHex: '#eff4ff', inkHex: '#0b1220' },
};

const FONT_LABELS: Record<WebsiteFontPairing, string> = {
  'jakarta-dm': 'Plus Jakarta Sans + DM Sans',
  'playfair-source': 'Playfair Display + Source Sans 3',
  'manrope-mono': 'Manrope + IBM Plex Mono',
  'bricolage-public': 'Bricolage Grotesque + Public Sans',
  'outfit-jakarta': 'Outfit + Plus Jakarta Sans',
  'cormorant-dm': 'Cormorant Garamond + DM Sans',
};

const CORNER_RADIUS_LABELS: Record<WebsiteCornerRadius, string> = {
  sharp: 'Sharp Architectural (4px)',
  balanced: 'Balanced Modern (14px)',
  soft: 'Soft Organic (24px)',
};

const BUTTON_STYLE_LABELS: Record<WebsiteButtonStyle, string> = {
  pill: 'Pill Capsule',
  rounded: 'Rounded Rectangle',
  square: 'Crisp Square',
};

const BLOCK_SURFACE_LABELS: Record<WebsiteBlockSurface, string> = {
  default: 'Canvas',
  muted: 'Soft Muted',
  contrast: 'High Contrast',
  accent: 'Brand Accent',
};

interface BlockCatalogEntry {
  type: WebsiteBlockType;
  label: string;
  category: 'Hero & Layout' | 'Commerce & Showcase' | 'Trust & Data' | 'Conversion';
  summary: string;
}

const BLOCK_CATALOG: BlockCatalogEntry[] = [
  { type: 'hero', label: 'Hero Banner', category: 'Hero & Layout', summary: 'Split, centered, or full-bleed headline with dual CTAs.' },
  { type: 'bento-grid', label: 'Bento Grid', category: 'Hero & Layout', summary: 'Asymmetric mosaic highlights for capabilities and architecture.' },
  { type: 'split-content', label: 'Split Content', category: 'Hero & Layout', summary: 'Balanced copy column paired with visual frame or photo.' },
  { type: 'gallery', label: 'Visual Gallery', category: 'Hero & Layout', summary: 'Widescreen portfolio, lookbook, or architecture gallery.' },
  { type: 'custom-content', label: 'Custom HTML', category: 'Hero & Layout', summary: 'Sanitized HTML markup or custom embedded tables.' },

  { type: 'product-showcase', label: 'Product Showcase', category: 'Commerce & Showcase', summary: 'Catalog items with pricing, badges, imagery, and CTAs.' },
  { type: 'feature-grid', label: 'Feature Grid', category: 'Commerce & Showcase', summary: 'Clean multi-column capabilities or service pillars.' },
  { type: 'comparison-table', label: 'Comparison Table', category: 'Commerce & Showcase', summary: 'Two-column feature matrix or technical specification table.' },
  { type: 'timeline', label: 'Process / Timeline', category: 'Commerce & Showcase', summary: 'Numbered rollout phases or chronological changelog.' },
  { type: 'video-embed', label: 'Video Embed', category: 'Commerce & Showcase', summary: 'Responsive YouTube, Vimeo, or MP4 walkthrough frame.' },

  { type: 'stats', label: 'KPI Metrics Strip', category: 'Trust & Data', summary: 'Tabular figures highlighting SLA, volume, and savings.' },
  { type: 'logo-strip', label: 'Logo Bar', category: 'Trust & Data', summary: 'Partner, client, or publication trust wordmarks.' },
  { type: 'testimonials', label: 'Testimonials', category: 'Trust & Data', summary: 'Verified executive quotes with role and company credit.' },
  { type: 'case-studies', label: 'Case Studies', category: 'Trust & Data', summary: 'Outcome briefs with measurable lift and category tags.' },
  { type: 'team', label: 'Leadership / Team', category: 'Trust & Data', summary: 'Principal profiles with monograms or portrait imagery.' },

  { type: 'pricing', label: 'Pricing & Retainers', category: 'Conversion', summary: 'Plan comparison tiers with highlighted recommendation.' },
  { type: 'faq', label: 'FAQ Accordion', category: 'Conversion', summary: 'Expandable objections and onboarding answers.' },
  { type: 'newsletter', label: 'Newsletter Signup', category: 'Conversion', summary: 'Email subscription band routed straight to inquiry events.' },
  { type: 'cta', label: 'Call to Action Band', category: 'Conversion', summary: 'Focused conversion banner with dual action links.' },
  { type: 'contact', label: 'Contact & RFQ Form', category: 'Conversion', summary: 'Live lead intake form connected to your ERP pipeline.' },
];

const BLOCK_LABEL_MAP: Record<WebsiteBlockType, string> = Object.fromEntries(
  BLOCK_CATALOG.map((c) => [c.type, c.label]),
) as Record<WebsiteBlockType, string>;

const ITEM_BLOCK_TYPES = new Set<WebsiteBlockType>([
  'bento-grid',
  'product-showcase',
  'gallery',
  'feature-grid',
  'stats',
  'comparison-table',
  'timeline',
  'pricing',
  'testimonials',
  'case-studies',
  'team',
  'logo-strip',
  'faq',
]);

const CTA_BLOCK_TYPES = new Set<WebsiteBlockType>([
  'hero',
  'split-content',
  'video-embed',
  'newsletter',
  'cta',
  'contact',
]);
const SECONDARY_CTA_BLOCK_TYPES = new Set<WebsiteBlockType>([
  'hero',
  'split-content',
  'video-embed',
  'cta',
]);
const IMAGE_BLOCK_TYPES = new Set<WebsiteBlockType>(['hero', 'split-content']);
const ITEM_MEDIA_TYPES = new Set<WebsiteBlockType>(['product-showcase', 'gallery', 'team']);
const ITEM_ACTION_TYPES = new Set<WebsiteBlockType>([
  'product-showcase',
  'pricing',
  'bento-grid',
  'case-studies',
  'feature-grid',
]);

function testRedirectMatch(
  rules: WebsiteRedirectRule[],
  rawInput: string,
): { statusCode: 301 | 302; location: string; ruleSource: string } | null {
  const input = rawInput.trim();
  if (!input) return null;
  const qIdx = input.indexOf('?');
  const pathPart = qIdx >= 0 ? input.slice(0, qIdx) : input;
  const queryPart = qIdx >= 0 ? input.slice(qIdx) : '';
  const trimmed = pathPart.replace(/^\/+|\/+$/g, '');
  const origPath = trimmed ? `/${trimmed}` : '/';
  const normPath = origPath.toLowerCase();
  if (normPath === '/') return null;

  for (const rule of rules) {
    if (!rule.enabled) continue;
    let target: string | null = null;
    if (!rule.sourcePath.includes('*')) {
      if (rule.sourcePath === normPath) {
        target = rule.targetUrl;
      }
    } else {
      const prefix = rule.sourcePath.slice(0, -1);
      const barePrefix = prefix.slice(0, -1);
      if (normPath === barePrefix || normPath.startsWith(prefix)) {
        const suffix = normPath === barePrefix ? '' : origPath.slice(prefix.length);
        if (rule.targetUrl.includes('$1')) {
          target = rule.targetUrl.replace(/\$1/g, suffix);
        } else if (suffix) {
          const sep = rule.targetUrl.endsWith('/') ? '' : '/';
          target = `${rule.targetUrl}${sep}${suffix}`;
        } else {
          target = rule.targetUrl;
        }
      }
    }
    if (target) {
      let location = target;
      if (rule.preserveQuery && queryPart) {
        location += location.includes('?') ? `&${queryPart.slice(1)}` : queryPart;
      }
      return { statusCode: rule.statusCode, location, ruleSource: rule.sourcePath };
    }
  }
  return null;
}

export function WebsiteBuilderPage({
  instances,
  websites,
  selectedInstanceId,
  onSelectInstance,
  onOpenWorkspace,
  onRefresh,
}: WebsiteBuilderPageProps) {
  const readyInstances = useMemo(
    () => instances.filter((i) => i.status === 'ready'),
    [instances],
  );
  const currentInstanceId = selectedInstanceId || readyInstances[0]?.id || '';
  const currentInstance = readyInstances.find((i) => i.id === currentInstanceId) ?? null;
  const website = websites.find((w) => w.instanceId === currentInstanceId) ?? null;

  const [tab, setTab] = useState<BuilderTab>('pages');
  const [mobilePane, setMobilePane] = useState<MobilePane>('editor');
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>('desktop');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [accentColor, setAccentColor] = useState('#1F5E43');
  const [logoUrl, setLogoUrl] = useState('');
  const [siteSettings, setSiteSettings] = useState<WebsiteSiteSettings>(() =>
    defaultWebsiteSiteSettings(),
  );
  const [pages, setPages] = useState<WebsitePage[]>([]);
  const [redirects, setRedirects] = useState<WebsiteRedirectRule[]>([]);
  const [redirectProbe, setRedirectProbe] = useState('');
  const [activePageId, setActivePageId] = useState<string>('');
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [showBlockLibrary, setShowBlockLibrary] = useState(false);
  const [newBlockType, setNewBlockType] = useState<WebsiteBlockType>('bento-grid');
  const [domainInput, setDomainInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [mediaPicker, setMediaPicker] = useState<{
    title: string;
    folder: StorageFolder;
    accept?: string;
    mediaFilter?: 'images' | 'videos' | 'all';
    onSelect: (url: string) => void;
  } | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setToolsMenuOpen(false);
  }, [currentInstanceId]);

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [toolsMenuOpen]);

  useEffect(() => {
    if (website) {
      const normalizedPages = normalizeWebsitePages(website.pages);
      setTitle(website.title ?? '');
      setTagline(website.tagline ?? '');
      setAccentColor(website.accentColor || '#1F5E43');
      setLogoUrl(website.logoUrl ?? '');
      setSiteSettings(
        normalizeWebsiteSiteSettings(website.siteSettings, website.title, website.tagline),
      );
      setRedirects(normalizeWebsiteRedirects(website.redirects));
      setPages(normalizedPages);
      const nextActiveId = normalizedPages.some((p) => p.id === activePageId)
        ? activePageId
        : normalizedPages[0]?.id ?? '';
      setActivePageId(nextActiveId);
      const firstBlockId = normalizedPages.find((p) => p.id === nextActiveId)?.blocks[0]?.id;
      if (firstBlockId) {
        setExpandedBlocks((prev) =>
          Object.keys(prev).length === 0 ? { [firstBlockId]: true } : prev,
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website]);

  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0] ?? null;
  const effectiveHomeSlug = resolveHomePageSlug(pages, siteSettings.homePageSlug);
  const domainAliases = Array.isArray(website?.domainAliases) ? website.domainAliases : [];

  const activeWebsiteDomain =
    website?.customDomain &&
    ['active', 'configuring', 'verified'].includes(website.customDomainStatus ?? '')
      ? website.customDomain
      : null;

  const sitePublicPath = website
    ? activePage?.slug && activePage.slug !== effectiveHomeSlug
      ? `/sites/${encodeURIComponent(website.slug)}/${encodeURIComponent(activePage.slug)}`
      : `/sites/${encodeURIComponent(website.slug)}`
    : '';

  const publicHref = activeWebsiteDomain
    ? `https://${activeWebsiteDomain}${activePage?.slug && activePage.slug !== effectiveHomeSlug ? `/${encodeURIComponent(activePage.slug)}` : ''}`
    : sitePublicPath;

  const erpAdminHost = currentInstance
    ? currentInstance.customDomain &&
      ['active', 'configuring', 'verified'].includes(currentInstance.customDomainStatus ?? '')
      ? currentInstance.customDomain
      : currentInstance.hostname
    : '';

  const templates = listWebsiteTemplates();
  const redirectTestResult = useMemo(
    () => testRedirectMatch(redirects, redirectProbe),
    [redirects, redirectProbe],
  );

  const draftWebsiteSnapshot: Website | null = useMemo(() => {
    if (!website) return null;
    return {
      ...website,
      title: title || website.title,
      tagline,
      accentColor,
      logoUrl,
      siteSettings,
      pages,
      redirects,
    };
  }, [website, title, tagline, accentColor, logoUrl, siteSettings, pages, redirects]);

  const livePreviewHtml = useMemo(() => {
    if (!draftWebsiteSnapshot || !activePage) return '';
    return renderSharedWebsitePage(draftWebsiteSnapshot, activePage, draftWebsiteSnapshot.hostname, {
      preview: true,
      previewPageSwitchLinks: true,
      bannerText: '',
    });
  }, [draftWebsiteSnapshot, activePage]);

  const run = async (fn: () => Promise<void>, okMessage: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(okMessage);
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Website update failed');
    } finally {
      setBusy(false);
    }
  };

  const toggleBlockExpanded = (blockId: string) => {
    setExpandedBlocks((prev) => ({ ...prev, [blockId]: !prev[blockId] }));
  };

  const addPage = () => {
    const idx = pages.length + 1;
    const id = `pg_${Date.now()}`;
    const heroBlock = newWebsiteBlock('hero', `blk_${Date.now()}`);
    const created: WebsitePage = {
      id,
      slug: `page-${idx}`,
      title: `Page ${idx}`,
      metaTitle: `Page ${idx}`,
      metaDescription: '',
      blocks: [heroBlock],
    };
    setPages([...pages, created]);
    setActivePageId(id);
    setExpandedBlocks((prev) => ({ ...prev, [heroBlock.id]: true }));
  };

  const duplicateActivePage = () => {
    if (!activePage) return;
    const id = `pg_${Date.now()}`;
    const slugSet = new Set(pages.map((p) => p.slug));
    let candidate = `${activePage.slug}-copy`;
    let n = 2;
    while (slugSet.has(candidate)) {
      candidate = `${activePage.slug}-copy-${n}`;
      n += 1;
    }
    const cloned: WebsitePage = {
      ...activePage,
      id,
      slug: candidate,
      title: `${activePage.title} Copy`,
      metaTitle: activePage.metaTitle ? `${activePage.metaTitle} Copy` : `${activePage.title} Copy`,
      blocks: (activePage.blocks ?? []).map((b, i) => ({
        ...b,
        id: `blk_${Date.now()}_${i}`,
        items: (b.items ?? []).map((it) => ({ ...it })),
      })),
    };
    setPages([...pages, cloned]);
    setActivePageId(id);
  };

  const setAsHomePage = (slug: string) => {
    if (!website) return;
    const nextSettings = { ...siteSettings, homePageSlug: slug };
    setSiteSettings(nextSettings);
    if (website.pages.some((p) => p.slug === slug)) {
      void run(async () => {
        await api.updateWebsiteSettings(website.id, {
          title,
          tagline,
          accentColor,
          logoUrl,
          siteSettings: nextSettings,
          expectedVersion: website.version,
        });
      }, `Set "/${slug}" as the public home page.`);
    } else {
      setNotice(`Marked "/${slug}" as home page locally. Click Save Pages first, then Save Site Settings.`);
    }
  };

  const deletePage = (pageId: string) => {
    if (pages.length <= 1) return;
    const target = pages.find((p) => p.id === pageId);
    const next = pages.filter((p) => p.id !== pageId);
    setPages(next);
    if (activePageId === pageId) {
      setActivePageId(next[0]?.id ?? '');
    }
    if (target && target.slug === siteSettings.homePageSlug) {
      const fallback = next[0]?.slug ?? 'home';
      setSiteSettings((s) => ({ ...s, homePageSlug: fallback }));
    }
  };

  const addBlockOfType = (type: WebsiteBlockType) => {
    if (!activePage) return;
    const block = newWebsiteBlock(type, `blk_${Date.now()}`);
    setPages(
      pages.map((p) => (p.id === activePage.id ? { ...p, blocks: [...(p.blocks ?? []), block] } : p)),
    );
    setExpandedBlocks((prev) => ({ ...prev, [block.id]: true }));
    setShowBlockLibrary(false);
  };

  const duplicateBlock = (blockId: string) => {
    if (!activePage) return;
    const blocks = activePage.blocks ?? [];
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return;
    const src = blocks[idx]!;
    const clone: WebsiteBlock = {
      ...src,
      id: `blk_${Date.now()}`,
      items: (src.items ?? []).map((it) => ({ ...it })),
    };
    const nextBlocks = [...blocks];
    nextBlocks.splice(idx + 1, 0, clone);
    setPages(pages.map((p) => (p.id === activePage.id ? { ...p, blocks: nextBlocks } : p)));
    setExpandedBlocks((prev) => ({ ...prev, [clone.id]: true }));
  };

  const updateBlock = (blockId: string, patch: Partial<WebsiteBlock>) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              blocks: (p.blocks ?? []).map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
            }
          : p,
      ),
    );
  };

  const addBlockItem = (blockId: string) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              blocks: (p.blocks ?? []).map((b) =>
                b.id === blockId
                  ? {
                      ...b,
                      items: [
                        ...(b.items ?? []),
                        {
                          title:
                            b.type === 'comparison-table'
                              ? 'New capability | Included | Not available'
                              : 'New highlight item',
                          body: 'Describe the outcome or specification clearly.',
                          meta: '',
                          badge: '',
                          imageUrl: '',
                          href: '',
                          ctaLabel: '',
                          highlighted: false,
                        },
                      ],
                    }
                  : b,
              ),
            }
          : p,
      ),
    );
  };

  const updateBlockItem = (
    blockId: string,
    idx: number,
    patch: Partial<WebsiteBlockItem>,
  ) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              blocks: (p.blocks ?? []).map((b) =>
                b.id === blockId
                  ? {
                      ...b,
                      items: (b.items ?? []).map((item, i) => (i === idx ? { ...item, ...patch } : item)),
                    }
                  : b,
              ),
            }
          : p,
      ),
    );
  };

  const removeBlockItem = (blockId: string, idx: number) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              blocks: (p.blocks ?? []).map((b) =>
                b.id === blockId ? { ...b, items: (b.items ?? []).filter((_, i) => i !== idx) } : b,
              ),
            }
          : p,
      ),
    );
  };

  const moveBlock = (blockId: string, delta: -1 | 1) => {
    if (!activePage) return;
    const blocks = activePage.blocks ?? [];
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return;
    const target = idx + delta;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setPages(pages.map((p) => (p.id === activePage.id ? { ...p, blocks: copy } : p)));
  };

  const removeBlock = (blockId: string) => {
    if (!activePage) return;
    setPages(
      pages.map((p) =>
        p.id === activePage.id
          ? { ...p, blocks: (p.blocks ?? []).filter((b) => b.id !== blockId) }
          : p,
      ),
    );
  };

  const addNavLink = (kind: 'customNavLinks' | 'footerLinks') => {
    const nextLink: WebsiteNavLink = { label: 'New link', href: '/contact', external: false };
    setSiteSettings((s) => ({
      ...s,
      [kind]: [...s[kind], nextLink],
    }));
  };

  const updateNavLink = (
    kind: 'customNavLinks' | 'footerLinks',
    idx: number,
    patch: Partial<WebsiteNavLink>,
  ) => {
    setSiteSettings((s) => ({
      ...s,
      [kind]: s[kind].map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    }));
  };

  const removeNavLink = (kind: 'customNavLinks' | 'footerLinks', idx: number) => {
    setSiteSettings((s) => ({
      ...s,
      [kind]: s[kind].filter((_, i) => i !== idx),
    }));
  };

  const addRedirectRule = (presetSource = '/old-page', presetTarget = '/') => {
    const rule: WebsiteRedirectRule = {
      id: `redir_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      sourcePath: presetSource,
      targetUrl: presetTarget,
      statusCode: 301,
      enabled: true,
      preserveQuery: true,
    };
    setRedirects((prev) => [...prev, rule]);
  };

  const updateRedirectRule = (id: string, patch: Partial<WebsiteRedirectRule>) => {
    setRedirects((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const moveRedirectRule = (id: string, delta: -1 | 1) => {
    const idx = redirects.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const target = idx + delta;
    if (target < 0 || target >= redirects.length) return;
    const copy = [...redirects];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    setRedirects(copy);
  };

  const removeRedirectRule = (id: string) => {
    setRedirects((prev) => prev.filter((r) => r.id !== id));
  };

  const exportStaticHtml = () => {
    if (!draftWebsiteSnapshot || !activePage) return;
    const html = renderSharedWebsitePage(
      draftWebsiteSnapshot,
      activePage,
      draftWebsiteSnapshot.hostname,
      { preview: false },
    );
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draftWebsiteSnapshot.slug}-${activePage.slug}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Studio Command Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:px-5 sm:py-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          {/* Left Context Cluster */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 min-w-0">
            {currentInstance && onOpenWorkspace && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenWorkspace(currentInstance.id)}
                  title="Back to workspace details"
                  className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Workspace
                </button>
                <span
                  className="hidden sm:inline-block h-5 w-px bg-slate-200 dark:bg-slate-800 shrink-0"
                  aria-hidden="true"
                />
              </>
            )}

            <label
              htmlFor="wb-workspace-select"
              className={
                currentInstance && onOpenWorkspace
                  ? 'sr-only'
                  : 'text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0'
              }
            >
              Workspace
            </label>
            <select
              id="wb-workspace-select"
              value={currentInstanceId}
              onChange={(e) => onSelectInstance(e.target.value)}
              title={
                currentInstance
                  ? `${currentInstance.companyName} (${currentInstance.hostname})`
                  : undefined
              }
              className="w-full sm:w-[250px] md:w-[290px] xl:w-[245px] 2xl:w-[300px] min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 truncate focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {readyInstances.length === 0 ? (
                <option value="">No ready workspaces</option>
              ) : (
                readyInstances.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.companyName} ({inst.hostname})
                  </option>
                ))
              )}
            </select>

            {website && (
              <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pl-0.5">
                <StatusText status={website.status} />
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">v{website.version}</span>
              </div>
            )}
          </div>

          {/* Right Action Cluster */}
          {website && (
            <div className="grid grid-cols-2 sm:flex sm:flex-nowrap items-center sm:justify-end gap-2 w-full xl:w-auto shrink-0">
              <a
                href={publicHref}
                target="_blank"
                rel="noopener noreferrer"
                title="Open Public Site"
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                Open Site
                <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <div ref={toolsMenuRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={toolsMenuOpen}
                  onClick={() => setToolsMenuOpen((open) => !open)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                  Tools
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${toolsMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {toolsMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Website studio tools"
                    className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg py-1.5 z-30"
                  >
                    <a
                      role="menuitem"
                      href={`/api/websites/${encodeURIComponent(website.id)}/preview/${encodeURIComponent(activePage?.slug || effectiveHomeSlug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setToolsMenuOpen(false)}
                      className="flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1">
                          Draft Preview
                          <ExternalLink className="w-3 h-3 text-slate-400" />
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Inspect unpublished render
                        </div>
                      </div>
                    </a>

                    {currentInstance && (
                      <a
                        role="menuitem"
                        href={`https://${erpAdminHost}/app/web-page`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setToolsMenuOpen(false)}
                        className="flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                            ERP Admin Desk
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Frappe Desk Web Pages
                          </div>
                        </div>
                      </a>
                    )}

                    <div
                      className="my-1.5 border-t border-slate-100 dark:border-slate-800"
                      role="separator"
                    />

                    <button
                      role="menuitem"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setToolsMenuOpen(false);
                        void run(async () => {
                          await api.syncWebsite(website.id);
                        }, 'Two-way Frappe Desk sync queued. Pages & settings mirror cleanly while ERP Admin stays isolated.');
                      }}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 disabled:opacity-50 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Sync Frappe
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Mirror pages &amp; settings
                        </div>
                      </div>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        exportStaticHtml();
                      }}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Export HTML
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Download active page markup
                        </div>
                      </div>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.updateWebsitePages(website.id, pages, website.version);
                  }, 'Pages saved and queued for Frappe Desk sync.')
                }
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                <Save className="w-3.5 h-3.5" />
                Save Pages
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.publishWebsite(website.id, website.version);
                  }, 'Website publish job queued! Public storefront is separated from ERP Admin.')
                }
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                <Rocket className="w-3.5 h-3.5" />
                Publish Site
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Explicit URL Flow Separation Strip */}
      {website && currentInstance && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Public Customer Website
              </div>
              <div className="text-xs font-mono text-slate-900 dark:text-slate-100 truncate mt-0.5">
                {activeWebsiteDomain ?? website.hostname}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                Preview path: /sites/{website.slug} · Home: /{effectiveHomeSlug}
              </div>
            </div>
            <a
              href={publicHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              Visit
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                ERP User Admin Side (/app)
              </div>
              <div className="text-xs font-mono text-slate-900 dark:text-slate-100 truncate mt-0.5">
                {erpAdminHost}/app
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Isolated from customer pages · Web Pages mirror into Desk
              </div>
            </div>
            <a
              href={`https://${erpAdminHost}/app`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              Open ERP
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Template Picker (8 Flagship Archetypes) */}
      {currentInstance && !website && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Choose a flagship starter architecture for {currentInstance.companyName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Each template initializes multi-page layouts, typography pairings, and curated blocks on its dedicated public host while keeping {erpAdminHost}/app isolated.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {templates.map((tpl) => {
              const preset = tpl.recommendedSettings.themePreset ?? 'editorial-light';
              const themeInfo = THEME_META[preset];
              return (
                <div
                  key={tpl.id}
                  className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-emerald-600 transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {tpl.category}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-black/15"
                          style={{ backgroundColor: themeInfo.bgHex }}
                          title={themeInfo.label}
                          aria-hidden="true"
                        />
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-black/15"
                          style={{ backgroundColor: tpl.accentColor }}
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {tpl.description}
                    </p>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-2.5 font-mono">
                      {tpl.pages.length} pages · {tpl.pages.map((p) => `/${p.slug}`).join(', ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api.createWebsite(currentInstance.id, tpl.id);
                      }, `Provisioned ${tpl.name} website.`)
                    }
                    className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Use {tpl.name}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Split Editor + Live Preview */}
      {website && (
        <div className="space-y-4">
          {/* Mobile / Tablet Pane Switcher (< xl) */}
          <div className="xl:hidden flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setMobilePane('editor')}
              className={`flex-1 min-h-[44px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mobilePane === 'editor'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Studio Editor
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('preview')}
              className={`flex-1 min-h-[44px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mobilePane === 'preview'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Live Preview
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Studio Controls */}
            <div
              className={`xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
                mobilePane === 'editor' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="flex items-center gap-1 p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-x-auto max-w-full">
                {(
                  [
                    ['pages', 'Pages & Blocks'],
                    ['settings', 'Design & Settings'],
                    ['redirects', `Redirects (${redirects.length})`],
                    ['domains', 'Domains & Aliases'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      tab === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'pages' && (
                <div className="p-4 sm:p-5 space-y-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {pages.map((p) => {
                        const isHome = p.slug === effectiveHomeSlug;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setActivePageId(p.id)}
                            className={`min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                              p.id === activePage?.id
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isHome && <Home className="w-3 h-3" aria-label="Home page" />}
                            /{p.slug}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={addPage}
                      className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-md whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Page
                    </button>
                  </div>

                  {activePage && (
                    <div className="space-y-4">
                      <div className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs text-slate-500 mb-1">Page Title</label>
                            <input
                              type="text"
                              value={activePage.title}
                              onChange={(e) =>
                                setPages(
                                  pages.map((p) =>
                                    p.id === activePage.id ? { ...p, title: e.target.value } : p,
                                  ),
                                )
                              }
                              className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-slate-500 mb-1">URL Slug</label>
                            <input
                              type="text"
                              value={activePage.slug}
                              onChange={(e) =>
                                setPages(
                                  pages.map((p) =>
                                    p.id === activePage.id ? { ...p, slug: e.target.value } : p,
                                  ),
                                )
                              }
                              className="w-full min-h-[42px] px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={activePage.metaTitle}
                            onChange={(e) =>
                              setPages(
                                pages.map((p) =>
                                  p.id === activePage.id ? { ...p, metaTitle: e.target.value } : p,
                                ),
                              )
                            }
                            placeholder="SEO Meta Title"
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          />
                          <input
                            type="text"
                            value={activePage.metaDescription}
                            onChange={(e) =>
                              setPages(
                                pages.map((p) =>
                                  p.id === activePage.id
                                    ? { ...p, metaDescription: e.target.value }
                                    : p,
                                ),
                              )
                            }
                            placeholder="SEO Meta Description"
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={duplicateActivePage}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Duplicate Page
                          </button>
                          {activePage.slug !== effectiveHomeSlug && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setAsHomePage(activePage.slug)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                            >
                              <Home className="w-3.5 h-3.5" />
                              Set as Home Page
                            </button>
                          )}
                          {pages.length > 1 && activePage.slug !== effectiveHomeSlug && (
                            <button
                              type="button"
                              onClick={() => deletePage(activePage.id)}
                              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-600 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 ml-auto"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Blocks Stack */}
                      <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
                        {(activePage.blocks ?? []).map((blk, i) => {
                          const isExpanded = Boolean(expandedBlocks[blk.id]);
                          const variants = BLOCK_VARIANT_OPTIONS[blk.type] ?? [];
                          const blockLabel = BLOCK_LABEL_MAP[blk.type] ?? blk.type;
                          return (
                            <div
                              key={blk.id}
                              className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-hidden"
                            >
                              <div className="flex items-center justify-between gap-2 p-2.5 sm:px-3">
                                <button
                                  type="button"
                                  onClick={() => toggleBlockExpanded(blk.id)}
                                  className="flex-1 min-w-0 flex items-center gap-2 text-left min-h-[36px]"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                      {i + 1}. {blockLabel}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {blk.heading || blk.eyebrow || blk.type}
                                    </div>
                                  </div>
                                </button>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => moveBlock(blk.id, -1)}
                                    className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                    aria-label="Move block up"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveBlock(blk.id, 1)}
                                    className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                    aria-label="Move block down"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => duplicateBlock(blk.id)}
                                    className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-emerald-600"
                                    aria-label="Duplicate block"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeBlock(blk.id)}
                                    className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                    aria-label="Remove block"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="p-3 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                                  {/* Layout Controls Row */}
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    <div>
                                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                        Surface Band
                                      </label>
                                      <select
                                        value={blk.surface ?? 'default'}
                                        onChange={(e) =>
                                          updateBlock(blk.id, {
                                            surface: e.target.value as WebsiteBlockSurface,
                                          })
                                        }
                                        className="w-full min-h-[34px] px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                      >
                                        {WEBSITE_BLOCK_SURFACES.map((s) => (
                                          <option key={s} value={s}>
                                            {BLOCK_SURFACE_LABELS[s]}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                        Alignment
                                      </label>
                                      <select
                                        value={blk.align ?? 'left'}
                                        onChange={(e) =>
                                          updateBlock(blk.id, {
                                            align: e.target.value as WebsiteBlockAlign,
                                          })
                                        }
                                        className="w-full min-h-[34px] px-2 py-1 text-[11px] capitalize bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                      >
                                        {WEBSITE_BLOCK_ALIGNS.map((al) => (
                                          <option key={al} value={al}>
                                            {al}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    {variants.length > 0 && (
                                      <div className="col-span-2 sm:col-span-1">
                                        <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                          Layout Variant
                                        </label>
                                        <select
                                          value={blk.variant || variants[0]!.value}
                                          onChange={(e) =>
                                            updateBlock(blk.id, { variant: e.target.value })
                                          }
                                          className="w-full min-h-[34px] px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                        >
                                          {variants.map((v) => (
                                            <option key={v.value} value={v.value}>
                                              {v.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </div>

                                  <input
                                    type="text"
                                    value={blk.eyebrow}
                                    onChange={(e) => updateBlock(blk.id, { eyebrow: e.target.value })}
                                    placeholder="Eyebrow label (optional)"
                                    className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                  />
                                  <input
                                    type="text"
                                    value={blk.heading}
                                    onChange={(e) => updateBlock(blk.id, { heading: e.target.value })}
                                    placeholder="Section heading"
                                    className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                  />
                                  <textarea
                                    rows={2}
                                    value={blk.body}
                                    onChange={(e) => updateBlock(blk.id, { body: e.target.value })}
                                    placeholder="Section copy..."
                                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                  />

                                  {CTA_BLOCK_TYPES.has(blk.type) && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <input
                                        type="text"
                                        value={blk.ctaLabel}
                                        onChange={(e) => updateBlock(blk.id, { ctaLabel: e.target.value })}
                                        placeholder="Primary Button Label"
                                        className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                      />
                                      <input
                                        type="text"
                                        value={blk.ctaHref}
                                        onChange={(e) => updateBlock(blk.id, { ctaHref: e.target.value })}
                                        placeholder="Primary Link (/contact or https://...)"
                                        className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                      />
                                    </div>
                                  )}

                                  {SECONDARY_CTA_BLOCK_TYPES.has(blk.type) && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <input
                                        type="text"
                                        value={blk.secondaryCtaLabel ?? ''}
                                        onChange={(e) =>
                                          updateBlock(blk.id, { secondaryCtaLabel: e.target.value })
                                        }
                                        placeholder="Secondary Button (optional)"
                                        className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                      />
                                      <input
                                        type="text"
                                        value={blk.secondaryCtaHref ?? ''}
                                        onChange={(e) =>
                                          updateBlock(blk.id, { secondaryCtaHref: e.target.value })
                                        }
                                        placeholder="Secondary Link (/services)"
                                        className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                      />
                                    </div>
                                  )}

                                  {IMAGE_BLOCK_TYPES.has(blk.type) && (
                                    <div className="space-y-1.5">
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <div className="flex items-center gap-1.5">
                                          <input
                                            type="text"
                                            inputMode="url"
                                            value={blk.imageUrl}
                                            onChange={(e) => updateBlock(blk.id, { imageUrl: e.target.value })}
                                            placeholder="/media/... or https://..."
                                            className="flex-1 min-w-0 min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                          />
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setMediaPicker({
                                                title: `Select visual for ${blockLabel}`,
                                                folder: 'media',
                                                accept: 'image/*,.svg',
                                                mediaFilter: 'images',
                                                onSelect: (url) => updateBlock(blk.id, { imageUrl: url }),
                                              })
                                            }
                                            className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
                                            title="Upload or browse media library"
                                          >
                                            <Upload className="w-3 h-3" />
                                            Upload
                                          </button>
                                        </div>
                                        <input
                                          type="text"
                                          value={blk.imageAlt}
                                          onChange={(e) => updateBlock(blk.id, { imageAlt: e.target.value })}
                                          placeholder="Image Alt / Visual Caption"
                                          className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                        />
                                      </div>
                                      {blk.imageUrl && (
                                        <div className="flex items-center gap-2 text-[11px] text-slate-500">
                                          <img
                                            src={blk.imageUrl}
                                            alt=""
                                            className="w-8 h-6 rounded object-cover border border-slate-200 dark:border-slate-700"
                                          />
                                          <span className="font-mono truncate">{blk.imageUrl}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {blk.type === 'video-embed' && (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        inputMode="url"
                                        value={blk.embedUrl ?? ''}
                                        onChange={(e) => updateBlock(blk.id, { embedUrl: e.target.value })}
                                        placeholder="YouTube, Vimeo, HTTPS MP4, or /media/... video"
                                        className="flex-1 min-w-0 min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setMediaPicker({
                                            title: 'Upload or pick MP4/WebM Video',
                                            folder: 'media',
                                            accept: 'video/mp4,video/webm,.mp4,.webm',
                                            mediaFilter: 'videos',
                                            onSelect: (url) => updateBlock(blk.id, { embedUrl: url }),
                                          })
                                        }
                                        className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
                                      >
                                        <Upload className="w-3 h-3" />
                                        Upload MP4
                                      </button>
                                    </div>
                                  )}

                                  {blk.type === 'custom-content' && (
                                    <textarea
                                      rows={3}
                                      value={blk.customHtml ?? ''}
                                      onChange={(e) => updateBlock(blk.id, { customHtml: e.target.value })}
                                      placeholder="Custom / Frappe synced HTML markup..."
                                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                    />
                                  )}

                                  <details className="text-xs text-slate-500">
                                    <summary className="cursor-pointer select-none py-1 font-medium">
                                      Block Custom CSS
                                    </summary>
                                    <textarea
                                      rows={2}
                                      value={blk.customCss ?? ''}
                                      onChange={(e) => updateBlock(blk.id, { customCss: e.target.value })}
                                      placeholder=".hero { padding-top: 6rem; }"
                                      className="mt-1.5 w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                    />
                                  </details>

                                  {(ITEM_BLOCK_TYPES.has(blk.type) || (blk.items ?? []).length > 0) && (
                                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                                      {(blk.items ?? []).map((item, itemIdx) => (
                                        <div
                                          key={itemIdx}
                                          className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                                        >
                                          <div className="flex items-center gap-2">
                                            <input
                                              type="text"
                                              value={item.title}
                                              onChange={(e) =>
                                                updateBlockItem(blk.id, itemIdx, { title: e.target.value })
                                              }
                                              placeholder={
                                                blk.type === 'comparison-table'
                                                  ? 'Feature | Ours | Legacy'
                                                  : 'Item title'
                                              }
                                              className="flex-1 min-h-[36px] px-2 py-1 text-xs font-medium bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => removeBlockItem(blk.id, itemIdx)}
                                              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                              aria-label="Remove item"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                          <input
                                            type="text"
                                            value={item.body}
                                            onChange={(e) =>
                                              updateBlockItem(blk.id, itemIdx, { body: e.target.value })
                                            }
                                            placeholder="Description / subtitle / bio"
                                            className="w-full min-h-[36px] px-2 py-1 text-xs bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                          />
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                            <input
                                              type="text"
                                              value={item.meta}
                                              onChange={(e) =>
                                                updateBlockItem(blk.id, itemIdx, { meta: e.target.value })
                                              }
                                              placeholder={
                                                blk.type === 'pricing'
                                                  ? 'Price (e.g. $690 / mo)'
                                                  : 'Meta / role / price'
                                              }
                                              className="w-full min-h-[34px] px-2 py-1 text-[11px] font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                            />
                                            <input
                                              type="text"
                                              value={item.badge ?? ''}
                                              onChange={(e) =>
                                                updateBlockItem(blk.id, itemIdx, { badge: e.target.value })
                                              }
                                              placeholder="Category / Badge / Step #"
                                              className="w-full min-h-[34px] px-2 py-1 text-[11px] bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                            />
                                          </div>
                                          {ITEM_MEDIA_TYPES.has(blk.type) && (
                                            <div className="flex items-center gap-1.5">
                                              <input
                                                type="text"
                                                inputMode="url"
                                                value={item.imageUrl ?? ''}
                                                onChange={(e) =>
                                                  updateBlockItem(blk.id, itemIdx, { imageUrl: e.target.value })
                                                }
                                                placeholder="/media/... or https://..."
                                                className="flex-1 min-w-0 min-h-[34px] px-2 py-1 text-[11px] font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                              />
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setMediaPicker({
                                                    title: `Media for "${item.title || 'Block item'}"`,
                                                    folder: 'media',
                                                    accept: 'image/*,.svg',
                                                    mediaFilter: 'images',
                                                    onSelect: (url) =>
                                                      updateBlockItem(blk.id, itemIdx, { imageUrl: url }),
                                                  })
                                                }
                                                className="min-h-[34px] inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap shrink-0"
                                              >
                                                <ImageIcon className="w-3 h-3" />
                                                Media
                                              </button>
                                            </div>
                                          )}
                                          {ITEM_ACTION_TYPES.has(blk.type) && (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                              <input
                                                type="text"
                                                value={item.ctaLabel ?? ''}
                                                onChange={(e) =>
                                                  updateBlockItem(blk.id, itemIdx, {
                                                    ctaLabel: e.target.value,
                                                  })
                                                }
                                                placeholder="Card CTA label (optional)"
                                                className="w-full min-h-[34px] px-2 py-1 text-[11px] bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                              />
                                              <input
                                                type="text"
                                                value={item.href ?? ''}
                                                onChange={(e) =>
                                                  updateBlockItem(blk.id, itemIdx, { href: e.target.value })
                                                }
                                                placeholder="Card link (/contact)"
                                                className="w-full min-h-[34px] px-2 py-1 text-[11px] font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                              />
                                            </div>
                                          )}
                                          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer pt-0.5">
                                            <input
                                              type="checkbox"
                                              checked={Boolean(item.highlighted)}
                                              onChange={(e) =>
                                                updateBlockItem(blk.id, itemIdx, {
                                                  highlighted: e.target.checked,
                                                })
                                              }
                                              className="rounded border-slate-300"
                                            />
                                            Highlight / feature this item
                                          </label>
                                        </div>
                                      ))}
                                      <button
                                        type="button"
                                        onClick={() => addBlockItem(blk.id)}
                                        className="min-h-[36px] inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        Add Item
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Categorized Block Picker & Quick Add */}
                      <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <select
                            value={newBlockType}
                            onChange={(e) => setNewBlockType(e.target.value as WebsiteBlockType)}
                            className="flex-1 min-h-[44px] sm:min-h-[40px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {(
                              [
                                'Hero & Layout',
                                'Commerce & Showcase',
                                'Trust & Data',
                                'Conversion',
                              ] as const
                            ).map((category) => (
                              <optgroup key={category} label={category}>
                                {BLOCK_CATALOG.filter((b) => b.category === category).map((b) => (
                                  <option key={b.type} value={b.type}>
                                    {b.label}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => addBlockOfType(newBlockType)}
                              className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Block
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowBlockLibrary((v) => !v)}
                              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              title="Browse visual block catalog"
                            >
                              <LayoutGrid className="w-3.5 h-3.5" />
                              Catalog
                            </button>
                          </div>
                        </div>

                        {showBlockLibrary && (
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 max-h-[300px] overflow-y-auto">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                20 Modular Block Library
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowBlockLibrary(false)}
                                className="text-xs text-slate-500 hover:text-slate-800"
                              >
                                Close
                              </button>
                            </div>
                            {(
                              [
                                'Hero & Layout',
                                'Commerce & Showcase',
                                'Trust & Data',
                                'Conversion',
                              ] as const
                            ).map((category) => (
                              <div key={category} className="space-y-1.5">
                                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                  {category}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {BLOCK_CATALOG.filter((b) => b.category === category).map((entry) => (
                                    <button
                                      key={entry.type}
                                      type="button"
                                      onClick={() => addBlockOfType(entry.type)}
                                      className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-600 text-left transition-colors"
                                    >
                                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                        {entry.label}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                                        {entry.summary}
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'settings' && (
                <div className="p-4 sm:p-5 space-y-5 max-h-[760px] overflow-y-auto">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api.updateWebsiteSettings(website.id, {
                          title,
                          tagline,
                          accentColor,
                          logoUrl,
                          siteSettings,
                          expectedVersion: website.version,
                        });
                      }, 'Site settings saved and queued for Frappe Website Settings sync.');
                    }}
                    className="space-y-5"
                  >
                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Brand & Identity
                      </h4>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Site Title
                        </label>
                        <input
                          type="text"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full min-h-[42px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Tagline
                        </label>
                        <input
                          type="text"
                          value={tagline}
                          onChange={(e) => setTagline(e.target.value)}
                          className="w-full min-h-[42px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Accent Color
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={accentColor}
                              onChange={(e) => setAccentColor(e.target.value)}
                              className="w-10 h-10 rounded border border-slate-300 dark:border-slate-700 cursor-pointer shrink-0"
                            />
                            <input
                              type="text"
                              value={accentColor}
                              onChange={(e) => setAccentColor(e.target.value)}
                              className="flex-1 min-h-[42px] px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Brand Logo
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="url"
                              value={logoUrl}
                              onChange={(e) => setLogoUrl(e.target.value)}
                              placeholder="/media/... or https://..."
                              className="flex-1 min-w-0 min-h-[42px] px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setMediaPicker({
                                  title: 'Select or Upload Brand Logo',
                                  folder: 'brand',
                                  accept: 'image/*,.svg,.ico',
                                  mediaFilter: 'images',
                                  onSelect: (url) => setLogoUrl(url),
                                })
                              }
                              className="min-h-[42px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Upload
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Favicon
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="url"
                              value={siteSettings.faviconUrl}
                              onChange={(e) =>
                                setSiteSettings((s) => ({ ...s, faviconUrl: e.target.value }))
                              }
                              placeholder="/media/.../favicon.ico"
                              className="flex-1 min-w-0 min-h-[42px] px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setMediaPicker({
                                  title: 'Select or Upload Favicon',
                                  folder: 'brand',
                                  accept: 'image/x-icon,image/png,image/svg+xml,.ico,.png,.svg',
                                  mediaFilter: 'images',
                                  onSelect: (url) =>
                                    setSiteSettings((s) => ({ ...s, faviconUrl: url })),
                                })
                              }
                              className="min-h-[42px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Upload
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Social Share OG Image
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="url"
                              value={siteSettings.ogImageUrl}
                              onChange={(e) =>
                                setSiteSettings((s) => ({ ...s, ogImageUrl: e.target.value }))
                              }
                              placeholder="/media/.../og-cover.png"
                              className="flex-1 min-w-0 min-h-[42px] px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setMediaPicker({
                                  title: 'Select or Upload Social OG Image',
                                  folder: 'media',
                                  accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp',
                                  mediaFilter: 'images',
                                  onSelect: (url) =>
                                    setSiteSettings((s) => ({ ...s, ogImageUrl: url })),
                                })
                              }
                              className="min-h-[42px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Upload
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Design System Tokens
                      </h4>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                          Theme Palette
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          {WEBSITE_THEME_PRESETS.map((preset) => {
                            const meta = THEME_META[preset];
                            const selected = siteSettings.themePreset === preset;
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setSiteSettings((s) => ({ ...s, themePreset: preset }))
                                }
                                className={`min-h-[40px] px-2.5 py-1.5 rounded-lg border text-left flex items-center gap-2 transition-colors ${
                                  selected
                                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span
                                  className="w-4 h-4 rounded border border-black/15 shrink-0"
                                  style={{ backgroundColor: meta.bgHex }}
                                  aria-hidden="true"
                                />
                                <span className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate">
                                  {meta.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Font Pairing
                          </label>
                          <select
                            value={siteSettings.fontPairing}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                fontPairing: e.target.value as WebsiteFontPairing,
                              }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {WEBSITE_FONT_PAIRINGS.map((font) => (
                              <option key={font} value={font}>
                                {FONT_LABELS[font]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Corner Geometry
                          </label>
                          <select
                            value={siteSettings.cornerRadius ?? 'balanced'}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                cornerRadius: e.target.value as WebsiteCornerRadius,
                              }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {WEBSITE_CORNER_RADII.map((cr) => (
                              <option key={cr} value={cr}>
                                {CORNER_RADIUS_LABELS[cr]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Button Shape
                        </label>
                        <select
                          value={siteSettings.buttonStyle ?? 'pill'}
                          onChange={(e) =>
                            setSiteSettings((s) => ({
                              ...s,
                              buttonStyle: e.target.value as WebsiteButtonStyle,
                            }))
                          }
                          className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        >
                          {WEBSITE_BUTTON_STYLES.map((bs) => (
                            <option key={bs} value={bs}>
                              {BUTTON_STYLE_LABELS[bs]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Navigation, Home Page & Announcement
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Public Home Page (/)
                          </label>
                          <select
                            value={effectiveHomeSlug}
                            onChange={(e) =>
                              setSiteSettings((s) => ({ ...s, homePageSlug: e.target.value }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {pages.map((p) => (
                              <option key={p.id} value={p.slug}>
                                /{p.slug} ({p.title})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Header Style
                          </label>
                          <select
                            value={siteSettings.headerStyle}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                headerStyle: e.target.value as WebsiteHeaderStyle,
                              }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs capitalize bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {WEBSITE_HEADER_STYLES.map((hs) => (
                              <option key={hs} value={hs}>
                                {hs}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={siteSettings.showHeaderCta}
                            onChange={(e) =>
                              setSiteSettings((s) => ({ ...s, showHeaderCta: e.target.checked }))
                            }
                            className="rounded border-slate-300"
                          />
                          Show Header Action Button
                        </label>
                        {siteSettings.showHeaderCta && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={siteSettings.headerCtaLabel}
                              onChange={(e) =>
                                setSiteSettings((s) => ({ ...s, headerCtaLabel: e.target.value }))
                              }
                              placeholder="Button label (e.g. Contact us)"
                              className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                            <input
                              type="text"
                              value={siteSettings.headerCtaHref}
                              onChange={(e) =>
                                setSiteSettings((s) => ({ ...s, headerCtaHref: e.target.value }))
                              }
                              placeholder="/contact"
                              className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                          </div>
                        )}
                      </div>

                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={siteSettings.announcementEnabled}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                announcementEnabled: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300"
                          />
                          Enable Top Announcement Bar
                        </label>
                        {siteSettings.announcementEnabled && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={siteSettings.announcementText}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  announcementText: e.target.value,
                                }))
                              }
                              placeholder="Now accepting Q4 onboarding..."
                              className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                            <input
                              type="text"
                              value={siteSettings.announcementHref}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  announcementHref: e.target.value,
                                }))
                              }
                              placeholder="Optional link (/services)"
                              className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                            Extra Header Links ({siteSettings.customNavLinks.length}/12)
                          </span>
                          <button
                            type="button"
                            onClick={() => addNavLink('customNavLinks')}
                            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[32px]"
                          >
                            + Add Link
                          </button>
                        </div>
                        {siteSettings.customNavLinks.map((lnk, idx) => (
                          <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                            <input
                              type="text"
                              value={lnk.label}
                              onChange={(e) =>
                                updateNavLink('customNavLinks', idx, { label: e.target.value })
                              }
                              placeholder="Label"
                              className="w-full sm:w-28 min-h-[38px] px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                            />
                            <input
                              type="text"
                              value={lnk.href}
                              onChange={(e) =>
                                updateNavLink('customNavLinks', idx, { href: e.target.value })
                              }
                              placeholder="https://... or /path"
                              className="flex-1 min-h-[38px] px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => removeNavLink('customNavLinks', idx)}
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-red-600"
                              aria-label="Remove header link"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Footer & SEO Controls
                      </h4>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Footer Text
                        </label>
                        <input
                          type="text"
                          value={siteSettings.footerText}
                          onChange={(e) =>
                            setSiteSettings((s) => ({ ...s, footerText: e.target.value }))
                          }
                          placeholder="© 2026 Company Name. All rights reserved."
                          className="w-full min-h-[42px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                            Footer Links ({siteSettings.footerLinks.length}/12)
                          </span>
                          <button
                            type="button"
                            onClick={() => addNavLink('footerLinks')}
                            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[32px]"
                          >
                            + Add Link
                          </button>
                        </div>
                        {siteSettings.footerLinks.map((lnk, idx) => (
                          <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                            <input
                              type="text"
                              value={lnk.label}
                              onChange={(e) =>
                                updateNavLink('footerLinks', idx, { label: e.target.value })
                              }
                              placeholder="Privacy"
                              className="w-full sm:w-28 min-h-[38px] px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                            />
                            <input
                              type="text"
                              value={lnk.href}
                              onChange={(e) =>
                                updateNavLink('footerLinks', idx, { href: e.target.value })
                              }
                              placeholder="/privacy"
                              className="flex-1 min-h-[38px] px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => removeNavLink('footerLinks', idx)}
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-red-600"
                              aria-label="Remove footer link"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Trailing Slash Behavior
                          </label>
                          <select
                            value={siteSettings.trailingSlashMode}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                trailingSlashMode: e.target.value as WebsiteTrailingSlashMode,
                              }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs capitalize bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {WEBSITE_TRAILING_SLASH_MODES.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            GA4 / Plausible Analytics ID
                          </label>
                          <input
                            type="text"
                            value={siteSettings.analyticsId}
                            onChange={(e) =>
                              setSiteSettings((s) => ({ ...s, analyticsId: e.target.value }))
                            }
                            placeholder="G-XXXXXXXX or example.com"
                            className="w-full min-h-[42px] px-2.5 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
                        <input
                          type="checkbox"
                          checked={siteSettings.searchEngineIndexing}
                          onChange={(e) =>
                            setSiteSettings((s) => ({
                              ...s,
                              searchEngineIndexing: e.target.checked,
                            }))
                          }
                          className="rounded border-slate-300"
                        />
                        Allow search engine indexing (robots.txt & sitemap.xml)
                      </label>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Global Custom CSS
                        </label>
                        <textarea
                          rows={3}
                          value={siteSettings.customCss}
                          onChange={(e) =>
                            setSiteSettings((s) => ({ ...s, customCss: e.target.value }))
                          }
                          placeholder=".hero h1 { letter-spacing: -0.04em; }"
                          className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                    >
                      Save Design & Site Settings
                    </button>
                  </form>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Switch Flagship Template (updates pages & recommended tokens)
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {templates.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          disabled={busy || website.templateId === t.id}
                          onClick={() =>
                            void run(async () => {
                              await api.switchWebsiteTemplate(
                                website.id,
                                t.id as WebsiteTemplateId,
                                website.version,
                              );
                            }, `Switched template to ${t.name}.`)
                          }
                          className="min-h-[44px] px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {t.name}
                            </span>
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: t.accentColor }}
                              aria-hidden="true"
                            />
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">{t.category}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'redirects' && (
                <div className="p-4 sm:p-5 space-y-4">
                  <div className="space-y-1">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      HTTP URL Redirects ({redirects.length}/100)
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Supports exact paths (`/old-pricing`), trailing wildcards (`/blog/*` → `/work/$1`), and 301/302 status codes synced to Frappe Website Settings.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => addRedirectRule('/old-page', `/${effectiveHomeSlug}`)}
                      className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Redirect Rule
                    </button>
                    {erpAdminHost && (
                      <button
                        type="button"
                        onClick={() =>
                          addRedirectRule('/erp', `https://${erpAdminHost}/app`)
                        }
                        className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                      >
                        + /erp → ERP Admin
                      </button>
                    )}
                  </div>

                  <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                    {redirects.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                        No URL redirect rules configured yet.
                      </div>
                    ) : (
                      redirects.map((rule) => (
                        <div
                          key={rule.id}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-slate-500 mb-0.5">
                                Source Path
                              </label>
                              <input
                                type="text"
                                value={rule.sourcePath}
                                onChange={(e) =>
                                  updateRedirectRule(rule.id, { sourcePath: e.target.value })
                                }
                                placeholder="/old-page or /blog/*"
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-500 mb-0.5">
                                Target URL
                              </label>
                              <input
                                type="text"
                                value={rule.targetUrl}
                                onChange={(e) =>
                                  updateRedirectRule(rule.id, { targetUrl: e.target.value })
                                }
                                placeholder="/new-page or https://..."
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-3">
                              <select
                                value={rule.statusCode}
                                onChange={(e) =>
                                  updateRedirectRule(rule.id, {
                                    statusCode: Number(e.target.value) === 302 ? 302 : 301,
                                  })
                                }
                                className="min-h-[34px] px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded"
                              >
                                <option value={301}>301 Permanent</option>
                                <option value={302}>302 Temporary</option>
                              </select>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.preserveQuery}
                                  onChange={(e) =>
                                    updateRedirectRule(rule.id, {
                                      preserveQuery: e.target.checked,
                                    })
                                  }
                                />
                                Preserve query
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={rule.enabled}
                                  onChange={(e) =>
                                    updateRedirectRule(rule.id, { enabled: e.target.checked })
                                  }
                                />
                                Active
                              </label>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => moveRedirectRule(rule.id, -1)}
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                aria-label="Move rule up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveRedirectRule(rule.id, 1)}
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                aria-label="Move rule down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeRedirectRule(rule.id)}
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                aria-label="Delete rule"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Interactive Redirect Tester */}
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Test Path Resolution
                    </label>
                    <input
                      type="text"
                      value={redirectProbe}
                      onChange={(e) => setRedirectProbe(e.target.value)}
                      placeholder="/case-studies?utm_source=linkedin"
                      className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded"
                    />
                    {redirectProbe.trim() && (
                      <div className="text-xs font-mono">
                        {redirectTestResult ? (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            HTTP {redirectTestResult.statusCode} → {redirectTestResult.location} (matched{' '}
                            {redirectTestResult.ruleSource})
                          </span>
                        ) : (
                          <span className="text-slate-500">No active redirect matches this path.</span>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api.updateWebsiteRedirects(website.id, redirects, website.version);
                      }, 'URL redirects saved and queued for Frappe Website Settings sync.')
                    }
                    className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                  >
                    Save Redirects
                  </button>
                </div>
              )}

              {tab === 'domains' && (
                <div className="p-4 sm:p-5 space-y-5">
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Public Website Custom Domain
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Serves only your public website pages and custom redirects (never your ERP Admin portal).
                    </p>
                    {website.customDomain ? (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">
                            {website.customDomain}
                          </span>
                          <StatusText status={website.customDomainStatus ?? 'pending'} />
                        </div>
                        {website.customDomainVerificationToken &&
                          ['pending', 'failed'].includes(website.customDomainStatus ?? '') && (
                            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                              <div className="break-all">
                                TXT Host:{' '}
                                <span className="font-mono text-slate-900 dark:text-slate-200">
                                  _erpnext-website-verification.{website.customDomain}
                                </span>
                              </div>
                              <div className="break-all">
                                TXT Value:{' '}
                                <span className="font-mono text-slate-900 dark:text-slate-200">
                                  {website.customDomainVerificationToken}
                                </span>
                              </div>
                              <div className="break-all">
                                CNAME Target:{' '}
                                <span className="font-mono text-slate-900 dark:text-slate-200">
                                  {website.hostname}
                                </span>
                              </div>
                            </div>
                          )}
                        <div className="flex flex-wrap items-center gap-2">
                          {['active', 'configuring', 'verified'].includes(
                            website.customDomainStatus ?? '',
                          ) && (
                            <a
                              href={`https://${website.customDomain}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                            >
                              Visit Domain
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {['pending', 'failed'].includes(website.customDomainStatus ?? '') && (
                            <button
                              type="button"
                              onClick={() =>
                                void run(async () => {
                                  await api.verifyWebsiteDomain(website.id);
                                }, 'Primary website domain verified.')
                              }
                              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md"
                            >
                              Verify DNS
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void run(async () => {
                                await api.detachWebsiteDomain(website.id);
                              }, 'Primary domain detachment queued.')
                            }
                            className="min-h-[40px] px-3 py-1.5 text-xs text-red-600 border border-red-200 rounded-md"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void run(async () => {
                            await api.attachWebsiteDomain(website.id, domainInput);
                            setDomainInput('');
                          }, 'Primary website domain attached.');
                        }}
                        className="flex flex-col sm:flex-row gap-2"
                      >
                        <input
                          type="text"
                          required
                          value={domainInput}
                          onChange={(e) => setDomainInput(e.target.value)}
                          placeholder="www.yourcompany.com"
                          className="flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        />
                        <button
                          type="submit"
                          className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg whitespace-nowrap"
                        >
                          Attach
                        </button>
                      </form>
                    )}
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Domain Aliases ({domainAliases.length}/20)
                    </h4>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          await api.addWebsiteAlias(website.id, aliasInput);
                          setAliasInput('');
                        }, 'Added domain alias.');
                      }}
                      className="flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="text"
                        required
                        value={aliasInput}
                        onChange={(e) => setAliasInput(e.target.value)}
                        placeholder="eu.yourcompany.com"
                        className="flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg whitespace-nowrap"
                      >
                        Add Alias
                      </button>
                    </form>

                    <div className="space-y-2">
                      {domainAliases.map((alias) => (
                        <div
                          key={alias.id}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-mono text-slate-800 dark:text-slate-200 break-all">
                                {alias.domain}
                              </div>
                              <StatusText status={alias.status} />
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {['pending', 'failed'].includes(alias.status) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void run(async () => {
                                      await api.verifyWebsiteAlias(website.id, alias.id);
                                    }, 'Alias verified and queued.')
                                  }
                                  className="min-h-[36px] px-2.5 py-1 text-xs text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 rounded font-medium"
                                >
                                  Verify
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void run(async () => {
                                    await api.removeWebsiteAlias(website.id, alias.id);
                                  }, 'Alias removed.')
                                }
                                className="min-h-[36px] px-2.5 py-1 text-xs text-red-600 border border-red-200 dark:border-red-900 rounded"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                          {['pending', 'failed'].includes(alias.status) && (
                            <div className="text-slate-500 dark:text-slate-400 space-y-1 pt-1.5 border-t border-slate-200 dark:border-slate-800 font-mono">
                              <div className="break-all">
                                TXT: _erpnext-website-verification.{alias.domain} ={' '}
                                {alias.verificationToken}
                              </div>
                              <div className="break-all">CNAME: {website.hostname}</div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right Live Multi-Page High-Fidelity Preview */}
            <div
              className={`xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
                mobilePane === 'preview' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 gap-2.5">
                <a
                  href={publicHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-xs text-slate-600 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-400 font-mono truncate min-w-0 flex-1"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{activeWebsiteDomain ?? sitePublicPath}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>

                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 max-w-full">
                  <div className="flex items-center gap-1 overflow-x-auto max-w-[190px] sm:max-w-[230px]">
                    {pages.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setActivePageId(p.id)}
                        className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors shrink-0 ${
                          p.id === activePage?.id
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {p.title}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md shrink-0">
                    {(
                      [
                        ['desktop', Monitor, 'Desktop preview'],
                        ['tablet', Tablet, 'Tablet preview'],
                        ['mobile', Smartphone, 'Mobile preview'],
                      ] as const
                    ).map(([vp, Icon, label]) => (
                      <button
                        key={vp}
                        type="button"
                        onClick={() => setPreviewViewport(vp)}
                        aria-label={label}
                        title={label}
                        className={`min-w-[34px] min-h-[32px] flex items-center justify-center rounded transition-colors ${
                          previewViewport === vp
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-slate-100 dark:bg-slate-950 overflow-x-auto">
                <div
                  className={`transition-all duration-200 ${
                    previewViewport === 'mobile'
                      ? 'w-[390px] max-w-full mx-auto border-x border-slate-300 dark:border-slate-700'
                      : previewViewport === 'tablet'
                        ? 'w-[768px] max-w-full mx-auto border-x border-slate-300 dark:border-slate-700'
                        : 'w-full'
                  }`}
                >
                  <iframe
                    title={`Live preview for ${activePage?.title ?? website.title}`}
                    srcDoc={livePreviewHtml}
                    sandbox="allow-same-origin"
                    className="w-full h-[760px] border-0 bg-white block"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {!currentInstance && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <LayoutTemplate className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No ready ERP workspaces available
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Provision an ERPNext workspace first; once it reaches ready status you can attach a public website here.
          </p>
        </div>
      )}

      {currentInstance && mediaPicker && (
        <MediaPickerModal
          open={Boolean(mediaPicker)}
          title={mediaPicker.title}
          instanceId={currentInstance.id}
          websiteId={website?.id}
          defaultFolder={mediaPicker.folder}
          accept={mediaPicker.accept}
          mediaFilter={mediaPicker.mediaFilter}
          onClose={() => setMediaPicker(null)}
          onSelect={(url) => {
            mediaPicker.onSelect(url);
            setNotice('Asset selected. Save Pages or Site Settings to persist changes.');
          }}
        />
      )}
    </div>
  );
}
