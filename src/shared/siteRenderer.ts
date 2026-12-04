import type {
  Website,
  WebsiteBlock,
  WebsiteButtonStyle,
  WebsiteCornerRadius,
  WebsiteFontPairing,
  WebsitePage,
  WebsiteSiteSettings,
  WebsiteThemePreset,
} from './types.js';
import {
  normalizeWebsitePages,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from './templates.js';
import { isSafeCustomCss, isSafeMediaUrlOrEmpty } from './validation.js';

export interface RenderWebsiteOptions {
  preview?: boolean;
  basePath?: string;
  bannerText?: string;
  sanitizeCustomHtml?: (rawHtml: string) => string;
  previewPageSwitchLinks?: boolean;
  includeHiddenBlocks?: boolean;
}

interface ThemeToken {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  line: string;
  soft: string;
  headerBg: string;
  ctaBg: string;
  ctaInk: string;
  ctaMuted: string;
  ctaLine: string;
  ctaSurface: string;
}

const THEME_TOKENS: Record<WebsiteThemePreset, ThemeToken> = {
  'editorial-light': {
    bg: '#ffffff',
    surface: '#ffffff',
    ink: '#17231f',
    muted: '#51615c',
    line: '#dce4e1',
    soft: '#f5f7f6',
    headerBg: 'rgba(255,255,255,.94)',
    ctaBg: '#17231f',
    ctaInk: '#ffffff',
    ctaMuted: '#c4cfca',
    ctaLine: 'rgba(255,255,255,.16)',
    ctaSurface: 'rgba(255,255,255,.06)',
  },
  'executive-slate': {
    bg: '#0f172a',
    surface: '#1e293b',
    ink: '#f8fafc',
    muted: '#cbd5e1',
    line: '#334155',
    soft: '#172033',
    headerBg: 'rgba(15,23,42,.94)',
    ctaBg: '#090d16',
    ctaInk: '#f8fafc',
    ctaMuted: '#cbd5e1',
    ctaLine: 'rgba(248,250,252,.16)',
    ctaSurface: 'rgba(248,250,252,.05)',
  },
  'warm-stone': {
    bg: '#faf8f5',
    surface: '#ffffff',
    ink: '#1c1917',
    muted: '#57534e',
    line: '#e7e5e4',
    soft: '#f2efe9',
    headerBg: 'rgba(250,248,245,.94)',
    ctaBg: '#1c1917',
    ctaInk: '#faf8f5',
    ctaMuted: '#d6d3d1',
    ctaLine: 'rgba(250,248,245,.16)',
    ctaSurface: 'rgba(250,248,245,.06)',
  },
  'high-contrast': {
    bg: '#ffffff',
    surface: '#ffffff',
    ink: '#09090b',
    muted: '#3f3f46',
    line: '#18181b',
    soft: '#f4f4f5',
    headerBg: 'rgba(255,255,255,.98)',
    ctaBg: '#09090b',
    ctaInk: '#ffffff',
    ctaMuted: '#d4d4d8',
    ctaLine: 'rgba(255,255,255,.22)',
    ctaSurface: 'rgba(255,255,255,.08)',
  },
  'obsidian-noir': {
    bg: '#09090b',
    surface: '#121216',
    ink: '#fafafa',
    muted: '#a1a1aa',
    line: '#27272a',
    soft: '#141418',
    headerBg: 'rgba(9,9,11,.94)',
    ctaBg: '#18181b',
    ctaInk: '#fafafa',
    ctaMuted: '#a1a1aa',
    ctaLine: 'rgba(250,250,250,.16)',
    ctaSurface: 'rgba(250,250,250,.05)',
  },
  'midnight-emerald': {
    bg: '#061a15',
    surface: '#0b261f',
    ink: '#f3f7f5',
    muted: '#a8bfb7',
    line: '#193d33',
    soft: '#09201a',
    headerBg: 'rgba(6,26,21,.94)',
    ctaBg: '#04110e',
    ctaInk: '#f3f7f5',
    ctaMuted: '#b7ccc4',
    ctaLine: 'rgba(243,247,245,.16)',
    ctaSurface: 'rgba(243,247,245,.05)',
  },
  'nordic-frost': {
    bg: '#f5f8fc',
    surface: '#ffffff',
    ink: '#0f1c2e',
    muted: '#4e6078',
    line: '#d5e0ec',
    soft: '#eaf0f7',
    headerBg: 'rgba(245,248,252,.94)',
    ctaBg: '#0f1c2e',
    ctaInk: '#ffffff',
    ctaMuted: '#cbd5e1',
    ctaLine: 'rgba(255,255,255,.18)',
    ctaSurface: 'rgba(255,255,255,.07)',
  },
  'cobalt-studio': {
    bg: '#fcfdff',
    surface: '#ffffff',
    ink: '#0b1220',
    muted: '#475569',
    line: '#dbe4f3',
    soft: '#eff4ff',
    headerBg: 'rgba(252,253,255,.94)',
    ctaBg: '#0b1220',
    ctaInk: '#ffffff',
    ctaMuted: '#cbd5e1',
    ctaLine: 'rgba(255,255,255,.18)',
    ctaSurface: 'rgba(255,255,255,.07)',
  },
};

const FONT_CONFIG: Record<
  WebsiteFontPairing,
  { googleQuery: string; display: string; body: string }
> = {
  'jakarta-dm': {
    googleQuery: 'Plus+Jakarta+Sans:wght@600;700&family=DM+Sans:wght@400;500;600',
    display: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    body: "'DM Sans', system-ui, -apple-system, sans-serif",
  },
  'playfair-source': {
    googleQuery: 'Playfair+Display:wght@600;700&family=Source+Sans+3:wght@400;500;600',
    display: "'Playfair Display', Georgia, serif",
    body: "'Source Sans 3', system-ui, -apple-system, sans-serif",
  },
  'manrope-mono': {
    googleQuery: 'Manrope:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600',
    display: "'Manrope', system-ui, -apple-system, sans-serif",
    body: "'Manrope', system-ui, -apple-system, sans-serif",
  },
  'bricolage-public': {
    googleQuery: 'Bricolage+Grotesque:wght@600;700&family=Public+Sans:wght@400;500;600',
    display: "'Bricolage Grotesque', system-ui, -apple-system, sans-serif",
    body: "'Public Sans', system-ui, -apple-system, sans-serif",
  },
  'outfit-jakarta': {
    googleQuery: 'Outfit:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600',
    display: "'Outfit', system-ui, -apple-system, sans-serif",
    body: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
  },
  'cormorant-dm': {
    googleQuery: 'Cormorant+Garamond:wght@600;700&family=DM+Sans:wght@400;500;600',
    display: "'Cormorant Garamond', Georgia, serif",
    body: "'DM Sans', system-ui, -apple-system, sans-serif",
  },
};

const RADIUS_TOKENS: Record<
  WebsiteCornerRadius,
  { card: string; media: string; input: string }
> = {
  sharp: { card: '4px', media: '4px', input: '3px' },
  balanced: { card: '14px', media: '16px', input: '8px' },
  soft: { card: '24px', media: '24px', input: '12px' },
};

const BUTTON_RADIUS_TOKENS: Record<WebsiteButtonStyle, string> = {
  pill: '999px',
  rounded: '10px',
  square: '3px',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fallbackSanitizeMarkup(rawHtml: string): string {
  return rawHtml
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '#');
}

function relativeLuminance(color: string): number {
  const hex = /^#[0-9a-f]{6}$/i.test(color) ? color : '#0D9488';
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastingTextColor(color: string): string {
  const luminance = relativeLuminance(color);
  const darkLuminance = relativeLuminance('#17231f');
  const whiteContrast = 1.05 / (luminance + 0.05);
  const darkContrast =
    (Math.max(luminance, darkLuminance) + 0.05) / (Math.min(luminance, darkLuminance) + 0.05);
  return whiteContrast >= darkContrast ? '#ffffff' : '#17231f';
}

function resolveSiteHref(rawHref: string, basePath: string, homeSlug = 'home'): string {
  const href = rawHref.trim();
  if (!href) return '';
  if (href.startsWith('//')) return '#';
  const isSafe =
    href.startsWith('/') ||
    href.startsWith('#') ||
    /^(https?:|mailto:|tel:)/i.test(href);
  if (!isSafe) return '#';
  if (!basePath) return href;
  if (href === '/' || href === '/home' || href === `/${homeSlug}`) return basePath;
  if (href.startsWith('/') && !href.startsWith(`${basePath}/`) && href !== basePath) {
    return `${basePath}${href}`;
  }
  return href;
}

function isSafeHttpsUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return isSafeMediaUrlOrEmpty(trimmed) ? trimmed : '';
}

function renderLink(
  label: string,
  href: string,
  className = 'button',
  basePath = '',
  homeSlug = 'home',
  external = false,
): string {
  if (!label || !href) return '';
  const resolved = resolveSiteHref(href, basePath, homeSlug);
  const relAttr = external ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `<a class="${className}" href="${escapeHtml(resolved)}"${relAttr}>${escapeHtml(label)}</a>`;
}

function renderActionPair(
  block: WebsiteBlock,
  basePath: string,
  homeSlug: string,
  extraClass = '',
): string {
  const primary = renderLink(block.ctaLabel, block.ctaHref, 'button', basePath, homeSlug);
  const secondary = renderLink(
    block.secondaryCtaLabel ?? '',
    block.secondaryCtaHref ?? '',
    'button button-secondary',
    basePath,
    homeSlug,
  );
  if (!primary && !secondary) return '';
  return `<div class="action-row ${extraClass}">${primary}${secondary}</div>`;
}

function renderEditorialFrame(label: string, mode: 'hero' | 'split' | 'gallery' | 'product' = 'hero', index = 0): string {
  const clean = escapeHtml(label || 'Architecture');
  const variantNum = index % 3;
  if (mode === 'gallery' || mode === 'product') {
    const motif =
      variantNum === 0
        ? `<circle cx="190" cy="110" r="68" fill="none" stroke="var(--brand)" stroke-opacity=".35" stroke-width="1.5"/>
           <rect x="64" y="64" width="132" height="92" rx="6" fill="var(--brand)" fill-opacity=".09" stroke="var(--line)"/>
           <line x1="64" y1="110" x2="258" y2="110" stroke="var(--line)" stroke-dasharray="3 3"/>`
        : variantNum === 1
          ? `<rect x="52" y="46" width="96" height="128" rx="6" fill="var(--brand)" fill-opacity=".1" stroke="var(--line)"/>
             <rect x="164" y="46" width="104" height="58" rx="6" fill="var(--surface)" stroke="var(--line)"/>
             <rect x="164" y="116" width="104" height="58" rx="6" fill="var(--brand)" fill-opacity=".22" stroke="var(--line)"/>`
          : `<path d="M40 165 L120 82 L182 132 L245 58 L280 165 Z" fill="var(--brand)" fill-opacity=".11" stroke="var(--brand)" stroke-opacity=".35" stroke-width="1.5"/>
             <circle cx="245" cy="58" r="5" fill="var(--brand)"/>`;
    return `<div class="visual-frame visual-frame-compact" aria-hidden="true">
      <svg viewBox="0 0 320 210" fill="none" xmlns="http://www.w3.org/2000/svg" class="visual-svg">${motif}</svg>
      <span class="visual-caption">${clean}</span>
    </div>`;
  }

  return `<div class="visual-frame" aria-hidden="true">
    <div class="visual-grid-lines"></div>
    <div class="visual-panel">
      <div class="visual-panel-bar"><span></span><span></span><span></span></div>
      <div class="visual-panel-grid">
        <div class="vp-card vp-card-accent"><strong>99.98%</strong><span>Live parity</span></div>
        <div class="vp-card"><strong>42 ms</strong><span>Edge route</span></div>
        <div class="vp-card vp-card-wide">
          <div class="vp-row"><span>Custom Domain Routing</span><span class="vp-val">Active</span></div>
          <div class="vp-row"><span>ERP Ledger Isolation</span><span class="vp-val">Verified</span></div>
          <div class="vp-row"><span>Schema Sync</span><span class="vp-val">Real-time</span></div>
        </div>
      </div>
    </div>
    <span class="visual-caption">${clean}</span>
  </div>`;
}

function renderItemMedia(imageUrl: string | undefined, alt: string, mode: 'gallery' | 'product', idx: number): string {
  const safe = isSafeHttpsUrl(imageUrl);
  if (safe) {
    return `<div class="item-media-wrap"><img class="item-media" src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" loading="lazy" onerror="this.parentElement.style.display='none'"></div>`;
  }
  return renderEditorialFrame(alt, mode, idx);
}

function parseVideoEmbedUrl(rawUrl: string | undefined): { kind: 'iframe' | 'video'; src: string } | null {
  const raw = (rawUrl ?? '').trim();
  if (!raw) return null;
  if (
    (raw.startsWith('/media/') || raw.startsWith('/files/')) &&
    isSafeMediaUrlOrEmpty(raw) &&
    /\.(mp4|webm)$/i.test(raw)
  ) {
    return { kind: 'video', src: raw };
  }
  if (!/^https:\/\//i.test(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
      return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
    }
  }
  if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'www.youtube-nocookie.com') {
    if (parsed.pathname.startsWith('/embed/')) {
      const id = parsed.pathname.split('/')[2];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
      }
    }
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
      return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${v}?rel=0` };
    }
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = parsed.pathname.replace(/^\/+(video\/)?/, '').split('/')[0];
    if (id && /^\d{4,15}$/.test(id)) {
      return { kind: 'iframe', src: `https://player.vimeo.com/video/${id}` };
    }
  }
  if (/\.(mp4|webm)(\?.*)?$/i.test(parsed.pathname)) {
    return { kind: 'video', src: parsed.toString() };
  }
  return null;
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function renderMetaLine(badge?: string, meta?: string): string {
  const parts = [badge?.trim(), meta?.trim()].filter((v): v is string => Boolean(v));
  if (parts.length === 0) return '';
  return `<p class="item-meta">${parts.map((p) => escapeHtml(p)).join(' · ')}</p>`;
}

