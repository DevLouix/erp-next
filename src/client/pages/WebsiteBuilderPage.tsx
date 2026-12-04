import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  Focus,
  Globe,
  Home,
  Image as ImageIcon,
  Inbox,
  LayoutGrid,
  LayoutTemplate,
  Maximize2,
  Monitor,
  MoreHorizontal,
  PanelBottom,
  PanelTop,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Instance,
  StorageFolder,
  Website,
  WebsiteInquiry,
  WebsiteInquiryStatus,
  WebsiteBlock,
  WebsiteBlockAlign,
  WebsiteBlockItem,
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
  WEBSITE_BLOCK_PADDINGS,
  WEBSITE_BLOCK_SURFACES,
  WEBSITE_BUTTON_STYLES,
  WEBSITE_CORNER_RADII,
  WEBSITE_FONT_PAIRINGS,
  WEBSITE_FOOTER_LAYOUTS,
  WEBSITE_HEADER_LAYOUTS,
  WEBSITE_HEADER_STYLES,
  WEBSITE_NAV_MODES,
  WEBSITE_SOCIAL_PLATFORMS,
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

type BuilderTab = 'pages' | 'globals' | 'settings' | 'redirects' | 'domains' | 'leads';
type MobilePane = 'editor' | 'preview';
type DesktopFocusMode = 'split' | 'editor' | 'preview';
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';
type SettingsSectionKey = 'brand' | 'tokens' | 'seo' | 'templates';
type GlobalSectionKey = 'announcement' | 'header' | 'preFooter' | 'footer' | 'utilities';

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
  const [desktopFocus, setDesktopFocus] = useState<DesktopFocusMode>('split');
  const [showUrlStrip, setShowUrlStrip] = useState(true);
  const [showPageMeta, setShowPageMeta] = useState(true);
  const [showHiddenBlocksInPreview, setShowHiddenBlocksInPreview] = useState(false);
  const [hideHiddenBlocksInList, setHideHiddenBlocksInList] = useState(false);
  const [settingsSections, setSettingsSections] = useState<Record<SettingsSectionKey, boolean>>({
    brand: true,
    tokens: true,
    seo: true,
    templates: true,
  });
  const [globalSections, setGlobalSections] = useState<Record<GlobalSectionKey, boolean>>({
    announcement: true,
    header: true,
    preFooter: true,
    footer: true,
    utilities: true,
  });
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
  const [blockSearch, setBlockSearch] = useState('');
  const [newBlockType, setNewBlockType] = useState<WebsiteBlockType>('bento-grid');
  const [domainInput, setDomainInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importMode, setImportMode] = useState<'replace-all' | 'pages-only' | 'design-only'>(
    'replace-all',
  );
  const [mediaPicker, setMediaPicker] = useState<{
    title: string;
    folder: StorageFolder;
    accept?: string;
    mediaFilter?: 'images' | 'videos' | 'all';
    onSelect: (url: string) => void;
  } | null>(null);
  const [inquiries, setInquiries] = useState<WebsiteInquiry[]>([]);
  const [inquiriesLoading, setInquiriesLoading] = useState(false);
  const [leadStatusFilter, setLeadStatusFilter] = useState<'all' | WebsiteInquiryStatus>('all');
  const [syncingInquiryId, setSyncingInquiryId] = useState<string | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  const loadInquiries = async (websiteId: string) => {
    setInquiriesLoading(true);
    try {
      const res = await api.listWebsiteInquiries(websiteId);
      setInquiries(res.inquiries);
    } catch {
      // ignore transient poll failure
    } finally {
      setInquiriesLoading(false);
    }
  };

  useEffect(() => {
    if (website?.id) {
      void loadInquiries(website.id);
    } else {
      setInquiries([]);
    }
  }, [website?.id]);

  useEffect(() => {
    if (tab === 'leads' && website?.id) {
      void loadInquiries(website.id);
    }
  }, [tab, website?.id]);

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
      includeHiddenBlocks: showHiddenBlocksInPreview,
    });
  }, [draftWebsiteSnapshot, activePage, showHiddenBlocksInPreview]);

  const activeBlocks = activePage?.blocks ?? [];
  const hiddenBlockCount = activeBlocks.filter((b) => Boolean(b.hidden)).length;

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

  const expandAllBlocks = () => {
    const next: Record<string, boolean> = {};
    for (const b of activePage?.blocks ?? []) {
      next[b.id] = true;
    }
    setExpandedBlocks(next);
  };

  const collapseAllBlocks = () => {
    setExpandedBlocks({});
  };

  const focusOnlyBlock = (blockId: string) => {
    setExpandedBlocks({ [blockId]: true });
  };

  const toggleSettingsSection = (key: SettingsSectionKey) => {
    setSettingsSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllSettingsSections = (open: boolean) => {
    setSettingsSections({
      brand: open,
      tokens: open,
      seo: open,
      templates: open,
    });
  };

  const toggleGlobalSection = (key: GlobalSectionKey) => {
    setGlobalSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllGlobalSections = (open: boolean) => {
    setGlobalSections({
      announcement: open,
      header: open,
      preFooter: open,
      footer: open,
      utilities: open,
    });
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

  const addFooterColumn = () => {
    setSiteSettings((s) => {
      const cols = s.footerColumns ?? [];
      if (cols.length >= 4) return s;
      const nextCol: WebsiteFooterColumn = {
        heading: `Column ${cols.length + 1}`,
        links: [{ label: 'Overview', href: '/' }],
      };
      return { ...s, footerColumns: [...cols, nextCol] };
    });
  };

  const updateFooterColumnHeading = (colIdx: number, heading: string) => {
    setSiteSettings((s) => ({
      ...s,
      footerColumns: (s.footerColumns ?? []).map((col, idx) =>
        idx === colIdx ? { ...col, heading } : col,
      ),
    }));
  };

  const removeFooterColumn = (colIdx: number) => {
    setSiteSettings((s) => ({
      ...s,
      footerColumns: (s.footerColumns ?? []).filter((_, idx) => idx !== colIdx),
    }));
  };

  const addFooterColumnLink = (colIdx: number) => {
    setSiteSettings((s) => ({
      ...s,
      footerColumns: (s.footerColumns ?? []).map((col, idx) =>
        idx === colIdx && col.links.length < 8
          ? { ...col, links: [...col.links, { label: 'Page', href: '/contact' }] }
          : col,
      ),
    }));
  };

  const updateFooterColumnLink = (
    colIdx: number,
    linkIdx: number,
    patch: Partial<WebsiteNavLink>,
  ) => {
    setSiteSettings((s) => ({
      ...s,
      footerColumns: (s.footerColumns ?? []).map((col, idx) =>
        idx === colIdx
          ? {
              ...col,
              links: col.links.map((lnk, lIdx) => (lIdx === linkIdx ? { ...lnk, ...patch } : lnk)),
            }
          : col,
      ),
    }));
  };

  const removeFooterColumnLink = (colIdx: number, linkIdx: number) => {
    setSiteSettings((s) => ({
      ...s,
      footerColumns: (s.footerColumns ?? []).map((col, idx) =>
        idx === colIdx
          ? { ...col, links: col.links.filter((_, lIdx) => lIdx !== linkIdx) }
          : col,
      ),
    }));
  };

  const addSocialLink = () => {
    setSiteSettings((s) => {
      const links = s.footerSocialLinks ?? [];
      if (links.length >= 8) return s;
      const next: WebsiteSocialLink = { platform: 'linkedin', url: 'https://linkedin.com' };
      return { ...s, footerSocialLinks: [...links, next] };
    });
  };

  const updateSocialLink = (idx: number, patch: Partial<WebsiteSocialLink>) => {
    setSiteSettings((s) => ({
      ...s,
      footerSocialLinks: (s.footerSocialLinks ?? []).map((item, i) =>
        i === idx ? { ...item, ...patch } : item,
      ),
    }));
  };

  const removeSocialLink = (idx: number) => {
    setSiteSettings((s) => ({
      ...s,
      footerSocialLinks: (s.footerSocialLinks ?? []).filter((_, i) => i !== idx),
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
                          Export Active HTML
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Download visible page markup
                        </div>
                      </div>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        void api.downloadFile(
                          `/api/exports/website/${encodeURIComponent(website.id)}`,
                          `${website.slug}-website-bundle.json`,
                        );
                      }}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                    >
                      <FileJson className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Export Website Bundle
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Portable JSON for reuse
                        </div>
                      </div>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        void api.downloadFile(
                          `/api/exports/website/${encodeURIComponent(website.id)}?format=frappe`,
                          `${website.slug}.frappe-docs.json`,
                        );
                      }}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Export Frappe Doc Bundle
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          For bench import-doc
                        </div>
                      </div>
                    </button>

                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setImportJsonText('');
                        setImportMode('replace-all');
                        setImportModalOpen(true);
                      }}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 mt-0.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Import Website JSON
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Reuse from another site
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

      {/* Explicit URL Flow Separation Strip (collapsible for focus) */}
      {website && currentInstance && showUrlStrip && (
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
          {/* Focus & Panel Visibility Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5">
            {/* Mobile / Tablet Pane Switcher (< xl) */}
            <div className="xl:hidden flex-1 flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMobilePane('editor')}
                className={`flex-1 min-h-[38px] px-3 py-1 text-xs font-medium rounded-md transition-colors ${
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
                className={`flex-1 min-h-[38px] px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  mobilePane === 'preview'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Live Preview
              </button>
            </div>

            {/* Desktop Focus Switcher (xl+) */}
            <div className="hidden xl:flex items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Focus
              </span>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(
                  [
                    ['split', Columns2, 'Split View'],
                    ['editor', SlidersHorizontal, 'Editor Focus'],
                    ['preview', Maximize2, 'Preview Focus'],
                  ] as const
                ).map(([mode, Icon, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setDesktopFocus(mode)}
                    className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      desktopFocus === mode
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowUrlStrip((v) => !v)}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {showUrlStrip ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showUrlStrip ? 'Hide Host Strip' : 'Show Host Strip'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Studio Controls */}
            <div
              className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
                mobilePane === 'editor' ? 'block' : 'hidden'
              } ${
                desktopFocus === 'editor'
                  ? 'xl:block xl:col-span-12'
                  : desktopFocus === 'split'
                    ? 'xl:block xl:col-span-5'
                    : 'xl:hidden'
              }`}
            >
              <div className="flex items-center gap-1 p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-x-auto max-w-full">
                {(
                  [
                    ['pages', 'Pages & Blocks'],
                    ['globals', 'Globals'],
                    ['settings', 'Design & Settings'],
                    ['redirects', `Redirects (${redirects.length})`],
                    ['domains', 'Domains & Aliases'],
                    ['leads', `Leads (${inquiries.length})`],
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
                      <div className="pb-3 border-b border-slate-200 dark:border-slate-800 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setShowPageMeta((v) => !v)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white min-h-[32px]"
                          >
                            {showPageMeta ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            Page Details &amp; SEO ({activePage.title})
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowPageMeta((v) => !v)}
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
                          >
                            {showPageMeta ? 'Hide' : 'Show'}
                          </button>
                        </div>

                        {showPageMeta && (
                          <div className="space-y-3">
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

                            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Global Chrome &amp; Navigation Overrides
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                                <label className="inline-flex items-center gap-2 cursor-pointer min-h-[30px]">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(activePage.hideInNav)}
                                    onChange={(e) =>
                                      setPages(
                                        pages.map((p) =>
                                          p.id === activePage.id
                                            ? { ...p, hideInNav: e.target.checked }
                                            : p,
                                        ),
                                      )
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  Hide from Top Nav
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer min-h-[30px]">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(activePage.hideHeader)}
                                    onChange={(e) =>
                                      setPages(
                                        pages.map((p) =>
                                          p.id === activePage.id
                                            ? { ...p, hideHeader: e.target.checked }
                                            : p,
                                        ),
                                      )
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  Hide Global Header
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer min-h-[30px]">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(activePage.hideFooter)}
                                    onChange={(e) =>
                                      setPages(
                                        pages.map((p) =>
                                          p.id === activePage.id
                                            ? { ...p, hideFooter: e.target.checked }
                                            : p,
                                        ),
                                      )
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  Hide Global Footer
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer min-h-[30px]">
                                  <input
                                    type="checkbox"
                                    checked={
                                      Boolean(activePage.hideAnnouncement) ||
                                      Boolean(activePage.hidePreFooter)
                                    }
                                    onChange={(e) =>
                                      setPages(
                                        pages.map((p) =>
                                          p.id === activePage.id
                                            ? {
                                                ...p,
                                                hideAnnouncement: e.target.checked,
                                                hidePreFooter: e.target.checked,
                                              }
                                            : p,
                                        ),
                                      )
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  Hide Banner &amp; Pre-Footer
                                </label>
                              </div>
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
                        )}
                      </div>

                      {/* Block Stack Focus Toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {activeBlocks.length - hiddenBlockCount} visible
                          {hiddenBlockCount > 0 ? ` · ${hiddenBlockCount} hidden` : ''}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={expandAllBlocks}
                            className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          >
                            Expand All
                          </button>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={collapseAllBlocks}
                            className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          >
                            Collapse All
                          </button>
                          {hiddenBlockCount > 0 && (
                            <>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                ·
                              </span>
                              <button
                                type="button"
                                onClick={() => setHideHiddenBlocksInList((v) => !v)}
                                className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline"
                              >
                                {hideHiddenBlocksInList ? `Show Hidden (${hiddenBlockCount})` : 'Only Visible'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Blocks Stack */}
                      <div
                        className={`space-y-3 overflow-y-auto pr-1 ${
                          desktopFocus === 'editor' ? 'max-h-[760px]' : 'max-h-[560px]'
                        }`}
                      >
                        {activeBlocks
                          .map((blk, i) => ({ blk, i }))
                          .filter(({ blk }) => !hideHiddenBlocksInList || !blk.hidden)
                          .map(({ blk, i }) => {
                            const isExpanded = Boolean(expandedBlocks[blk.id]);
                            const isHidden = Boolean(blk.hidden);
                            const variants = BLOCK_VARIANT_OPTIONS[blk.type] ?? [];
                            const blockLabel = BLOCK_LABEL_MAP[blk.type] ?? blk.type;
                            return (
                              <div
                                key={blk.id}
                                className={`rounded-lg bg-slate-50 dark:bg-slate-950 border overflow-hidden transition-opacity ${
                                  isHidden
                                    ? 'border-dashed border-amber-300 dark:border-amber-800/80 opacity-75'
                                    : 'border-slate-200 dark:border-slate-800'
                                }`}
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
                                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                                        <span>
                                          {i + 1}. {blockLabel}
                                        </span>
                                        {isHidden && (
                                          <span className="text-[10px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-400">
                                            Hidden
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-500 truncate">
                                        {blk.heading || blk.eyebrow || blk.type}
                                      </div>
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => updateBlock(blk.id, { hidden: !isHidden })}
                                      title={isHidden ? 'Show block on live site' : 'Hide block from live site'}
                                      aria-label={isHidden ? 'Show block' : 'Hide block'}
                                      className={`min-w-[32px] min-h-[32px] flex items-center justify-center rounded ${
                                        isHidden
                                          ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40'
                                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                      }`}
                                    >
                                      {isHidden ? (
                                        <EyeOff className="w-3.5 h-3.5" />
                                      ) : (
                                        <Eye className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => focusOnlyBlock(blk.id)}
                                      title="Focus only this block (collapse others)"
                                      aria-label="Focus only this block"
                                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-emerald-600"
                                    >
                                      <Focus className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => moveBlock(blk.id, -1)}
                                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                      aria-label="Move block up"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => moveBlock(blk.id, 1)}
                                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                      aria-label="Move block down"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => duplicateBlock(blk.id)}
                                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-emerald-600"
                                      aria-label="Duplicate block"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => removeBlock(blk.id)}
                                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                      aria-label="Remove block"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                              {isExpanded && (
                                <div className="p-3 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                                  {/* Layout Controls Row */}
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                                    <div>
                                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                        Spacing
                                      </label>
                                      <select
                                        value={blk.padding ?? 'standard'}
                                        onChange={(e) =>
                                          updateBlock(blk.id, {
                                            padding: e.target.value as WebsiteBlockPadding,
                                          })
                                        }
                                        className="w-full min-h-[34px] px-2 py-1 text-[11px] capitalize bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                      >
                                        {WEBSITE_BLOCK_PADDINGS.map((pad) => (
                                          <option key={pad} value={pad}>
                                            {pad}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                                        Anchor ID (#)
                                      </label>
                                      <input
                                        type="text"
                                        value={blk.anchorId ?? ''}
                                        onChange={(e) =>
                                          updateBlock(blk.id, {
                                            anchorId: e.target.value
                                              .toLowerCase()
                                              .replace(/[^a-z0-9-]/g, ''),
                                          })
                                        }
                                        placeholder="pricing"
                                        className="w-full min-h-[34px] px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                      />
                                    </div>
                                    {variants.length > 0 && (
                                      <div className="col-span-2 sm:col-span-4">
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
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 max-h-[340px] overflow-y-auto">
                            <div className="flex items-center justify-between gap-2">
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
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="search"
                                value={blockSearch}
                                onChange={(e) => setBlockSearch(e.target.value)}
                                placeholder="Filter blocks (e.g. pricing, bento, video, hero)..."
                                className="w-full min-h-[34px] pl-8 pr-3 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                              />
                            </div>
                            {(
                              [
                                'Hero & Layout',
                                'Commerce & Showcase',
                                'Trust & Data',
                                'Conversion',
                              ] as const
                            ).map((category) => {
                              const q = blockSearch.trim().toLowerCase();
                              const entries = BLOCK_CATALOG.filter(
                                (b) =>
                                  b.category === category &&
                                  (!q ||
                                    b.label.toLowerCase().includes(q) ||
                                    b.summary.toLowerCase().includes(q) ||
                                    b.category.toLowerCase().includes(q)),
                              );
                              if (entries.length === 0) return null;
                              return (
                                <div key={category} className="space-y-1.5">
                                  <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                    {category}
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    {entries.map((entry) => (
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
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'globals' && (
                <div
                  className={`p-4 sm:p-5 space-y-5 overflow-y-auto ${
                    desktopFocus === 'editor' ? 'max-h-[860px]' : 'max-h-[760px]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Site-Wide Globals
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAllGlobalSections(true)}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                      >
                        Expand All
                      </button>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <button
                        type="button"
                        onClick={() => setAllGlobalSections(false)}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                      >
                        Collapse All
                      </button>
                    </div>
                  </div>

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
                      }, 'Global Header, Footer, and site-wide chrome saved and queued for Frappe sync.');
                    }}
                    className="space-y-5"
                  >
                    {/* 1. Global Announcement Bar */}
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => toggleGlobalSection('announcement')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                          Announcement Bar
                        </h4>
                        {globalSections.announcement ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {globalSections.announcement && (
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
                            Show Top Announcement Bar Site-Wide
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
                                placeholder="Now accepting Q4 enterprise onboarding..."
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
                                placeholder="Optional destination (/contact)"
                                className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 2. Global Header & Navbar */}
                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleGlobalSection('header')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                          <PanelTop className="w-3.5 h-3.5 text-slate-400" />
                          Global Header &amp; Navbar
                        </h4>
                        {globalSections.header ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {globalSections.header && (
                        <div className="space-y-3">
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={siteSettings.showHeader !== false}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({ ...s, showHeader: e.target.checked }))
                                }
                                className="rounded border-slate-300"
                              />
                              Show Global Header &amp; Navigation Site-Wide
                            </label>
                            <div className="flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={siteSettings.headerShowLogo !== false}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      headerShowLogo: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-slate-300"
                                />
                                Show Logo Mark
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={siteSettings.headerShowTitle !== false}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      headerShowTitle: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-slate-300"
                                />
                                Show Brand Title
                              </label>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Behavior
                              </label>
                              <select
                                value={siteSettings.headerStyle}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    headerStyle: e.target.value as WebsiteHeaderStyle,
                                  }))
                                }
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs capitalize bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                              >
                                {WEBSITE_HEADER_STYLES.map((hs) => (
                                  <option key={hs} value={hs}>
                                    {hs}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Layout
                              </label>
                              <select
                                value={siteSettings.headerLayout ?? 'left'}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    headerLayout: e.target.value as WebsiteHeaderLayout,
                                  }))
                                }
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs capitalize bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                              >
                                {WEBSITE_HEADER_LAYOUTS.map((hl) => (
                                  <option key={hl} value={hl}>
                                    {hl}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Nav Source
                              </label>
                              <select
                                value={siteSettings.headerNavMode ?? 'pages-and-custom'}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    headerNavMode: e.target.value as WebsiteNavMode,
                                  }))
                                }
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                              >
                                {WEBSITE_NAV_MODES.map((nm) => (
                                  <option key={nm} value={nm}>
                                    {nm === 'pages-and-custom'
                                      ? 'Pages + Custom Links'
                                      : nm === 'custom-only'
                                        ? 'Custom Links Only'
                                        : 'Site Pages Only'}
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
                                  setSiteSettings((s) => ({
                                    ...s,
                                    showHeaderCta: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300"
                              />
                              Show Primary Header Action Button
                            </label>
                            {siteSettings.showHeaderCta && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={siteSettings.headerCtaLabel}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      headerCtaLabel: e.target.value,
                                    }))
                                  }
                                  placeholder="Primary CTA (e.g. Book Demo)"
                                  className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <input
                                  type="text"
                                  value={siteSettings.headerCtaHref}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      headerCtaHref: e.target.value,
                                    }))
                                  }
                                  placeholder="/contact"
                                  className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                              </div>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                              <input
                                type="text"
                                value={siteSettings.headerSecondaryCtaLabel ?? ''}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    headerSecondaryCtaLabel: e.target.value,
                                  }))
                                }
                                placeholder="Secondary Action (e.g. ERP Login)"
                                className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                              <input
                                type="text"
                                value={siteSettings.headerSecondaryCtaHref ?? ''}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    headerSecondaryCtaHref: e.target.value,
                                  }))
                                }
                                placeholder={erpAdminHost ? `https://${erpAdminHost}/app` : '/login'}
                                className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                                Custom Header Links ({siteSettings.customNavLinks.length}/12)
                              </span>
                              <button
                                type="button"
                                onClick={() => addNavLink('customNavLinks')}
                                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[32px]"
                              >
                                + Add Nav Link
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
                      )}
                    </div>

                    {/* 3. Global Pre-Footer Conversion Band */}
                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleGlobalSection('preFooter')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Global Pre-Footer Callout
                        </h4>
                        {globalSections.preFooter ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {globalSections.preFooter && (
                        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(siteSettings.preFooterEnabled)}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  preFooterEnabled: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300"
                            />
                            Show Global Conversion Band Above Footer
                          </label>
                          {siteSettings.preFooterEnabled && (
                            <div className="space-y-2">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={siteSettings.preFooterEyebrow ?? ''}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterEyebrow: e.target.value,
                                    }))
                                  }
                                  placeholder="Eyebrow (e.g. Get Started)"
                                  className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <select
                                  value={siteSettings.preFooterSurface ?? 'contrast'}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterSurface: e.target.value as WebsiteBlockSurface,
                                    }))
                                  }
                                  className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                >
                                  {WEBSITE_BLOCK_SURFACES.map((sf) => (
                                    <option key={sf} value={sf}>
                                      {BLOCK_SURFACE_LABELS[sf]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <input
                                type="text"
                                value={siteSettings.preFooterHeading ?? ''}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    preFooterHeading: e.target.value,
                                  }))
                                }
                                placeholder="Pre-footer headline"
                                className="w-full min-h-[38px] px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                              <textarea
                                rows={2}
                                value={siteSettings.preFooterBody ?? ''}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    preFooterBody: e.target.value,
                                  }))
                                }
                                placeholder="Supporting pre-footer description"
                                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={siteSettings.preFooterCtaLabel ?? ''}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterCtaLabel: e.target.value,
                                    }))
                                  }
                                  placeholder="Primary CTA Label"
                                  className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <input
                                  type="text"
                                  value={siteSettings.preFooterCtaHref ?? ''}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterCtaHref: e.target.value,
                                    }))
                                  }
                                  placeholder="/contact"
                                  className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={siteSettings.preFooterSecondaryCtaLabel ?? ''}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterSecondaryCtaLabel: e.target.value,
                                    }))
                                  }
                                  placeholder="Secondary CTA (optional)"
                                  className="min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <input
                                  type="text"
                                  value={siteSettings.preFooterSecondaryCtaHref ?? ''}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      preFooterSecondaryCtaHref: e.target.value,
                                    }))
                                  }
                                  placeholder="/services"
                                  className="min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 4. Global Footer & Link Columns */}
                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleGlobalSection('footer')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                          <PanelBottom className="w-3.5 h-3.5 text-slate-400" />
                          Global Footer &amp; Columns
                        </h4>
                        {globalSections.footer ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {globalSections.footer && (
                        <div className="space-y-3">
                          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={siteSettings.showFooter !== false}
                                  onChange={(e) =>
                                    setSiteSettings((s) => ({
                                      ...s,
                                      showFooter: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-slate-300"
                                />
                                Show Global Footer Site-Wide
                              </label>
                              <select
                                value={siteSettings.footerLayout ?? 'simple'}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    footerLayout: e.target.value as WebsiteFooterLayout,
                                  }))
                                }
                                className="min-h-[34px] px-2.5 py-1 text-xs capitalize bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md"
                              >
                                {WEBSITE_FOOTER_LAYOUTS.map((fl) => (
                                  <option key={fl} value={fl}>
                                    {fl === 'columns'
                                      ? 'Multi-Column Enterprise'
                                      : fl === 'centered'
                                        ? 'Centered Stack'
                                        : 'Simple Bar'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(siteSettings.footerShowNewsletter)}
                                onChange={(e) =>
                                  setSiteSettings((s) => ({
                                    ...s,
                                    footerShowNewsletter: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300"
                              />
                              Include Compact Newsletter Signup (Multi-Column layout)
                            </label>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Brand Bio / Footer Description
                            </label>
                            <textarea
                              rows={2}
                              value={siteSettings.footerDescription ?? ''}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  footerDescription: e.target.value,
                                }))
                              }
                              placeholder="Unified operations, finance, and digital storefronts."
                              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          {/* Multi-column footer columns builder */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                                Footer Columns ({(siteSettings.footerColumns ?? []).length}/4)
                              </span>
                              {(siteSettings.footerColumns ?? []).length < 4 && (
                                <button
                                  type="button"
                                  onClick={addFooterColumn}
                                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[32px]"
                                >
                                  + Add Column
                                </button>
                              )}
                            </div>
                            {(siteSettings.footerColumns ?? []).map((col, colIdx) => (
                              <div
                                key={colIdx}
                                className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                              >
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={col.heading}
                                    onChange={(e) =>
                                      updateFooterColumnHeading(colIdx, e.target.value)
                                    }
                                    placeholder="Column heading (e.g. Product)"
                                    className="flex-1 min-h-[34px] px-2 py-1 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => addFooterColumnLink(colIdx)}
                                    className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline px-1.5"
                                  >
                                    + Link
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeFooterColumn(colIdx)}
                                    className="min-w-[30px] min-h-[30px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                    aria-label="Remove footer column"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {col.links.map((lnk, lIdx) => (
                                  <div key={lIdx} className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={lnk.label}
                                      onChange={(e) =>
                                        updateFooterColumnLink(colIdx, lIdx, {
                                          label: e.target.value,
                                        })
                                      }
                                      placeholder="Link label"
                                      className="w-28 min-h-[32px] px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                    />
                                    <input
                                      type="text"
                                      value={lnk.href}
                                      onChange={(e) =>
                                        updateFooterColumnLink(colIdx, lIdx, {
                                          href: e.target.value,
                                        })
                                      }
                                      placeholder="/path or https://..."
                                      className="flex-1 min-w-0 min-h-[32px] px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => removeFooterColumnLink(colIdx, lIdx)}
                                      className="min-w-[28px] min-h-[28px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                      aria-label="Remove column link"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>

                          {/* Social Profiles */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                                Social Profiles ({(siteSettings.footerSocialLinks ?? []).length}/8)
                              </span>
                              {(siteSettings.footerSocialLinks ?? []).length < 8 && (
                                <button
                                  type="button"
                                  onClick={addSocialLink}
                                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[32px]"
                                >
                                  + Add Social
                                </button>
                              )}
                            </div>
                            {(siteSettings.footerSocialLinks ?? []).map((soc, idx) => (
                              <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                <select
                                  value={soc.platform}
                                  onChange={(e) =>
                                    updateSocialLink(idx, {
                                      platform: e.target.value as WebsiteSocialPlatform,
                                    })
                                  }
                                  className="w-full sm:w-28 min-h-[38px] px-2 py-1 text-xs capitalize bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                                >
                                  {WEBSITE_SOCIAL_PLATFORMS.map((pl) => (
                                    <option key={pl} value={pl}>
                                      {pl}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="url"
                                  value={soc.url}
                                  onChange={(e) => updateSocialLink(idx, { url: e.target.value })}
                                  placeholder="https://linkedin.com/company/..."
                                  className="flex-1 min-h-[38px] px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                                />
                                <button
                                  type="button"
                                  onClick={() => removeSocialLink(idx)}
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                  aria-label="Remove social link"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Copyright / Bottom Bar Text
                            </label>
                            <input
                              type="text"
                              value={siteSettings.footerText}
                              onChange={(e) =>
                                setSiteSettings((s) => ({ ...s, footerText: e.target.value }))
                              }
                              placeholder="© 2026 Company Name. All rights reserved."
                              className="w-full min-h-[40px] px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                                Legal / Bottom Links ({siteSettings.footerLinks.length}/12)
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
                                  placeholder="Privacy Policy"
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
                        </div>
                      )}
                    </div>

                    {/* 5. Global Utilities & Schema */}
                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleGlobalSection('utilities')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Utilities &amp; Structured Data
                        </h4>
                        {globalSections.utilities ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {globalSections.utilities && (
                        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={siteSettings.showBackToTop !== false}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  showBackToTop: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300"
                            />
                            Show Floating Back-to-Top Button
                          </label>
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(siteSettings.cookieBannerEnabled)}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  cookieBannerEnabled: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300"
                            />
                            Show Dismissible Cookie Notice Banner
                          </label>
                          {siteSettings.cookieBannerEnabled && (
                            <input
                              type="text"
                              value={siteSettings.cookieBannerText ?? ''}
                              onChange={(e) =>
                                setSiteSettings((s) => ({
                                  ...s,
                                  cookieBannerText: e.target.value,
                                }))
                              }
                              placeholder="Cookie disclosure text..."
                              className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                          )}
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Organization JSON-LD schema metadata is automatically injected into every rendered page head.
                          </p>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                    >
                      Save Globals &amp; Apply Site-Wide
                    </button>
                  </form>
                </div>
              )}

              {tab === 'settings' && (
                <div
                  className={`p-4 sm:p-5 space-y-5 overflow-y-auto ${
                    desktopFocus === 'editor' ? 'max-h-[860px]' : 'max-h-[760px]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Settings Focus
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAllSettingsSections(true)}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                      >
                        Expand All
                      </button>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <button
                        type="button"
                        onClick={() => setAllSettingsSections(false)}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                      >
                        Collapse All
                      </button>
                    </div>
                  </div>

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
                      }, 'Design tokens & site settings saved and queued for Frappe Website Settings sync.');
                    }}
                    className="space-y-5"
                  >
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => toggleSettingsSection('brand')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Brand &amp; Identity
                        </h4>
                        {settingsSections.brand ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {settingsSections.brand && (
                        <div className="space-y-3">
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
                      )}
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleSettingsSection('tokens')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Design System Tokens
                        </h4>
                        {settingsSections.tokens ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {settingsSections.tokens && (
                        <div className="space-y-3">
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
                      )}
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleSettingsSection('seo')}
                        className="w-full flex items-center justify-between gap-2 text-left py-1"
                      >
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Routing, SEO &amp; Custom CSS
                        </h4>
                        {settingsSections.seo ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      {settingsSections.seo && (
                        <div className="space-y-3">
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
                            Allow search engine indexing (robots.txt &amp; sitemap.xml)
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
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                    >
                      Save Design &amp; Site Settings
                    </button>
                  </form>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleSettingsSection('templates')}
                      className="w-full flex items-center justify-between gap-2 text-left py-1"
                    >
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        Switch Flagship Template (updates pages &amp; recommended tokens)
                      </span>
                      {settingsSections.templates ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    {settingsSections.templates && (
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
                    )}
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

              {tab === 'leads' && (
                <div className="p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Captured Leads &amp; ERPNext CRM Sync
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Public contact &amp; newsletter inquiries persist here and mirror to ERPNext Lead records.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void loadInquiries(website.id)}
                        disabled={inquiriesLoading}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${inquiriesLoading ? 'animate-spin' : ''}`} />
                        Refresh
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void api.downloadFile(
                            `/api/exports/website/${encodeURIComponent(website.id)}/inquiries?format=csv`,
                            `${website.slug}-leads.csv`,
                          )
                        }
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        CSV
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void api.downloadFile(
                            `/api/exports/website/${encodeURIComponent(website.id)}/inquiries?format=json`,
                            `${website.slug}-leads.json`,
                          )
                        }
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <FileJson className="w-3 h-3" />
                        JSON
                      </button>
                    </div>
                  </div>

                  {/* Summary Strip & Status Filter */}
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span>Total: {inquiries.length}</span>
                      <span>New: {inquiries.filter((i) => i.status === 'new').length}</span>
                      <span>Synced CRM: {inquiries.filter((i) => i.frappeSynced).length}</span>
                    </div>
                    <select
                      value={leadStatusFilter}
                      onChange={(e) =>
                        setLeadStatusFilter(e.target.value as 'all' | WebsiteInquiryStatus)
                      }
                      aria-label="Filter leads by status"
                      className="min-h-[32px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                    >
                      <option value="all">All statuses</option>
                      <option value="new">New</option>
                      <option value="contacted">Contacted</option>
                      <option value="qualified">Qualified</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>

                  {(() => {
                    const filtered = inquiries.filter(
                      (item) => leadStatusFilter === 'all' || item.status === leadStatusFilter,
                    );
                    if (filtered.length === 0) {
                      return (
                        <div className="p-8 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
                          <Inbox className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                          {inquiries.length === 0
                            ? 'No public website inquiries captured yet. Visitors submitting your Contact or Newsletter form appear here.'
                            : 'No inquiries match the selected status filter.'}
                        </div>
                      );
                    }
                    return (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                        {filtered.map((lead) => (
                          <div key={lead.id} className="p-3.5 space-y-2.5 text-xs">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {lead.name}
                                  </span>
                                  {lead.company && (
                                    <span className="text-slate-500 dark:text-slate-400">
                                      · {lead.company}
                                    </span>
                                  )}
                                  {lead.frappeSynced && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded">
                                      <CheckCircle2 className="w-3 h-3" />
                                      CRM{lead.frappeLeadName ? `: ${lead.frappeLeadName}` : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-600 dark:text-slate-300 font-mono mt-0.5 break-all">
                                  {lead.email}
                                </div>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                                {new Date(lead.createdAt).toLocaleString()}
                              </span>
                            </div>

                            <p className="text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 whitespace-pre-wrap">
                              {lead.message}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <select
                                value={lead.status}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as WebsiteInquiryStatus;
                                  void run(async () => {
                                    const res = await api.updateWebsiteInquiryStatus(
                                      website.id,
                                      lead.id,
                                      nextStatus,
                                    );
                                    setInquiries((prev) =>
                                      prev.map((item) =>
                                        item.id === lead.id ? res.inquiry : item,
                                      ),
                                    );
                                  }, `Updated inquiry status to ${nextStatus}.`);
                                }}
                                aria-label={`Status for ${lead.name}`}
                                className="min-h-[34px] px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                              >
                                <option value="new">New</option>
                                <option value="contacted">Contacted</option>
                                <option value="qualified">Qualified</option>
                                <option value="archived">Archived</option>
                              </select>

                              <div className="flex items-center gap-1.5">
                                {!lead.frappeSynced && (
                                  <button
                                    type="button"
                                    disabled={syncingInquiryId === lead.id}
                                    onClick={() => {
                                      setSyncingInquiryId(lead.id);
                                      void run(async () => {
                                        try {
                                          const res = await api.syncWebsiteInquiryToFrappe(
                                            website.id,
                                            lead.id,
                                          );
                                          setInquiries((prev) =>
                                            prev.map((item) =>
                                              item.id === lead.id ? res.inquiry : item,
                                            ),
                                          );
                                        } finally {
                                          setSyncingInquiryId(null);
                                        }
                                      }, `Pushed ${lead.name} to ERPNext CRM Lead.`);
                                    }}
                                    className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
                                  >
                                    <Send className="w-3 h-3" />
                                    {syncingInquiryId === lead.id ? 'Syncing…' : 'Sync CRM'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void run(async () => {
                                      await api.deleteWebsiteInquiry(website.id, lead.id);
                                      setInquiries((prev) =>
                                        prev.filter((item) => item.id !== lead.id),
                                      );
                                    }, `Removed inquiry from ${lead.name}.`)
                                  }
                                  className="min-w-[34px] min-h-[34px] flex items-center justify-center border border-slate-200 dark:border-slate-700 rounded-md text-slate-400 hover:text-red-600"
                                  aria-label={`Delete inquiry from ${lead.name}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Right Live Multi-Page High-Fidelity Preview */}
            <div
              className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
                mobilePane === 'preview' ? 'block' : 'hidden'
              } ${
                desktopFocus === 'preview'
                  ? 'xl:block xl:col-span-12'
                  : desktopFocus === 'split'
                    ? 'xl:block xl:col-span-7'
                    : 'xl:hidden'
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

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 max-w-full">
                  <div className="flex items-center gap-1 overflow-x-auto max-w-[180px] sm:max-w-[220px]">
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

                  <button
                    type="button"
                    onClick={() => setShowHiddenBlocksInPreview((v) => !v)}
                    title="Include hidden blocks in Studio Preview"
                    className={`min-h-[32px] inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border whitespace-nowrap shrink-0 transition-colors ${
                      showHiddenBlocksInPreview
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                        : 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {showHiddenBlocksInPreview ? (
                      <Eye className="w-3 h-3" />
                    ) : (
                      <EyeOff className="w-3 h-3" />
                    )}
                    {showHiddenBlocksInPreview ? 'Showing Hidden' : 'Hidden Off'}
                  </button>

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
                    className={`w-full border-0 bg-white block ${
                      desktopFocus === 'preview' ? 'h-[820px]' : 'h-[760px]'
                    }`}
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

      {website && importModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wb-import-title"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3
                  id="wb-import-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  Import &amp; Reuse Website Bundle
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Load an exported Workspace Package or Website Bundle JSON into {website.title}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                aria-label="Close import modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                let parsed: unknown;
                try {
                  parsed = JSON.parse(importJsonText);
                } catch {
                  setError('Invalid JSON file or payload. Export a valid bundle first.');
                  return;
                }
                setImportModalOpen(false);
                void run(async () => {
                  await api.importWebsiteBundle(website.id, parsed, website.version, importMode);
                }, 'Imported website bundle successfully and queued Frappe sync.');
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Import Scope
                </label>
                <select
                  value={importMode}
                  onChange={(e) =>
                    setImportMode(e.target.value as 'replace-all' | 'pages-only' | 'design-only')
                  }
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="replace-all">Full Website (Pages, Design Tokens &amp; Redirects)</option>
                  <option value="pages-only">Pages &amp; Blocks Only (Keep current theme &amp; redirects)</option>
                  <option value="design-only">Design Tokens &amp; Settings Only (Keep current pages)</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Load Bundle JSON
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 cursor-pointer hover:underline">
                    <Upload className="w-3.5 h-3.5" />
                    Choose .json file
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((text) => setImportJsonText(text));
                      }}
                    />
                  </label>
                </div>
                <textarea
                  required
                  rows={8}
                  value={importJsonText}
                  onChange={(e) => setImportJsonText(e.target.value)}
                  placeholder='Paste exported JSON bundle (e.g. { "scope": "website", ... })'
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !importJsonText.trim()}
                  className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
                >
                  Import &amp; Apply
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
