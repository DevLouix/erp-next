import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Home,
  LayoutTemplate,
  Monitor,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Smartphone,
  Tablet,
  Trash2,
} from 'lucide-react';
import type {
  Instance,
  Website,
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
} from '../../shared/types.js';
import {
  defaultWebsiteSiteSettings,
  listWebsiteTemplates,
  newWebsiteBlock,
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import {
  WEBSITE_BLOCK_TYPES,
  WEBSITE_FONT_PAIRINGS,
  WEBSITE_HEADER_STYLES,
  WEBSITE_THEME_PRESETS,
  WEBSITE_TRAILING_SLASH_MODES,
} from '../../shared/validation.js';
import { api, ApiClientError } from '../api.js';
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

const THEME_LABELS: Record<WebsiteThemePreset, string> = {
  'editorial-light': 'Editorial Light',
  'executive-slate': 'Executive Slate (Dark)',
  'warm-stone': 'Warm Stone',
  'high-contrast': 'High Contrast',
};

const FONT_LABELS: Record<WebsiteFontPairing, string> = {
  'jakarta-dm': 'Plus Jakarta Sans + DM Sans',
  'playfair-source': 'Playfair Display + Source Sans',
  'manrope-mono': 'Manrope Geometric',
  'bricolage-public': 'Bricolage Grotesque + Public Sans',
};

const ITEM_BLOCK_TYPES = new Set<WebsiteBlockType>([
  'feature-grid',
  'stats',
  'pricing',
  'testimonials',
  'case-studies',
  'faq',
  'logo-strip',
]);

const CTA_BLOCK_TYPES = new Set<WebsiteBlockType>(['hero', 'split-content', 'cta', 'contact']);
const IMAGE_BLOCK_TYPES = new Set<WebsiteBlockType>(['hero', 'split-content']);

function previewThemeClasses(preset: WebsiteThemePreset): {
  canvas: string;
  card: string;
  mutedText: string;
  border: string;
} {
  switch (preset) {
    case 'executive-slate':
      return {
        canvas: 'bg-slate-950 text-slate-50',
        card: 'bg-slate-900 border-slate-800',
        mutedText: 'text-slate-300',
        border: 'border-slate-800',
      };
    case 'warm-stone':
      return {
        canvas: 'bg-stone-50 text-stone-900',
        card: 'bg-white border-stone-200',
        mutedText: 'text-stone-600',
        border: 'border-stone-200',
      };
    case 'high-contrast':
      return {
        canvas: 'bg-white text-zinc-950',
        card: 'bg-zinc-50 border-zinc-900',
        mutedText: 'text-zinc-700',
        border: 'border-zinc-900',
      };
    default:
      return {
        canvas: 'bg-white text-slate-900',
        card: 'bg-slate-50 border-slate-200',
        mutedText: 'text-slate-600',
        border: 'border-slate-200',
      };
  }
}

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
  const [newBlockType, setNewBlockType] = useState<WebsiteBlockType>('feature-grid');
  const [domainInput, setDomainInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');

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
      setActivePageId((prev) =>
        normalizedPages.some((p) => p.id === prev) ? prev : normalizedPages[0]?.id ?? '',
      );
    }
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
  const previewTheme = previewThemeClasses(siteSettings.themePreset);
  const redirectTestResult = useMemo(
    () => testRedirectMatch(redirects, redirectProbe),
    [redirects, redirectProbe],
  );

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

  const addPage = () => {
    const idx = pages.length + 1;
    const id = `pg_${Date.now()}`;
    const created: WebsitePage = {
      id,
      slug: `page-${idx}`,
      title: `Page ${idx}`,
      metaTitle: `Page ${idx}`,
      metaDescription: '',
      blocks: [newWebsiteBlock('hero', `blk_${Date.now()}`)],
    };
    setPages([...pages, created]);
    setActivePageId(id);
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

  const addBlock = () => {
    if (!activePage) return;
    const block = newWebsiteBlock(newBlockType, `blk_${Date.now()}`);
    if (ITEM_BLOCK_TYPES.has(newBlockType)) {
      block.items = [{ title: 'New highlight item', body: 'Describe the outcome or specification.', meta: '' }];
    }
    setPages(
      pages.map((p) => (p.id === activePage.id ? { ...p, blocks: [...(p.blocks ?? []), block] } : p)),
    );
  };

  const updateBlock = (
    blockId: string,
    patch: Partial<{
      eyebrow: string;
      heading: string;
      body: string;
      ctaLabel: string;
      ctaHref: string;
      imageUrl: string;
      imageAlt: string;
      customHtml: string;
      customCss: string;
    }>,
  ) => {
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
                  ? { ...b, items: [...(b.items ?? []), { title: 'Item title', body: 'Item description', meta: '' }] }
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
    patch: Partial<{ title: string; body: string; meta: string }>,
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
    if (!website || !activePage) return;
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const sections = (activePage.blocks ?? [])
      .map(
        (b) => `<section style="padding:48px 24px;border-bottom:1px solid #e2e8f0;">
        ${b.eyebrow ? `<p style="color:${accentColor};font-size:12px;font-weight:600;">${esc(b.eyebrow)}</p>` : ''}
        <h2 style="font-size:24px;margin:8px 0;">${esc(b.heading)}</h2>
        ${b.body ? `<p style="color:#475569;max-width:640px;line-height:1.6;">${esc(b.body)}</p>` : ''}
        ${
          (b.items ?? []).length
            ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-top:20px;">${(b.items ?? [])
                .map(
                  (it) => `<div style="padding:16px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;">
                    <strong>${esc(it.title)}</strong>
                    ${it.body ? `<p style="font-size:13px;color:#475569;">${esc(it.body)}</p>` : ''}
                    ${it.meta ? `<p style="font-size:12px;color:#64748b;">${esc(it.meta)}</p>` : ''}
                  </div>`,
                )
                .join('')}</div>`
            : ''
        }
      </section>`,
      )
      .join('\n');
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(activePage.metaTitle || activePage.title)} - ${esc(title)}</title><meta name="description" content="${esc(activePage.metaDescription)}"></head><body style="margin:0;font-family:system-ui,sans-serif;color:#0f172a;"><header style="padding:16px 24px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;"><strong>${esc(title)}</strong>${siteSettings.showHeaderCta ? `<span style="background:${accentColor};color:#fff;padding:6px 12px;border-radius:6px;font-size:12px;">${esc(siteSettings.headerCtaLabel || 'Contact us')}</span>` : ''}</header><main>${sections}</main><footer style="padding:20px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">${esc(siteSettings.footerText || title)}</footer></body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${website.slug}-${activePage.slug}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Workspace Selector Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 min-w-0 w-full lg:w-auto">
          <label
            htmlFor="wb-workspace-select"
            className="text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            Workspace
          </label>
          <select
            id="wb-workspace-select"
            value={currentInstanceId}
            onChange={(e) => onSelectInstance(e.target.value)}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] max-w-full px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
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
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <StatusText status={website.status} />
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">v{website.version}</span>
            </div>
          )}
        </div>

        {website && (
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            {currentInstance && onOpenWorkspace && (
              <button
                type="button"
                onClick={() => onOpenWorkspace(currentInstance.id)}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Workspace
              </button>
            )}
            <a
              href={publicHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
            >
              Open Public Site
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={`/api/websites/${encodeURIComponent(website.id)}/preview/${encodeURIComponent(activePage?.slug || effectiveHomeSlug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Draft Preview
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            {currentInstance && (
              <a
                href={`https://${erpAdminHost}/app/web-page`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                title="Open ERPNext Admin Desk Web Pages"
              >
                ERP Admin Desk
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.syncWebsite(website.id);
                }, 'Two-way Frappe Desk sync queued. Pages & settings mirror cleanly while ERP Admin stays isolated.')
              }
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync Frappe
            </button>
            <button
              type="button"
              onClick={exportStaticHtml}
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export HTML
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.updateWebsitePages(website.id, pages, website.version);
                }, 'Pages saved and queued for Frappe Desk sync.')
              }
              className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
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
              className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Rocket className="w-3.5 h-3.5" />
              Publish Site
            </button>
          </div>
        )}
      </div>

      {/* Explicit URL Flow Separation Strip */}
      {website && currentInstance && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-3">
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
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap shrink-0 inline-flex items-center gap-1"
            >
              Visit
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-3">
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
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 inline-flex items-center gap-1"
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

      {/* Template Picker */}
      {currentInstance && !website && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Choose a starting template for {currentInstance.companyName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Creates a public-facing website on its own dedicated host while keeping your ERPNext Admin side isolated at {erpAdminHost}/app.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 hover:border-emerald-600 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </h4>
                    <span
                      className="w-4 h-4 rounded-sm border border-black/10"
                      style={{ backgroundColor: tpl.accentColor }}
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                    {tpl.description}
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500 mt-2 font-mono">
                    {tpl.pages.length} starter pages ({tpl.pages.map((p) => `/${p.slug}`).join(', ')})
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
            ))}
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
                    ['settings', 'Site Settings'],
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

                      <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                        {(activePage.blocks ?? []).map((blk, i) => (
                          <div
                            key={blk.id}
                            className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                                {i + 1}. {blk.type}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => moveBlock(blk.id, -1)}
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                  aria-label="Move block up"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveBlock(blk.id, 1)}
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                                  aria-label="Move block down"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeBlock(blk.id)}
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-red-600"
                                  aria-label="Remove block"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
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
                                  placeholder="CTA Button Label"
                                  className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <input
                                  type="text"
                                  value={blk.ctaHref}
                                  onChange={(e) => updateBlock(blk.id, { ctaHref: e.target.value })}
                                  placeholder="CTA Link (/contact or https://...)"
                                  className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                              </div>
                            )}

                            {IMAGE_BLOCK_TYPES.has(blk.type) && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="url"
                                  value={blk.imageUrl}
                                  onChange={(e) => updateBlock(blk.id, { imageUrl: e.target.value })}
                                  placeholder="Image URL (https://...)"
                                  className="w-full min-h-[38px] px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
                                <input
                                  type="text"
                                  value={blk.imageAlt}
                                  onChange={(e) => updateBlock(blk.id, { imageAlt: e.target.value })}
                                  placeholder="Image Alt Description"
                                  className="w-full min-h-[38px] px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                                />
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

                            {/* Structured Items Editor (always shows + Add Item for item-bearing block types) */}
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
                                        placeholder="Item title"
                                        className="flex-1 min-h-[36px] px-2 py-1 text-xs font-medium bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => removeBlockItem(blk.id, itemIdx)}
                                        className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-600"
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
                                      placeholder="Item description"
                                      className="w-full min-h-[36px] px-2 py-1 text-xs bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                    />
                                    <input
                                      type="text"
                                      value={item.meta}
                                      onChange={(e) =>
                                        updateBlockItem(blk.id, itemIdx, { meta: e.target.value })
                                      }
                                      placeholder="Meta label / price / badge (optional)"
                                      className="w-full min-h-[36px] px-2 py-1 text-xs font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                                    />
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
                        ))}
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <select
                          value={newBlockType}
                          onChange={(e) => setNewBlockType(e.target.value as WebsiteBlockType)}
                          className="flex-1 min-h-[44px] sm:min-h-[40px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                        >
                          {WEBSITE_BLOCK_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={addBlock}
                          className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Block
                        </button>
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
                            HTTPS Logo URL
                          </label>
                          <input
                            type="url"
                            value={logoUrl}
                            onChange={(e) => setLogoUrl(e.target.value)}
                            placeholder="https://..."
                            className="w-full min-h-[42px] px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Favicon URL
                          </label>
                          <input
                            type="url"
                            value={siteSettings.faviconUrl}
                            onChange={(e) =>
                              setSiteSettings((s) => ({ ...s, faviconUrl: e.target.value }))
                            }
                            placeholder="https://.../favicon.ico"
                            className="w-full min-h-[42px] px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Social Share OG Image
                          </label>
                          <input
                            type="url"
                            value={siteSettings.ogImageUrl}
                            onChange={(e) =>
                              setSiteSettings((s) => ({ ...s, ogImageUrl: e.target.value }))
                            }
                            placeholder="https://.../og-cover.png"
                            className="w-full min-h-[42px] px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Theme & Typography
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Theme Preset
                          </label>
                          <select
                            value={siteSettings.themePreset}
                            onChange={(e) =>
                              setSiteSettings((s) => ({
                                ...s,
                                themePreset: e.target.value as WebsiteThemePreset,
                              }))
                            }
                            className="w-full min-h-[42px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                          >
                            {WEBSITE_THEME_PRESETS.map((preset) => (
                              <option key={preset} value={preset}>
                                {THEME_LABELS[preset]}
                              </option>
                            ))}
                          </select>
                        </div>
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
                      Save Site Settings
                    </button>
                  </form>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Switch Starter Template (replaces draft pages)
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
                          className="min-h-[40px] px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
                        >
                          <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {t.name}
                          </div>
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

            {/* Right Live Multi-Page Preview */}
            <div
              className={`xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden ${
                mobilePane === 'preview' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 gap-2">
                <a
                  href={publicHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-xs text-slate-600 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-400 font-mono truncate min-w-0"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{activeWebsiteDomain ?? sitePublicPath}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>

                <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md shrink-0">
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

              <div className="bg-slate-100 dark:bg-slate-950 overflow-x-auto">
                <div
                  className={`min-h-[540px] transition-all duration-200 ${previewTheme.canvas} ${
                    previewViewport === 'mobile'
                      ? 'max-w-[390px] mx-auto border-x border-slate-300 dark:border-slate-700'
                      : previewViewport === 'tablet'
                        ? 'max-w-[768px] mx-auto border-x border-slate-300 dark:border-slate-700'
                        : 'w-full'
                  }`}
                >
                  {siteSettings.announcementEnabled && siteSettings.announcementText && (
                    <div
                      className="px-4 py-2 text-xs font-semibold text-white text-center"
                      style={{ backgroundColor: accentColor }}
                    >
                      {siteSettings.announcementText}
                    </div>
                  )}

                  <div
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-7 py-4 ${
                      siteSettings.headerStyle === 'minimal' ? '' : `border-b ${previewTheme.border}`
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {logoUrl && (
                        <img
                          src={logoUrl}
                          alt=""
                          className="w-6 h-6 rounded object-contain shrink-0"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                      <span className="font-display font-bold text-base tracking-tight truncate">
                        {title || website.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 sm:gap-4 overflow-x-auto max-w-full">
                      {pages.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setActivePageId(p.id)}
                          className={`text-xs font-medium whitespace-nowrap min-h-[32px] ${
                            p.id === activePage?.id
                              ? 'underline underline-offset-4 font-semibold'
                              : `${previewTheme.mutedText} hover:opacity-80`
                          }`}
                        >
                          {p.title}
                        </button>
                      ))}
                      {siteSettings.customNavLinks.map((lnk, idx) => (
                        <span
                          key={idx}
                          className={`text-xs font-medium whitespace-nowrap ${previewTheme.mutedText}`}
                        >
                          {lnk.label}
                        </span>
                      ))}
                    </div>

                    {siteSettings.showHeaderCta && siteSettings.headerCtaLabel && (
                      <span
                        className="px-3 py-1.5 text-xs font-medium text-white rounded-full whitespace-nowrap shrink-0"
                        style={{ backgroundColor: accentColor }}
                      >
                        {siteSettings.headerCtaLabel}
                      </span>
                    )}
                  </div>

                  <div className={`divide-y ${previewTheme.border}`}>
                    {(activePage?.blocks ?? []).map((blk) => (
                      <section key={blk.id} className="px-5 sm:px-8 py-8 sm:py-10">
                        {blk.eyebrow && (
                          <p
                            className="text-xs font-semibold uppercase tracking-wider mb-2"
                            style={{ color: accentColor }}
                          >
                            {blk.eyebrow}
                          </p>
                        )}
                        <h3
                          className={`font-display font-semibold text-balance ${
                            blk.type === 'hero' ? 'text-xl sm:text-2xl max-w-xl' : 'text-lg'
                          }`}
                        >
                          {blk.heading}
                        </h3>
                        {blk.body && (
                          <p className={`mt-2.5 text-sm max-w-2xl leading-relaxed ${previewTheme.mutedText}`}>
                            {blk.body}
                          </p>
                        )}
                        {blk.imageUrl && (
                          <div className="mt-4">
                            <img
                              src={blk.imageUrl}
                              alt={blk.imageAlt || blk.heading}
                              className="w-full max-h-56 object-cover rounded-xl border border-slate-200 dark:border-slate-700"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </div>
                        )}
                        {blk.customHtml && (
                          <div className={`mt-3 p-3 rounded-lg border text-xs ${previewTheme.card}`}>
                            <div className="font-medium mb-1">Custom / Frappe Synced HTML</div>
                            <div className="font-mono text-[11px] opacity-75 break-all line-clamp-4">
                              {blk.customHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || blk.customHtml}
                            </div>
                          </div>
                        )}
                        {blk.type === 'contact' && (
                          <div className={`mt-5 p-4 rounded-xl border space-y-2.5 max-w-md ${previewTheme.card}`}>
                            <div className="text-xs font-semibold">Live Inquiry Form</div>
                            <div className="grid grid-cols-2 gap-2">
                              <div className={`px-2.5 py-2 rounded border text-[11px] ${previewTheme.mutedText} ${previewTheme.border}`}>
                                Name
                              </div>
                              <div className={`px-2.5 py-2 rounded border text-[11px] ${previewTheme.mutedText} ${previewTheme.border}`}>
                                Email
                              </div>
                            </div>
                            <div className={`px-2.5 py-4 rounded border text-[11px] ${previewTheme.mutedText} ${previewTheme.border}`}>
                              Message...
                            </div>
                          </div>
                        )}
                        {(blk.items ?? []).length > 0 && (
                          <div
                            className={`mt-6 grid gap-4 ${
                              previewViewport === 'mobile' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'
                            }`}
                          >
                            {(blk.items ?? []).map((item, idx) => (
                              <div key={idx} className={`p-4 rounded-lg border ${previewTheme.card}`}>
                                <div className="text-sm font-semibold">{item.title}</div>
                                {item.body && (
                                  <p className={`text-xs mt-1 ${previewTheme.mutedText}`}>{item.body}</p>
                                )}
                                {item.meta && (
                                  <p className="text-xs mt-2 font-mono opacity-75">{item.meta}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {blk.ctaLabel && (
                          <div className="mt-5">
                            <span
                              className="inline-block px-4 py-2 text-xs font-medium text-white rounded-full"
                              style={{ backgroundColor: accentColor }}
                            >
                              {blk.ctaLabel}
                            </span>
                          </div>
                        )}
                      </section>
                    ))}
                  </div>

                  <footer
                    className={`border-t ${previewTheme.border} px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-3 text-xs ${previewTheme.mutedText}`}
                  >
                    <span>
                      {siteSettings.footerText || `${title || website.title}${tagline ? ` · ${tagline}` : ''}`}
                    </span>
                    {siteSettings.footerLinks.length > 0 && (
                      <div className="flex flex-wrap gap-3">
                        {siteSettings.footerLinks.map((lnk, idx) => (
                          <span key={idx}>{lnk.label}</span>
                        ))}
                      </div>
                    )}
                  </footer>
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
    </div>
  );
}