function renderInquiryForm(actionUrl: string, buttonLabel: string): string {
  return `<form class="inquiry-form" method="post" action="${escapeHtml(actionUrl)}" data-inquiry-form="true">
    <div class="inquiry-grid">
      <label class="field">
        <span>Your name</span>
        <input type="text" name="name" required minlength="2" maxlength="100" placeholder="Jane Doe">
      </label>
      <label class="field">
        <span>Work email</span>
        <input type="email" name="email" required maxlength="180" placeholder="jane@company.com">
      </label>
    </div>
    <label class="field">
      <span>Company (optional)</span>
      <input type="text" name="company" maxlength="120" placeholder="Acme Corp">
    </label>
    <label class="field">
      <span>How can we help?</span>
      <textarea name="message" rows="3" required minlength="5" maxlength="2000" placeholder="Tell us about your timeline or requirements..."></textarea>
    </label>
    <button class="button" type="submit">${escapeHtml(buttonLabel || 'Send Inquiry')}</button>
    <p class="inquiry-feedback" aria-live="polite"></p>
  </form>`;
}

function renderNewsletterForm(actionUrl: string, buttonLabel: string, heading: string): string {
  return `<form class="newsletter-form" method="post" action="${escapeHtml(actionUrl)}" data-inquiry-form="true" data-inquiry-kind="newsletter">
    <input type="hidden" name="name" value="Newsletter Subscriber">
    <input type="hidden" name="message" value="${escapeHtml(`Subscribed via newsletter block: ${heading || 'Dispatches'}`)}">
    <div class="newsletter-row">
      <label class="sr-only" for="nl-email">Email address</label>
      <input id="nl-email" type="email" name="email" required maxlength="180" placeholder="you@company.com">
      <button class="button" type="submit">${escapeHtml(buttonLabel || 'Subscribe')}</button>
    </div>
    <p class="inquiry-feedback" aria-live="polite"></p>
  </form>`;
}

function resolveSurfaceClass(block: Pick<WebsiteBlock, 'surface'>, defaultMuted = false): string {
  const s = block.surface ?? 'default';
  if (s === 'contrast') return 'section-contrast';
  if (s === 'accent') return 'section-accent';
  if (s === 'muted') return 'section-muted';
  return defaultMuted ? 'section-muted' : '';
}

function sanitizeAnchorId(raw?: string): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) return '';
  return /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]?$/.test(cleaned) ? cleaned : '';
}

function resolvePaddingClass(block: WebsiteBlock): string {
  if (block.padding === 'compact') return 'section-compact';
  if (block.padding === 'spacious') return 'section-spacious';
  return '';
}

function renderBlock(
  block: WebsiteBlock,
  index: number,
  basePath: string,
  homeSlug: string,
  inquiryAction: string,
  sanitizeCustomHtml: (raw: string) => string,
): string {
  const body = block.body ? `<p class="section-copy">${escapeHtml(block.body)}</p>` : '';
  const eyebrow = block.eyebrow ? `<p class="eyebrow">${escapeHtml(block.eyebrow)}</p>` : '';
  const actions = renderActionPair(block, basePath, homeSlug);
  const safeItems = Array.isArray(block.items) ? block.items : [];
  const sectionTitleId = `section-title-${index}`;
  const labelledBy = block.heading ? `aria-labelledby="${sectionTitleId}"` : '';
  const sectionHeading = block.heading
    ? `<h2 id="${sectionTitleId}">${escapeHtml(block.heading)}</h2>`
    : '';
  const safeHeroImage = isSafeHttpsUrl(block.imageUrl);
  const alignClass = block.align === 'center' ? 'is-centered' : '';
  const padClass = resolvePaddingClass(block);
  const customAnchor = sanitizeAnchorId(block.anchorId);
  const anchorAttr = customAnchor ? `id="${escapeHtml(customAnchor)}"` : '';
  const variant = (block.variant || '').trim();

  switch (block.type) {
    case 'hero': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const isCentered = variant === 'centered' || block.align === 'center';
      const isSplit = variant === 'split-right' && !isCentered;
      const heroMedia = safeHeroImage
        ? `<div class="hero-media"><img class="hero-image" src="${escapeHtml(safeHeroImage)}" alt="${escapeHtml(block.imageAlt || block.heading)}" loading="lazy" onerror="this.style.display='none'"></div>`
        : isSplit || variant === 'editorial-full'
          ? `<div class="hero-media">${renderEditorialFrame(block.eyebrow || block.heading, 'hero', index)}</div>`
          : '';

      if (isSplit) {
        return `<section class="section hero ${surfaceCls} ${padClass}" ${anchorAttr} ${labelledBy}>
          <div class="section-inner hero-split">
            <div class="hero-copy-col">
              ${eyebrow}
              <h1 id="${sectionTitleId}">${escapeHtml(block.heading)}</h1>
              ${body}
              ${actions ? `<div class="hero-actions">${actions}</div>` : ''}
            </div>
            <div class="hero-media-col">${heroMedia}</div>
          </div>
        </section>`;
      }

      return `<section class="section hero ${surfaceCls} ${padClass} ${isCentered ? 'is-centered' : ''}" ${anchorAttr} ${labelledBy}>
        <div class="section-inner hero-inner">
          ${eyebrow}
          <h1 id="${sectionTitleId}">${escapeHtml(block.heading)}</h1>
          ${body}
          ${actions ? `<div class="hero-actions">${actions}</div>` : ''}
          ${heroMedia}
        </div>
      </section>`;
    }

    case 'bento-grid': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const gridClass = variant === 'three-up' ? 'content-grid' : 'bento-grid';
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="${gridClass}">${safeItems
          .map(
            (item, idx) => `<article class="bento-card ${item.highlighted ? 'is-highlighted' : ''} ${idx === 0 && variant !== 'three-up' ? 'bento-span-2' : ''}">
          ${renderMetaLine(item.badge, item.meta)}
          <h3>${escapeHtml(item.title ?? '')}</h3>
          ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
          ${item.ctaLabel && item.href ? `<div class="card-cta">${renderLink(item.ctaLabel, item.href, 'text-link', basePath, homeSlug)}</div>` : ''}
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'product-showcase': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const featuredFirst = variant === 'featured' && safeItems.length > 0;
      const lead = featuredFirst ? safeItems[0] : null;
      const rest = featuredFirst ? safeItems.slice(1) : safeItems;
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        ${
          lead
            ? `<article class="product-featured ${lead.highlighted ? 'is-highlighted' : ''}">
                <div class="product-featured-media">${renderItemMedia(lead.imageUrl, lead.title, 'product', 0)}</div>
                <div class="product-featured-body">
                  ${renderMetaLine(lead.badge, lead.meta)}
                  <h3>${escapeHtml(lead.title ?? '')}</h3>
                  ${lead.body ? `<p>${escapeHtml(lead.body)}</p>` : ''}
                  ${lead.ctaLabel ? `<div class="card-cta">${renderLink(lead.ctaLabel, lead.href || '/contact', 'button', basePath, homeSlug)}</div>` : ''}
                </div>
              </article>`
            : ''
        }
        ${
          rest.length > 0
            ? `<div class="content-grid product-grid">${rest
                .map(
                  (item, idx) => `<article class="product-card ${item.highlighted ? 'is-highlighted' : ''}">
                ${renderItemMedia(item.imageUrl, item.title, 'product', idx + 1)}
                <div class="product-card-body">
                  ${renderMetaLine(item.badge, item.meta)}
                  <h3>${escapeHtml(item.title ?? '')}</h3>
                  ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
                  ${item.ctaLabel ? `<div class="card-cta">${renderLink(item.ctaLabel, item.href || '/contact', 'text-link', basePath, homeSlug)}</div>` : ''}
                </div>
              </article>`,
                )
                .join('')}</div>`
            : ''
        }
      </div></section>`;
    }

    case 'gallery': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const gridClass = variant === 'wide' ? 'gallery-wide-grid' : 'gallery-grid';
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="${gridClass}">${safeItems
          .map(
            (item, idx) => `<figure class="gallery-card ${idx === 0 && variant !== 'wide' ? 'gallery-lead' : ''}">
          ${renderItemMedia(item.imageUrl, item.title, 'gallery', idx)}
          <figcaption class="gallery-caption">
            ${renderMetaLine(item.badge, item.meta)}
            <h3>${escapeHtml(item.title ?? '')}</h3>
            ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
          </figcaption>
        </figure>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'logo-strip': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${padClass || 'section-compact'} logo-section ${surfaceCls}" ${anchorAttr} ${labelledBy}>
        <div class="section-inner">${eyebrow}${sectionHeading}
          <ul class="logo-list">${safeItems.map((item) => `<li>${escapeHtml(item.title ?? '')}</li>`).join('')}</ul>
        </div>
      </section>`;
    }

    case 'feature-grid': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="content-grid">${safeItems
          .map(
            (item) => `<article class="content-item ${item.highlighted ? 'is-highlighted' : ''}">
          ${renderMetaLine(item.badge, item.meta)}
          <h3>${escapeHtml(item.title ?? '')}</h3>
          ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
          ${item.ctaLabel && item.href ? `<div class="card-cta">${renderLink(item.ctaLabel, item.href, 'text-link', basePath, homeSlug)}</div>` : ''}
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'stats': {
      const surfaceCls = resolveSurfaceClass(block, true);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="stats-grid">${safeItems
          .map(
            (item) => `<div class="stat">
          <strong>${escapeHtml(item.title ?? '')}</strong>
          <span>${escapeHtml(item.body ?? '')}</span>
          ${renderMetaLine(item.badge, item.meta)}
        </div>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'split-content': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const mediaEl = safeHeroImage
        ? `<img class="split-image" src="${escapeHtml(safeHeroImage)}" alt="${escapeHtml(block.imageAlt || block.heading)}" loading="lazy" onerror="this.style.display='none'">`
        : renderEditorialFrame(block.imageAlt || block.eyebrow || block.heading, 'hero', index);
      const copyEl = `<div>${eyebrow}${sectionHeading}${body}${actions ? `<div class="hero-actions">${actions}</div>` : ''}</div>`;
      const mediaRight = variant === 'media-right';
      return `<section class="section ${surfaceCls} ${padClass}" ${anchorAttr} ${labelledBy}><div class="section-inner split-layout">
        ${mediaRight ? `${copyEl}${mediaEl}` : `${mediaEl}${copyEl}`}
      </div></section>`;
    }

    case 'comparison-table': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th>Capability</th>
                <th class="compare-ours">Standard / Platform</th>
                <th>Conventional Stack</th>
              </tr>
            </thead>
            <tbody>
              ${safeItems
                .map((item) => {
                  const parts = (item.title ?? '').split('|').map((s) => s.trim());
                  const feature = parts[0] || item.title || '';
                  const ours = parts[1] || item.meta || 'Included';
                  const legacy = parts[2] || item.body || 'Manual setup';
                  return `<tr class="${item.highlighted ? 'is-highlighted' : ''}">
                    <td><strong>${escapeHtml(feature)}</strong>${item.body && parts.length >= 2 ? `<span class="table-note">${escapeHtml(item.body)}</span>` : ''}</td>
                    <td class="compare-ours">${escapeHtml(ours)}</td>
                    <td class="compare-legacy">${escapeHtml(legacy)}</td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div></section>`;
    }

    case 'timeline': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <ol class="timeline-list">${safeItems
          .map((item, idx) => {
            const num = item.badge?.trim() || String(idx + 1).padStart(2, '0');
            return `<li class="timeline-item ${item.highlighted ? 'is-highlighted' : ''}">
              <div class="timeline-index">${escapeHtml(num)}</div>
              <div class="timeline-content">
                ${item.meta ? `<p class="item-meta">${escapeHtml(item.meta)}</p>` : ''}
                <h3>${escapeHtml(item.title ?? '')}</h3>
                ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
              </div>
            </li>`;
          })
          .join('')}</ol>
      </div></section>`;
    }

    case 'testimonials': {
      const surfaceCls = resolveSurfaceClass(block, true);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="content-grid">${safeItems
          .map(
            (item) => `<figure class="quote-card content-item">
          <blockquote>${escapeHtml(item.title ?? '')}</blockquote>
          <figcaption>${escapeHtml(item.body ?? '')}${item.meta ? ` · ${escapeHtml(item.meta)}` : ''}</figcaption>
        </figure>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'case-studies': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="content-grid case-grid">${safeItems
          .map(
            (item) => `<article class="case-card ${item.highlighted ? 'is-highlighted' : ''}">
          ${renderMetaLine(item.badge, item.meta)}
          <h3>${escapeHtml(item.title ?? '')}</h3>
          <p>${escapeHtml(item.body ?? '')}</p>
          ${item.ctaLabel && item.href ? `<div class="card-cta">${renderLink(item.ctaLabel, item.href, 'text-link', basePath, homeSlug)}</div>` : ''}
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'team': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="content-grid team-grid">${safeItems
          .map((item) => {
            const portrait = isSafeHttpsUrl(item.imageUrl);
            const avatar = portrait
              ? `<img class="team-avatar-img" src="${escapeHtml(portrait)}" alt="${escapeHtml(item.title)}" loading="lazy">`
              : `<div class="team-avatar" aria-hidden="true">${escapeHtml(initialsFromName(item.title ?? ''))}</div>`;
            return `<article class="team-card">
              <div class="team-head">
                ${avatar}
                <div>
                  <h3>${escapeHtml(item.title ?? '')}</h3>
                  ${renderMetaLine(item.badge, item.meta)}
                </div>
              </div>
              ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
            </article>`;
          })
          .join('')}</div>
      </div></section>`;
    }

    case 'pricing': {
      const surfaceCls = resolveSurfaceClass(block, true);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="content-grid pricing-grid">${safeItems
          .map(
            (item) => `<article class="price-card ${item.highlighted ? 'is-highlighted' : ''}">
          ${item.badge ? `<p class="item-meta">${escapeHtml(item.badge)}</p>` : ''}
          <h3>${escapeHtml(item.title ?? '')}</h3>
          <p class="price">${escapeHtml(item.meta ?? '')}</p>
          <p>${escapeHtml(item.body ?? '')}</p>
          ${item.ctaLabel ? `<div class="card-cta">${renderLink(item.ctaLabel, item.href || '/contact', item.highlighted ? 'button' : 'button button-secondary', basePath, homeSlug)}</div>` : ''}
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'video-embed': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const parsedVideo = parseVideoEmbedUrl(block.embedUrl);
      const mediaSlot = parsedVideo
        ? parsedVideo.kind === 'video'
          ? `<video class="video-player" controls preload="metadata" src="${escapeHtml(parsedVideo.src)}"></video>`
          : `<iframe class="video-iframe" src="${escapeHtml(parsedVideo.src)}" title="${escapeHtml(block.heading || 'Embedded video')}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe>`
        : `<div class="video-placeholder">
            <div class="video-play-mark" aria-hidden="true">▶</div>
            <div>
              <strong>${escapeHtml(block.heading || 'Video Walkthrough')}</strong>
              <p>Paste a YouTube, Vimeo, or HTTPS MP4 URL in Studio to stream directly here.</p>
            </div>
          </div>`;
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner">
        <div class="section-head">${eyebrow}${sectionHeading}${body}</div>
        <div class="video-frame">${mediaSlot}</div>
        ${actions ? `<div class="hero-actions">${actions}</div>` : ''}
      </div></section>`;
    }

    case 'faq': {
      const surfaceCls = resolveSurfaceClass(block, false);
      const faqId = customAnchor || 'faq';
      return `<section class="section ${surfaceCls} ${padClass}" id="${escapeHtml(faqId)}" ${labelledBy}><div class="section-inner faq-layout">
        <div>${eyebrow}${sectionHeading}${body}</div>
        <div class="faq-list">${safeItems
          .map(
            (item) => `<details class="faq-item">
          <summary>${escapeHtml(item.title ?? '')}</summary>
          <p>${escapeHtml(item.body ?? '')}</p>
        </details>`,
          )
          .join('')}</div>
      </div></section>`;
    }

    case 'newsletter': {
      const surfaceCls = resolveSurfaceClass(block, true);
      return `<section class="section ${surfaceCls} ${padClass} ${alignClass}" ${anchorAttr} ${labelledBy}><div class="section-inner newsletter-inner">
        ${eyebrow}${sectionHeading}${body}
        ${renderNewsletterForm(inquiryAction, block.ctaLabel || 'Subscribe', block.heading)}
      </div></section>`;
    }

    case 'cta': {
      const surfaceCls = resolveSurfaceClass(block, false) || 'section-contrast';
      return `<section class="section cta-section ${surfaceCls} ${padClass}" ${anchorAttr} ${labelledBy}><div class="section-inner cta-inner">
        ${eyebrow}${sectionHeading}${body}${actions ? `<div class="hero-actions hero-actions-centered">${actions}</div>` : ''}
      </div></section>`;
    }

    case 'contact': {
      const surfaceCls = resolveSurfaceClass(block, true);
      const inquiryId = customAnchor || 'inquiry';
      return `<section class="section ${surfaceCls} ${padClass}" id="${escapeHtml(inquiryId)}" ${labelledBy}><div class="section-inner contact-layout">
        <div>${eyebrow}${sectionHeading}${body}${block.ctaHref && block.ctaHref !== '#inquiry' && actions ? `<div class="hero-actions">${actions}</div>` : ''}</div>
        <div class="contact-card">${renderInquiryForm(inquiryAction, block.ctaLabel || 'Submit inquiry')}</div>
      </div></section>`;
    }

    case 'custom-content': {
      const surfaceCls = resolveSurfaceClass(block, false);
      return `<section class="section ${surfaceCls} ${padClass}" ${anchorAttr}>${sanitizeCustomHtml(block.customHtml || block.body || '')}</section>`;
    }

    default:
      return '';
  }
}

function renderAnalyticsHead(settings: WebsiteSiteSettings): string {
  const raw = settings.analyticsId.trim();
  if (!raw) return '';
  if (/^G-[A-Z0-9]{4,16}$/i.test(raw)) {
    const cleanId = raw.toUpperCase();
    return `<script async src="https://www.googletagmanager.com/gtag/js?id=${escapeHtml(cleanId)}"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(cleanId)});</script>`;
  }
  if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(raw)) {
    return `<script defer data-domain="${escapeHtml(raw)}" src="https://plausible.io/js/script.js"></script>`;
  }
  return '';
}

const SOCIAL_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  x: 'X',
  github: 'GitHub',
  youtube: 'YouTube',
  instagram: 'Instagram',
  website: 'Website',
};

function renderJsonLdHead(website: Website, hostname: string): string {
  const safeLogo = isSafeHttpsUrl(website.logoUrl);
  const resolvedLogo = safeLogo
    ? safeLogo.startsWith('/')
      ? `https://${hostname}${safeLogo}`
      : safeLogo
    : undefined;
  const payload = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: website.title,
    url: `https://${hostname}`,
    ...(website.tagline ? { description: website.tagline } : {}),
    ...(resolvedLogo ? { logo: resolvedLogo } : {}),
  };
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

export function renderSharedWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
  options: RenderWebsiteOptions = {},
): string {
  const basePath = options.basePath ? options.basePath.replace(/\/+$/, '') : '';
  const sanitizeCustomHtml = options.sanitizeCustomHtml ?? fallbackSanitizeMarkup;
  const pages = normalizeWebsitePages(website.pages);
  const settings = normalizeWebsiteSiteSettings(
    website.siteSettings,
    website.title,
    website.tagline,
  );
  const homeSlug = resolveHomePageSlug(pages, settings.homePageSlug);
  const safePage =
    pages.find((p) => p.id === page.id || p.slug === page.slug) ??
    normalizeWebsitePages([page])[0] ??
    page;

  const brand = /^#[0-9a-f]{6}$/i.test(website.accentColor) ? website.accentColor : '#0D9488';
  const brandInk = contrastingTextColor(brand);
  const theme = THEME_TOKENS[settings.themePreset] ?? THEME_TOKENS['editorial-light'];
  const font = FONT_CONFIG[settings.fontPairing] ?? FONT_CONFIG['jakarta-dm'];
  const radii = RADIUS_TOKENS[settings.cornerRadius ?? 'balanced'] ?? RADIUS_TOKENS.balanced;
  const btnRadius = BUTTON_RADIUS_TOKENS[settings.buttonStyle ?? 'pill'] ?? BUTTON_RADIUS_TOKENS.pill;

  const title = escapeHtml(safePage.metaTitle || safePage.title || website.title);
  const description = escapeHtml(safePage.metaDescription || website.tagline || website.title);
  const canonicalPath = safePage.slug === homeSlug ? '/' : `/${encodeURIComponent(safePage.slug)}`;
  const homeHref = options.previewPageSwitchLinks ? '#preview-home' : basePath || '/';

  const showAnnouncement = Boolean(
    settings.announcementEnabled && settings.announcementText && !safePage.hideAnnouncement,
  );
  const showHeader = settings.showHeader !== false && !safePage.hideHeader;
  const showFooter = settings.showFooter !== false && !safePage.hideFooter;
  const showPreFooter = Boolean(
    settings.preFooterEnabled && settings.preFooterHeading && !safePage.hidePreFooter,
  );

  const navMode = settings.headerNavMode ?? 'pages-and-custom';
  const pageNavLinks =
    navMode === 'custom-only'
      ? ''
      : pages
          .filter((entry) => !entry.hideInNav)
          .map((entry) => {
            const href = options.previewPageSwitchLinks
              ? `#page-${encodeURIComponent(entry.slug)}`
              : entry.slug === homeSlug
                ? homeHref
                : `${basePath}/${encodeURIComponent(entry.slug)}`;
            const current = entry.slug === safePage.slug ? 'aria-current="page"' : '';
            return `<a href="${href}" ${current}>${escapeHtml(entry.title)}</a>`;
          })
          .join('');

  const customNavLinks =
    navMode === 'pages-only'
      ? ''
      : settings.customNavLinks
          .map((link) => {
            const href = resolveSiteHref(link.href, basePath, homeSlug);
            const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return `<a href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a>`;
          })
          .join('');

  const hasNavLinks = Boolean(pageNavLinks || customNavLinks);

  const primaryHeaderCta =
    settings.showHeaderCta && settings.headerCtaLabel && settings.headerCtaHref
      ? renderLink(settings.headerCtaLabel, settings.headerCtaHref, 'button button-sm header-cta', basePath, homeSlug)
      : '';
  const secondaryHeaderCta =
    settings.headerSecondaryCtaLabel && settings.headerSecondaryCtaHref
      ? renderLink(
          settings.headerSecondaryCtaLabel,
          settings.headerSecondaryCtaHref,
          'button button-secondary button-sm header-cta',
          basePath,
          homeSlug,
        )
      : '';
  const headerActionsHtml =
    primaryHeaderCta || secondaryHeaderCta
      ? `<div class="header-actions">${secondaryHeaderCta}${primaryHeaderCta}</div>`
      : '';

  const rawLogoUrl = isSafeHttpsUrl(website.logoUrl);
  const logoImg =
    settings.headerShowLogo !== false && rawLogoUrl
      ? `<img class="brand-logo" src="${escapeHtml(rawLogoUrl)}" alt="${escapeHtml(website.title)} logo" onerror="this.style.display='none'">`
      : '';
  const showBrandText = settings.headerShowTitle !== false || !logoImg;
  const brandLabelHtml = showBrandText ? `<span>${escapeHtml(website.title)}</span>` : '';

  const announcementHtml = showAnnouncement
    ? settings.announcementHref
      ? `<div class="announcement-bar"><a href="${escapeHtml(resolveSiteHref(settings.announcementHref, basePath, homeSlug))}">${escapeHtml(settings.announcementText)}</a></div>`
      : `<div class="announcement-bar">${escapeHtml(settings.announcementText)}</div>`
    : '';

  const bannerMsg =
    options.bannerText ??
    (options.preview
      ? 'Draft preview · Publish changes in your workspace studio to deploy live.'
      : '');
  const previewBanner = bannerMsg
    ? `<div class="preview-banner">${escapeHtml(bannerMsg)}</div>`
    : '';

  const headerStyleCss =
    settings.headerStyle === 'sticky'
      ? 'position: sticky; top: 0; border-bottom: 1px solid var(--line);'
      : settings.headerStyle === 'minimal'
        ? 'position: static; border-bottom: none;'
        : 'position: static; border-bottom: 1px solid var(--line);';

  const headerLayoutCls =
    settings.headerLayout === 'centered'
      ? 'site-header-centered'
      : settings.headerLayout === 'split'
        ? 'site-header-split'
        : 'site-header-left';

  const headerHtml = showHeader
    ? `<header class="site-header ${headerLayoutCls}">
    <div class="header-left">
      <a class="brand" href="${homeHref}" aria-label="${escapeHtml(website.title)}">${logoImg}${brandLabelHtml}</a>
      ${hasNavLinks ? `<button class="nav-toggle" type="button" data-mobile-nav-toggle="true" aria-expanded="false" aria-controls="site-nav-menu" aria-label="Toggle navigation menu"><span></span><span></span><span></span></button>` : ''}
    </div>
    ${hasNavLinks ? `<nav id="site-nav-menu" class="site-nav" aria-label="Main navigation">${pageNavLinks}${customNavLinks}</nav>` : ''}
    ${headerActionsHtml}
  </header>`
    : '';

  const visibleBlocks = (safePage.blocks ?? []).filter(
    (blk) => options.includeHiddenBlocks || !blk.hidden,
  );

  const blockCustomCss = visibleBlocks
    .map((b) => (b.customCss && isSafeCustomCss(b.customCss) ? b.customCss : ''))
    .filter(Boolean)
    .join('\n');
  const globalCustomCss =
    settings.customCss && isSafeCustomCss(settings.customCss) ? settings.customCss : '';
  const extraCss = `${globalCustomCss}\n${blockCustomCss}`.replace(/<\/style/gi, '');

  const inquiryAction = basePath
    ? `${basePath}/inquiry`
    : `/api/public/websites/${encodeURIComponent(website.id)}/inquiries`;

  const preFooterSurfaceCls =
    resolveSurfaceClass({ surface: settings.preFooterSurface ?? 'contrast' }, false) ||
    'section-contrast';
  const preFooterPrimary =
    settings.preFooterCtaLabel && settings.preFooterCtaHref
      ? renderLink(settings.preFooterCtaLabel, settings.preFooterCtaHref, 'button', basePath, homeSlug)
      : '';
  const preFooterSecondary =
    settings.preFooterSecondaryCtaLabel && settings.preFooterSecondaryCtaHref
      ? renderLink(
          settings.preFooterSecondaryCtaLabel,
          settings.preFooterSecondaryCtaHref,
          'button button-secondary',
          basePath,
          homeSlug,
        )
      : '';
  const preFooterHtml = showPreFooter
    ? `<section class="section pre-footer ${preFooterSurfaceCls}" aria-labelledby="prefooter-heading">
    <div class="section-inner cta-inner">
      ${settings.preFooterEyebrow ? `<p class="eyebrow">${escapeHtml(settings.preFooterEyebrow)}</p>` : ''}
      <h2 id="prefooter-heading">${escapeHtml(settings.preFooterHeading ?? '')}</h2>
      ${settings.preFooterBody ? `<p class="section-copy">${escapeHtml(settings.preFooterBody)}</p>` : ''}
      ${
        preFooterPrimary || preFooterSecondary
          ? `<div class="hero-actions hero-actions-centered"><div class="action-row">${preFooterPrimary}${preFooterSecondary}</div></div>`
          : ''
      }
    </div>
  </section>`
    : '';

  const footerText =
    settings.footerText.trim() ||
    `${website.title}${website.tagline ? ` · ${website.tagline}` : ''}`;
  const footerLinksHtml = settings.footerLinks
    .map((link) => {
      const href = resolveSiteHref(link.href, basePath, homeSlug);
      const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a>`;
    })
    .join('');

  const socialLinksHtml = (settings.footerSocialLinks ?? [])
    .map((soc) => {
      const label = soc.label?.trim() || SOCIAL_LABELS[soc.platform] || soc.platform;
      return `<a href="${escapeHtml(soc.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
    })
    .join('');

  const footerCols = settings.footerColumns ?? [];
  const footerLayout = settings.footerLayout ?? 'simple';
  let footerHtml = '';
  if (showFooter) {
    if (footerLayout === 'columns') {
      const colsHtml = footerCols
        .map(
          (col) => `<div class="footer-col">
        <h3>${escapeHtml(col.heading)}</h3>
        <ul>${col.links
          .map((link) => {
            const href = resolveSiteHref(link.href, basePath, homeSlug);
            const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return `<li><a href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a></li>`;
          })
          .join('')}</ul>
      </div>`,
        )
        .join('');
      const brandDesc = settings.footerDescription?.trim()
        ? `<p class="footer-brand-desc">${escapeHtml(settings.footerDescription.trim())}</p>`
        : '';
      const miniNewsletter = settings.footerShowNewsletter
        ? `<div class="footer-newsletter">
            <p class="footer-newsletter-label">Stay updated</p>
            ${renderNewsletterForm(inquiryAction, 'Subscribe', `${website.title} Footer`)}
          </div>`
        : '';
      footerHtml = `<footer class="site-footer site-footer-columns">
    <div class="footer-columns-shell">
      <div class="footer-brand-col">
        <a class="brand" href="${homeHref}">${logoImg}<span>${escapeHtml(website.title)}</span></a>
        ${brandDesc}
        ${socialLinksHtml ? `<div class="footer-social">${socialLinksHtml}</div>` : ''}
        ${miniNewsletter}
      </div>
      ${colsHtml ? `<div class="footer-cols-grid">${colsHtml}</div>` : ''}
    </div>
    <div class="footer-bottom-bar">
      <p style="margin:0">${escapeHtml(footerText)}</p>
      ${footerLinksHtml ? `<nav class="footer-links" aria-label="Footer links">${footerLinksHtml}</nav>` : ''}
    </div>
  </footer>`;
    } else if (footerLayout === 'centered') {
      footerHtml = `<footer class="site-footer site-footer-centered">
    <div class="footer-centered-inner">
      <a class="brand" href="${homeHref}">${logoImg}<span>${escapeHtml(website.title)}</span></a>
      ${settings.footerDescription?.trim() ? `<p class="footer-brand-desc">${escapeHtml(settings.footerDescription.trim())}</p>` : ''}
      ${footerLinksHtml ? `<nav class="footer-links" aria-label="Footer links">${footerLinksHtml}</nav>` : ''}
      ${socialLinksHtml ? `<div class="footer-social">${socialLinksHtml}</div>` : ''}
      <p style="margin:0">${escapeHtml(footerText)}</p>
    </div>
  </footer>`;
    } else {
      footerHtml = `<footer class="site-footer">
    <div class="footer-inner">
      <p style="margin:0">${escapeHtml(footerText)}</p>
      ${footerLinksHtml || socialLinksHtml ? `<div class="footer-links">${footerLinksHtml}${socialLinksHtml}</div>` : ''}
    </div>
  </footer>`;
    }
  }

  const backToTopHtml = settings.showBackToTop
    ? `<a class="back-to-top" href="#top" aria-label="Back to top">↑</a>`
    : '';
  const cookieBannerHtml =
    settings.cookieBannerEnabled && settings.cookieBannerText
      ? `<div class="cookie-banner" role="region" aria-label="Cookie notice" data-cookie-banner="true">
    <p>${escapeHtml(settings.cookieBannerText)}</p>
    <button type="button" class="button button-sm" data-cookie-accept="true">Got it</button>
  </div>`
      : '';

  const safeFavicon = isSafeHttpsUrl(settings.faviconUrl);
  const faviconTag = safeFavicon
    ? `\n  <link rel="icon" href="${escapeHtml(safeFavicon)}">`
    : '';
  const safeOgImage = isSafeHttpsUrl(settings.ogImageUrl);
  const resolvedOgImage = safeOgImage
    ? safeOgImage.startsWith('/')
      ? `https://${hostname}${safeOgImage}`
      : safeOgImage
    : '';
  const ogImageTag = resolvedOgImage
    ? `\n  <meta property="og:image" content="${escapeHtml(resolvedOgImage)}">`
    : '';
  const analyticsTags = renderAnalyticsHead(settings);
  const jsonLdTag = renderJsonLdHead(website, hostname);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="robots" content="${settings.searchEngineIndexing ? 'index,follow' : 'noindex,nofollow'}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">${ogImageTag}
  <link rel="canonical" href="https://${escapeHtml(hostname)}${canonicalPath}">${faviconTag}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${font.googleQuery}&display=swap">
  ${jsonLdTag}
  ${analyticsTags}
  <style>
    :root {
      --brand: ${brand};
      --brand-ink: ${brandInk};
      --bg: ${theme.bg};
      --surface: ${theme.surface};
      --ink: ${theme.ink};
      --muted: ${theme.muted};
      --line: ${theme.line};
      --soft: ${theme.soft};
      --header-bg: ${theme.headerBg};
      --cta-bg: ${theme.ctaBg};
      --cta-ink: ${theme.ctaInk};
      --cta-muted: ${theme.ctaMuted};
      --cta-line: ${theme.ctaLine};
      --cta-surface: ${theme.ctaSurface};
      --font-display: ${font.display};
      --font-body: ${font.body};
      --radius-card: ${radii.card};
      --radius-media: ${radii.media};
      --radius-input: ${radii.input};
      --radius-btn: ${btnRadius};
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    html, body { overflow-x: hidden; }
    body { margin: 0; color: var(--ink); background: var(--bg); font: 16px/1.65 var(--font-body); -webkit-font-smoothing: antialiased; }
    a { color: inherit; }
    img, svg, video, table { max-width: 100%; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }
    .announcement-bar { padding: .5rem 1rem; background: var(--brand); color: var(--brand-ink); font-size: .82rem; font-weight: 600; text-align: center; }
    .announcement-bar a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
    .site-header { ${headerStyleCss} z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 1rem 1.75rem; padding: .9rem clamp(1rem, 4vw, 2.25rem); background: var(--header-bg); backdrop-filter: blur(10px); }
    .header-left { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-width: 0; }
    .brand { display: inline-flex; align-items: center; gap: .65rem; font-family: var(--font-display); font-weight: 700; font-size: 1.04rem; letter-spacing: -.01em; text-decoration: none; min-width: 0; white-space: nowrap; }
    .brand-logo { width: 28px; height: 28px; object-fit: contain; border-radius: 6px; flex-shrink: 0; }
    .site-nav { display: flex; align-items: center; gap: .4rem 1.35rem; flex-wrap: wrap; }
    .site-header-left .site-nav { margin-right: auto; }
    .site-header-centered .site-nav { margin-left: auto; margin-right: auto; }
    .site-header-split .site-nav { margin-left: auto; }
    .header-actions { display: flex; align-items: center; gap: .6rem; flex-shrink: 0; }
    .nav-toggle { display: none; width: 38px; height: 38px; border: 1px solid var(--line); border-radius: var(--radius-input); background: transparent; cursor: pointer; padding: 0; align-items: center; justify-content: center; flex-direction: column; gap: 4px; }
    .nav-toggle span { display: block; width: 16px; height: 1.5px; background: var(--ink); }
    .site-nav a { color: var(--muted); font-size: .9rem; font-weight: 500; text-decoration: none; padding: .35rem .15rem; min-height: 36px; display: inline-flex; align-items: center; white-space: nowrap; transition: color .15s ease; }
    .site-nav a:hover, .site-nav a[aria-current="page"] { color: var(--ink); }
    .site-nav a[aria-current="page"] { font-weight: 650; }
    .section { padding: clamp(3rem, 6.5vw, 5.75rem) clamp(1rem, 4vw, 2rem); scroll-margin-top: 72px; }
    .section-compact { padding-top: 2.25rem; padding-bottom: 2.25rem; }
    .section-spacious { padding-top: clamp(4.5rem, 9vw, 8rem); padding-bottom: clamp(4.5rem, 9vw, 8rem); }
    .section-muted { background: var(--soft); }
    .section-contrast { background: var(--cta-bg); color: var(--cta-ink); --surface: var(--cta-surface); --line: var(--cta-line); --muted: var(--cta-muted); --ink: var(--cta-ink); }
    .section-accent { background: var(--brand); color: var(--brand-ink); --muted: var(--brand-ink); --ink: var(--brand-ink); --line: rgba(255,255,255,.22); --surface: rgba(255,255,255,.08); }
    .section-inner { width: min(100%, 1120px); margin: 0 auto; }
    .section-head { max-width: 68ch; }
    .is-centered .section-head, .is-centered .hero-inner, .is-centered .newsletter-inner { margin-left: auto; margin-right: auto; text-align: center; }
    .is-centered .section-copy { margin-left: auto; margin-right: auto; }
    .is-centered .action-row { justify-content: center; }
    .eyebrow { margin: 0 0 .85rem; color: var(--brand); font-size: .76rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    .section-contrast .eyebrow, .section-accent .eyebrow { color: inherit; opacity: .88; }
    h1, h2, h3 { font-family: var(--font-display); text-wrap: balance; color: inherit; }
    h1 { margin: 0; font-size: clamp(2.1rem, 5.2vw, 3.95rem); line-height: 1.07; letter-spacing: -.03em; overflow-wrap: anywhere; }
    h2 { margin: 0; font-size: clamp(1.55rem, 3.5vw, 2.5rem); line-height: 1.14; letter-spacing: -.025em; overflow-wrap: anywhere; }
    h3 { margin: 0 0 .45rem; font-size: 1.08rem; line-height: 1.3; letter-spacing: -.01em; }
    .section-copy { max-width: 62ch; color: var(--muted); margin: 1rem 0 0; }
    .action-row { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; }
    .hero-actions { margin-top: 2rem; }
    .hero-actions-centered .action-row { justify-content: center; }
    .hero-split { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr); gap: clamp(2rem, 5vw, 4rem); align-items: center; }
    .hero-media { margin-top: 2.5rem; }
    .hero-split .hero-media { margin-top: 0; }
    .hero-image, .split-image { width: 100%; max-height: 460px; border-radius: var(--radius-media); object-fit: cover; border: 1px solid var(--line); display: block; }
    .button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; border-radius: var(--radius-btn); border: 1px solid var(--brand); padding: .72rem 1.4rem; background: var(--brand); color: var(--brand-ink); font-weight: 600; font-size: .92rem; text-decoration: none; cursor: pointer; transition: opacity .15s ease, transform .15s ease; }
    .button:hover { opacity: .92; }
    .button-secondary { background: transparent; color: var(--ink); border-color: var(--line); }
    .button-secondary:hover { background: var(--soft); }
    .section-contrast .button { border-color: var(--cta-ink); background: var(--cta-ink); color: var(--cta-bg); }
    .section-contrast .button-secondary { background: transparent; color: var(--cta-ink); border-color: var(--cta-line); }
    .section-accent .button { border-color: var(--brand-ink); background: var(--brand-ink); color: var(--brand); }
    .section-accent .button-secondary { background: transparent; color: var(--brand-ink); border-color: rgba(255,255,255,.35); }
    .button-sm { min-height: 38px; padding: .45rem 1.05rem; font-size: .84rem; white-space: nowrap; }
    .text-link { display: inline-flex; align-items: center; font-size: .88rem; font-weight: 650; color: var(--brand); text-decoration: none; border-bottom: 1px solid currentColor; padding-bottom: 1px; }
    .section-contrast .text-link, .section-accent .text-link { color: inherit; }
    .content-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 1.25rem; margin-top: 2.25rem; }
    .bento-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1.25rem; margin-top: 2.25rem; }
    .bento-span-2 { grid-column: span 2; }
    .content-item, .bento-card, .case-card, .price-card, .contact-card, .product-card, .product-featured, .team-card, .gallery-card { border: 1px solid var(--line); border-radius: var(--radius-card); padding: 1.45rem; background: var(--surface); min-width: 0; }
    .bento-card.is-highlighted, .price-card.is-highlighted, .product-featured.is-highlighted, .product-card.is-highlighted, .content-item.is-highlighted { border-color: var(--brand); box-shadow: 0 0 0 1px var(--brand); }
    .content-item p, .bento-card p, .case-card p, .price-card p, .faq-item p, .product-card p, .product-featured p, .team-card p, .gallery-caption p { color: var(--muted); white-space: pre-line; margin: .5rem 0 0; font-size: .94rem; }
    .item-meta { margin: 0 0 .55rem !important; font-size: .76rem !important; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted) !important; font-variant-numeric: tabular-nums; }
    .card-cta { margin-top: 1.2rem; }
    .product-card, .gallery-card { padding: 0; overflow: hidden; display: flex; flex-direction: column; margin: 0; }
    .product-card-body, .gallery-caption { padding: 1.35rem; flex: 1; display: flex; flex-direction: column; }
    .product-featured { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 1.75rem; align-items: center; margin-top: 2.25rem; padding: 1.25rem; }
    .product-featured-body { padding: .5rem .75rem; }
    .gallery-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; margin-top: 2.25rem; }
    .gallery-lead { grid-column: span 2; }
    .gallery-wide-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 1.25rem; margin-top: 2.25rem; }
    .item-media-wrap { aspect-ratio: 16 / 10; overflow: hidden; border-bottom: 1px solid var(--line); background: var(--soft); }
    .product-featured-media .item-media-wrap { border-bottom: 0; border-radius: var(--radius-card); }
    .item-media { width: 100%; height: 100%; object-fit: cover; display: block; }
    .visual-frame { position: relative; border: 1px solid var(--line); border-radius: var(--radius-media); background: var(--soft); padding: 1.35rem; overflow: hidden; }
    .visual-frame-compact { border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 1.25rem; display: flex; flex-direction: column; justify-content: space-between; min-height: 200px; }
    .visual-svg { width: 100%; height: auto; display: block; }
    .visual-grid-lines { position: absolute; inset: 0; background-image: linear-gradient(to right, var(--line) 1px, transparent 1px), linear-gradient(to bottom, var(--line) 1px, transparent 1px); background-size: 32px 32px; opacity: .38; pointer-events: none; }
    .visual-panel { position: relative; z-index: 1; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--surface); overflow: hidden; box-shadow: 0 12px 30px rgba(0,0,0,.06); }
    .visual-panel-bar { display: flex; gap: 6px; padding: .65rem .9rem; border-bottom: 1px solid var(--line); background: var(--soft); }
    .visual-panel-bar span { width: 8px; height: 8px; border-radius: 99px; background: var(--line); }
    .visual-panel-grid { padding: 1rem; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .75rem; }
    .vp-card { border: 1px solid var(--line); border-radius: var(--radius-input); padding: .85rem; background: var(--bg); }
    .vp-card-accent { border-color: var(--brand); }
    .vp-card strong { display: block; font-size: 1.25rem; font-family: var(--font-display); font-variant-numeric: tabular-nums; }
    .vp-card span { font-size: .78rem; color: var(--muted); }
    .vp-card-wide { grid-column: span 2; display: flex; flex-direction: column; gap: .45rem; }
    .vp-row { display: flex; justify-content: space-between; font-size: .78rem; color: var(--muted); }
    .vp-val { font-weight: 650; color: var(--brand); }
    .visual-caption { display: block; position: relative; z-index: 1; margin-top: .7rem; font-size: .74rem; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .logo-section h2 { color: var(--muted); font-size: .92rem; text-align: center; }
    .logo-section .eyebrow { text-align: center; }
    .logo-list { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 1rem 2.75rem; margin: 1.5rem 0 0; padding: 0; color: var(--muted); font-size: 1.05rem; font-weight: 700; letter-spacing: -.01em; list-style: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 1.25rem; margin-top: 2.25rem; }
    .stat { display: flex; flex-direction: column; padding: 1.25rem; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--surface); min-width: 0; }
    .stat strong { font-size: clamp(1.85rem, 4vw, 2.75rem); line-height: 1.08; font-family: var(--font-display); font-variant-numeric: tabular-nums; letter-spacing: -.03em; }
    .stat span { margin-top: .45rem; color: var(--muted); font-size: .92rem; }
    .stat .item-meta { margin-top: .75rem !important; margin-bottom: 0 !important; }
    .split-layout, .contact-layout, .faq-layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(1.75rem, 5vw, 4rem); }
    .table-wrap { margin-top: 2.25rem; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--surface); }
    .compare-table { width: 100%; border-collapse: collapse; min-width: 560px; font-size: .92rem; text-align: left; }
    .compare-table th, .compare-table td { padding: 1rem 1.25rem; border-bottom: 1px solid var(--line); vertical-align: top; }
    .compare-table thead th { font-size: .78rem; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); background: var(--soft); }
    .compare-table tbody tr:last-child td { border-bottom: 0; }
    .compare-table .compare-ours { font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }
    .compare-table .compare-legacy { color: var(--muted); }
    .table-note { display: block; margin-top: .25rem; font-size: .82rem; font-weight: 400; color: var(--muted); }
    .timeline-list { list-style: none; margin: 2.25rem 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 1.25rem; }
    .timeline-item { border: 1px solid var(--line); border-radius: var(--radius-card); padding: 1.35rem; background: var(--surface); display: flex; flex-direction: column; gap: .75rem; }
    .timeline-index { font-family: var(--font-display); font-size: 1.5rem; font-weight: 700; color: var(--brand); font-variant-numeric: tabular-nums; line-height: 1; }
    .timeline-content p { color: var(--muted); margin: .4rem 0 0; font-size: .92rem; }
    .quote-card { margin: 0; display: flex; flex-direction: column; justify-content: space-between; }
    blockquote { margin: 0; font-size: 1.08rem; font-weight: 550; line-height: 1.55; }
    .quote-card figcaption { margin-top: 1.1rem; color: var(--muted); font-size: .86rem; }
    .team-head { display: flex; align-items: center; gap: .95rem; margin-bottom: .75rem; }
    .team-avatar, .team-avatar-img { width: 48px; height: 48px; border-radius: var(--radius-input); flex-shrink: 0; }
    .team-avatar { background: var(--soft); border: 1px solid var(--line); color: var(--brand); font-family: var(--font-display); font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: .95rem; }
    .team-avatar-img { object-fit: cover; border: 1px solid var(--line); }
    .price { color: var(--brand) !important; font-size: 1.55rem !important; font-weight: 700; font-family: var(--font-display); font-variant-numeric: tabular-nums; margin: .45rem 0 !important; }
    .video-frame { margin-top: 2rem; border: 1px solid var(--line); border-radius: var(--radius-media); overflow: hidden; background: var(--surface); aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; }
    .video-iframe, .video-player { width: 100%; height: 100%; border: 0; display: block; }
    .video-placeholder { padding: 2rem; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 1rem; color: var(--muted); }
    .video-play-mark { width: 56px; height: 56px; border-radius: 999px; background: var(--brand); color: var(--brand-ink); display: flex; align-items: center; justify-content: center; font-size: 1.1rem; }
    .faq-list { border-top: 1px solid var(--line); }
    .faq-item { border-bottom: 1px solid var(--line); padding: 1rem .15rem; }
    .faq-item summary { cursor: pointer; font-weight: 600; min-height: 36px; display: flex; align-items: center; }
    .cta-inner { max-width: 820px; margin: 0 auto; text-align: center; }
    .cta-inner .section-copy { margin-right: auto; margin-left: auto; }
    .newsletter-inner { max-width: 680px; }
    .newsletter-form { margin-top: 1.75rem; }
    .newsletter-row { display: flex; flex-wrap: wrap; gap: .65rem; justify-content: center; }
    .newsletter-row input[type="email"] { flex: 1 1 240px; min-height: 44px; padding: .6rem .9rem; border-radius: var(--radius-btn); border: 1px solid var(--line); background: var(--bg); color: var(--ink); font: inherit; font-size: .92rem; }
    .inquiry-form { display: flex; flex-direction: column; gap: .85rem; }
    .inquiry-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
    .field { display: flex; flex-direction: column; gap: .35rem; font-size: .84rem; font-weight: 500; color: var(--ink); }
    .field input, .field textarea { width: 100%; min-height: 42px; padding: .6rem .75rem; border-radius: var(--radius-input); border: 1px solid var(--line); background: var(--bg); color: var(--ink); font: inherit; font-size: .92rem; }
    .field textarea { min-height: 88px; resize: vertical; }
    .inquiry-feedback { margin: .35rem 0 0; font-size: .84rem; color: var(--brand); min-height: 1.2em; }
    .section-contrast .inquiry-feedback, .section-accent .inquiry-feedback { color: inherit; }
    .site-footer { border-top: 1px solid var(--line); padding: 2.25rem clamp(1rem, 4vw, 2rem); color: var(--muted); font-size: .85rem; }
    .footer-inner { width: min(100%, 1120px); margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; }
    .footer-columns-shell { width: min(100%, 1120px); margin: 0 auto; display: grid; grid-template-columns: minmax(220px, 1.15fr) minmax(0, 2fr); gap: 2.5rem; padding-bottom: 2rem; border-bottom: 1px solid var(--line); }
    .footer-brand-col { display: flex; flex-direction: column; gap: .9rem; }
    .footer-brand-desc { margin: 0; max-width: 34ch; color: var(--muted); font-size: .88rem; }
    .footer-cols-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 135px), 1fr)); gap: 1.5rem; }
    .footer-col h3 { font-size: .78rem; text-transform: uppercase; letter-spacing: .08em; color: var(--ink); margin: 0 0 .75rem; }
    .footer-col ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: .5rem; }
    .footer-col a { text-decoration: none; color: var(--muted); font-size: .86rem; }
    .footer-col a:hover { color: var(--ink); }
    .footer-newsletter .newsletter-form { margin-top: .5rem; }
    .footer-newsletter-label { margin: 0; font-size: .78rem; font-weight: 650; color: var(--ink); }
    .footer-newsletter .newsletter-row { justify-content: flex-start; }
    .footer-social { display: flex; flex-wrap: wrap; gap: .6rem 1rem; font-size: .82rem; font-weight: 600; }
    .footer-social a { text-decoration: none; color: var(--ink); opacity: .78; }
    .footer-social a:hover { opacity: 1; }
    .footer-bottom-bar { width: min(100%, 1120px); margin: 1.4rem auto 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; }
    .footer-centered-inner { width: min(100%, 760px); margin: 0 auto; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 1rem; }
    .footer-links { display: flex; flex-wrap: wrap; gap: .75rem 1.35rem; }
    .footer-links a { text-decoration: none; color: var(--muted); }
    .footer-links a:hover { color: var(--ink); }
    .back-to-top { position: fixed; right: 1.25rem; bottom: 1.25rem; z-index: 30; width: 40px; height: 40px; border-radius: var(--radius-btn); border: 1px solid var(--line); background: var(--surface); color: var(--ink); display: inline-flex; align-items: center; justify-content: center; text-decoration: none; font-weight: 700; box-shadow: 0 6px 18px rgba(0,0,0,.08); }
    .cookie-banner { position: fixed; left: 1rem; right: 1rem; bottom: 1rem; max-width: 560px; margin: 0 auto; z-index: 40; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem 1rem; padding: .9rem 1.1rem; border-radius: var(--radius-card); border: 1px solid var(--line); background: var(--surface); color: var(--ink); box-shadow: 0 12px 32px rgba(0,0,0,.14); font-size: .84rem; }
    .cookie-banner p { margin: 0; flex: 1 1 260px; color: var(--muted); }
    .preview-banner { padding: .65rem 1rem; background: #fff3d3; color: #624500; font-size: .82rem; font-weight: 600; text-align: center; }
    .preview-hidden-block { position: relative; opacity: .52; outline: 2px dashed #94a3b8; outline-offset: -4px; }
    .preview-hidden-label { position: sticky; top: 8px; z-index: 15; display: inline-block; margin: .65rem 1rem 0; padding: .25rem .65rem; font-size: .72rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; background: #0f172a; color: #f8fafc; border-radius: 6px; }
    @media (max-width: 860px) {
      .hero-split, .product-featured, .gallery-grid, .bento-grid, .footer-columns-shell { grid-template-columns: 1fr; }
      .bento-span-2, .gallery-lead { grid-column: span 1; }
      .site-header { flex-wrap: wrap; }
      .header-left { width: 100%; }
      .nav-toggle { display: inline-flex; }
      .site-nav { display: none; width: 100%; flex-direction: column; align-items: flex-start; padding-top: .5rem; border-top: 1px solid var(--line); }
      .site-header.is-nav-open .site-nav { display: flex; }
      .site-header-left .site-nav, .site-header-centered .site-nav, .site-header-split .site-nav { margin: 0; }
    }
    @media (max-width: 720px) {
      .site-header { position: static; }
      .header-actions { width: 100%; flex-wrap: wrap; }
      .header-cta { flex: 1; }
      .split-layout, .contact-layout, .faq-layout, .inquiry-grid { grid-template-columns: 1fr; }
      .action-row .button { width: 100%; max-width: 340px; }
      .footer-inner, .footer-bottom-bar { flex-direction: column; text-align: center; }
    }
    ${extraCss}
  </style>
</head>
<body>
  <div id="top"></div>
  ${previewBanner}
  ${announcementHtml}
  ${headerHtml}
  <main data-website-page="${escapeHtml(safePage.slug)}">
    ${visibleBlocks
      .map((blk, idx) => {
        const rendered = renderBlock(blk, idx, basePath, homeSlug, inquiryAction, sanitizeCustomHtml);
        if (blk.hidden && options.includeHiddenBlocks && rendered) {
          return `<div class="preview-hidden-block" data-hidden-block="true"><div class="preview-hidden-label">Hidden Block · Excluded from live site</div>${rendered}</div>`;
        }
        return rendered;
      })
      .join('')}
  </main>
  ${preFooterHtml}
  ${footerHtml}
  ${backToTopHtml}
  ${cookieBannerHtml}
  ${
    options.previewPageSwitchLinks
      ? ''
      : `<script>
    (function(){
      var toggle = document.querySelector('[data-mobile-nav-toggle="true"]');
      var header = toggle && toggle.closest('header');
      if (toggle && header) {
        toggle.addEventListener('click', function() {
          var open = header.classList.toggle('is-nav-open');
          toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
      }
      var cookieBanner = document.querySelector('[data-cookie-banner="true"]');
      var cookieBtn = document.querySelector('[data-cookie-accept="true"]');
      var cookieKey = ${JSON.stringify(`erpnext_cookie_ok_${website.slug}`)};
      if (cookieBanner) {
        try {
          if (localStorage.getItem(cookieKey) === '1') cookieBanner.style.display = 'none';
        } catch (e) {}
        if (cookieBtn) {
          cookieBtn.addEventListener('click', function() {
            cookieBanner.style.display = 'none';
            try { localStorage.setItem(cookieKey, '1'); } catch (e) {}
          });
        }
      }
      var forms = document.querySelectorAll('form[data-inquiry-form="true"]');
      for (var i = 0; i < forms.length; i++) {
        forms[i].addEventListener('submit', function(ev) {
          ev.preventDefault();
          var form = ev.currentTarget;
          var btn = form.querySelector('button[type="submit"]');
          var out = form.querySelector('.inquiry-feedback');
          if (!form || !out) return;
          var fd = new FormData(form);
          var payload = {
            name: String(fd.get('name') || 'Visitor'),
            email: String(fd.get('email') || ''),
            company: String(fd.get('company') || ''),
            message: String(fd.get('message') || 'Website inquiry')
          };
          if (btn) btn.disabled = true;
          out.textContent = 'Sending...';
          fetch(form.action, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify(payload)
          }).then(function(r) {
            return r.json().catch(function(){ return {}; }).then(function(body){ return { ok: r.ok, body: body }; });
          }).then(function(res) {
            if (res.ok) {
              out.textContent = form.getAttribute('data-inquiry-kind') === 'newsletter'
                ? 'Subscribed. Thank you for joining.'
                : 'Thank you. Your inquiry has been received.';
              form.reset();
            } else {
              out.textContent = (res.body && res.body.error && res.body.error.message) || 'Please check your details and try again.';
            }
          }).catch(function() {
            out.textContent = 'Network error sending inquiry. Please try again.';
          }).finally(function() {
            if (btn) btn.disabled = false;
          });
        });
      }
    })();
  </script>`
  }
</body>
</html>`;
}
