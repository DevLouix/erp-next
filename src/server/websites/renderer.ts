import sanitizeHtml from 'sanitize-html';
import type {
  Website,
  WebsiteBlock,
  WebsiteFontPairing,
  WebsitePage,
  WebsiteSiteSettings,
  WebsiteThemePreset,
} from '../../shared/types.js';
import {
  normalizeWebsitePages,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import { isSafeCustomCss } from '../../shared/validation.js';

export interface FrappeWebsitePage {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  html: string;
  css: string;
}

const THEME_TOKENS: Record<
  WebsiteThemePreset,
  {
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
  }
> = {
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
    googleQuery: 'Manrope:wght@400;500;600;700',
    display: "'Manrope', system-ui, -apple-system, sans-serif",
    body: "'Manrope', system-ui, -apple-system, sans-serif",
  },
  'bricolage-public': {
    googleQuery: 'Bricolage+Grotesque:wght@600;700&family=Public+Sans:wght@400;500;600',
    display: "'Bricolage Grotesque', system-ui, -apple-system, sans-serif",
    body: "'Public Sans', system-ui, -apple-system, sans-serif",
  },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeCustomMarkup(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'section',
      'header',
      'footer',
      'main',
      'article',
      'figure',
      'figcaption',
      'details',
      'summary',
      'img',
      'svg',
      'path',
      'style',
    ]),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      '*': ['class', 'id', 'aria-label', 'aria-labelledby', 'data-*'],
      img: ['src', 'alt', 'width', 'height', 'loading'],
      a: ['href', 'target', 'rel', 'class'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  });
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

function renderItems(items: WebsiteBlock['items'] | undefined, className: string): string {
  const safeItems = Array.isArray(items) ? items : [];
  return `<div class="${className}">${safeItems
    .map(
      (item) => `<article class="content-item">
    <h3>${escapeHtml(item.title ?? '')}</h3>
    ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
    ${item.meta ? `<p class="item-meta">${escapeHtml(item.meta)}</p>` : ''}
  </article>`,
    )
    .join('')}</div>`;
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

function renderBlock(
  block: WebsiteBlock,
  index: number,
  basePath: string,
  homeSlug: string,
  inquiryAction: string,
): string {
  const body = block.body ? `<p class="section-copy">${escapeHtml(block.body)}</p>` : '';
  const eyebrow = block.eyebrow ? `<p class="eyebrow">${escapeHtml(block.eyebrow)}</p>` : '';
  const cta = renderLink(block.ctaLabel, block.ctaHref, 'button', basePath, homeSlug);
  const safeItems = Array.isArray(block.items) ? block.items : [];
  const sectionTitleId = `section-title-${index}`;
  const labelledBy = block.heading ? `aria-labelledby="${sectionTitleId}"` : '';
  const sectionHeading = block.heading
    ? `<h2 id="${sectionTitleId}">${escapeHtml(block.heading)}</h2>`
    : '';
  const hasImage = Boolean(block.imageUrl && /^https:\/\/[^\s]+$/i.test(block.imageUrl.trim()));

  switch (block.type) {
    case 'hero':
      return `<section class="section hero" ${labelledBy}>
        <div class="section-inner hero-inner">
          ${eyebrow}
          <h1 id="${sectionTitleId}">${escapeHtml(block.heading)}</h1>
          ${body}
          ${cta ? `<div class="hero-actions">${cta}</div>` : ''}
          ${
            hasImage
              ? `<div class="hero-media"><img class="hero-image" src="${escapeHtml(block.imageUrl.trim())}" alt="${escapeHtml(block.imageAlt || block.heading)}" loading="lazy" onerror="this.style.display='none'"></div>`
              : ''
          }
        </div>
      </section>`;
    case 'logo-strip':
      return `<section class="section section-compact logo-section" ${labelledBy}>
        <div class="section-inner">${sectionHeading}
          <ul class="logo-list">${safeItems.map((item) => `<li>${escapeHtml(item.title ?? '')}</li>`).join('')}</ul>
        </div>
      </section>`;
    case 'feature-grid':
      return `<section class="section" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}${body}${renderItems(safeItems, 'content-grid')}
      </div></section>`;
    case 'stats':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="stats-grid">${safeItems
          .map(
            (item) => `<div class="stat">
          <strong>${escapeHtml(item.title ?? '')}</strong><span>${escapeHtml(item.body ?? '')}</span>
          ${item.meta ? `<small class="item-meta">${escapeHtml(item.meta)}</small>` : ''}
        </div>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'split-content':
      return `<section class="section" ${labelledBy}><div class="section-inner split-layout">
        ${hasImage ? `<img class="split-image" src="${escapeHtml(block.imageUrl.trim())}" alt="${escapeHtml(block.imageAlt || block.heading)}" loading="lazy" onerror="this.style.display='none'">` : ''}
        <div>${eyebrow}${sectionHeading}${body}${cta ? `<div class="hero-actions">${cta}</div>` : ''}</div>
      </div></section>`;
    case 'testimonials':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="content-grid">${safeItems
          .map(
            (item) => `<figure class="quote-card content-item">
          <blockquote>${escapeHtml(item.title ?? '')}</blockquote>
          <figcaption>${escapeHtml(item.body ?? '')}${item.meta ? ` · ${escapeHtml(item.meta)}` : ''}</figcaption>
        </figure>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'case-studies':
      return `<section class="section" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="content-grid case-grid">${safeItems
          .map(
            (item) => `<article class="case-card">
          ${item.meta ? `<p class="eyebrow">${escapeHtml(item.meta)}</p>` : ''}<h3>${escapeHtml(item.title ?? '')}</h3><p>${escapeHtml(item.body ?? '')}</p>
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'pricing':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}${body}
        <div class="content-grid pricing-grid">${safeItems
          .map(
            (item) => `<article class="price-card">
          <h3>${escapeHtml(item.title ?? '')}</h3><p class="price">${escapeHtml(item.meta ?? '')}</p><p>${escapeHtml(item.body ?? '')}</p>
        </article>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'faq':
      return `<section class="section" ${labelledBy}><div class="section-inner faq-layout">
        <div>${eyebrow}${sectionHeading}${body}</div>
        <div class="faq-list">${safeItems
          .map(
            (item) => `<details class="faq-item">
          <summary>${escapeHtml(item.title ?? '')}</summary><p>${escapeHtml(item.body ?? '')}</p>
        </details>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'cta':
      return `<section class="section cta-section" ${labelledBy}><div class="section-inner cta-inner">
        ${eyebrow}${sectionHeading}${body}${cta}
      </div></section>`;
    case 'contact':
      return `<section class="section section-muted" id="inquiry" ${labelledBy}><div class="section-inner contact-layout">
        <div>${eyebrow}${sectionHeading}${body}${block.ctaLabel && block.ctaHref && block.ctaHref !== '#inquiry' ? `<div class="hero-actions">${cta}</div>` : ''}</div>
        <div class="contact-card">${renderInquiryForm(inquiryAction, block.ctaLabel || 'Submit inquiry')}</div>
      </div></section>`;
    case 'custom-content':
      return `<section class="section">${sanitizeCustomMarkup(block.customHtml || block.body || '')}</section>`;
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

export function renderWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
  options: { preview?: boolean; basePath?: string; bannerText?: string } = {},
): string {
  const basePath = options.basePath ? options.basePath.replace(/\/+$/, '') : '';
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

  const title = escapeHtml(safePage.metaTitle || safePage.title || website.title);
  const description = escapeHtml(safePage.metaDescription || website.tagline || website.title);
  const canonicalPath = safePage.slug === homeSlug ? '/' : `/${encodeURIComponent(safePage.slug)}`;
  const homeHref = basePath || '/';

  const pageNavLinks = pages
    .map((entry) => {
      const href =
        entry.slug === homeSlug ? homeHref : `${basePath}/${encodeURIComponent(entry.slug)}`;
      const current = entry.slug === safePage.slug ? 'aria-current="page"' : '';
      return `<a href="${href}" ${current}>${escapeHtml(entry.title)}</a>`;
    })
    .join('');

  const customNavLinks = settings.customNavLinks
    .map((link) => {
      const href = resolveSiteHref(link.href, basePath, homeSlug);
      const ext = link.external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label)}</a>`;
    })
    .join('');

  const headerCtaHtml =
    settings.showHeaderCta && settings.headerCtaLabel && settings.headerCtaHref
      ? renderLink(settings.headerCtaLabel, settings.headerCtaHref, 'button button-sm header-cta', basePath, homeSlug)
      : '';

  const logo = website.logoUrl
    ? `<img class="brand-logo" src="${escapeHtml(website.logoUrl)}" alt="${escapeHtml(website.title)} logo" onerror="this.style.display='none'">`
    : '';

  const announcementHtml =
    settings.announcementEnabled && settings.announcementText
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

  const blockCustomCss = (safePage.blocks ?? [])
    .map((b) => (b.customCss && isSafeCustomCss(b.customCss) ? b.customCss : ''))
    .filter(Boolean)
    .join('\n');
  const globalCustomCss =
    settings.customCss && isSafeCustomCss(settings.customCss) ? settings.customCss : '';
  const extraCss = `${globalCustomCss}\n${blockCustomCss}`.replace(/<\/style/gi, '');

  const inquiryAction = basePath
    ? `${basePath}/inquiry`
    : `/api/public/websites/${encodeURIComponent(website.id)}/inquiries`;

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

  const faviconTag = settings.faviconUrl
    ? `\n  <link rel="icon" href="${escapeHtml(settings.faviconUrl)}">`
    : '';
  const ogImageTag = settings.ogImageUrl
    ? `\n  <meta property="og:image" content="${escapeHtml(settings.ogImageUrl)}">`
    : '';
  const analyticsTags = renderAnalyticsHead(settings);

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
      --font-display: ${font.display};
      --font-body: ${font.body};
    }
    * { box-sizing: border-box; }
    html, body { overflow-x: hidden; }
    body { margin: 0; color: var(--ink); background: var(--bg); font: 16px/1.65 var(--font-body); }
    a { color: inherit; }
    img, svg, video, table { max-width: 100%; }
    .announcement-bar { padding: .5rem 1rem; background: var(--brand); color: var(--brand-ink); font-size: .82rem; font-weight: 600; text-align: center; }
    .announcement-bar a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
    .site-header { ${headerStyleCss} z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 1rem 1.5rem; padding: .85rem clamp(1rem, 4vw, 2rem); background: var(--header-bg); backdrop-filter: blur(8px); }
    .header-left { display: flex; align-items: center; gap: 1rem 1.75rem; flex-wrap: wrap; min-width: 0; }
    .brand { display: inline-flex; align-items: center; gap: .65rem; font-family: var(--font-display); font-weight: 700; text-decoration: none; min-width: 0; }
    .brand-logo { width: 28px; height: 28px; object-fit: contain; border-radius: 6px; flex-shrink: 0; }
    .site-nav { display: flex; align-items: center; gap: .5rem 1.25rem; flex-wrap: wrap; }
    .site-nav a { color: var(--muted); font-size: .92rem; text-decoration: none; padding: .35rem .15rem; min-height: 36px; display: inline-flex; align-items: center; }
    .site-nav a[aria-current="page"] { color: var(--ink); font-weight: 650; }
    .section { padding: clamp(2.75rem, 6vw, 5.5rem) clamp(1rem, 4vw, 1.5rem); }
    .section-compact { padding-top: 2.2rem; padding-bottom: 2.2rem; }
    .section-muted { background: var(--soft); }
    .section-inner { width: min(100%, 1080px); margin: 0 auto; }
    .eyebrow { margin: 0 0 .85rem; color: var(--brand); font-size: .78rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    h1, h2, h3 { font-family: var(--font-display); text-wrap: balance; }
    h1 { margin: 0; font-size: clamp(2rem, 5.2vw, 3.85rem); line-height: 1.08; letter-spacing: -.03em; overflow-wrap: anywhere; }
    h2 { margin: 0; font-size: clamp(1.5rem, 3.4vw, 2.35rem); line-height: 1.15; letter-spacing: -.02em; overflow-wrap: anywhere; }
    h3 { margin: 0 0 .45rem; font-size: 1.08rem; }
    .section-copy { max-width: 62ch; color: var(--muted); margin-top: 1rem; }
    .hero-actions { margin-top: 2rem; }
    .hero-media { margin-top: 2.25rem; }
    .hero-image { width: 100%; max-height: 440px; border-radius: 16px; object-fit: cover; border: 1px solid var(--line); }
    .button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; border-radius: 999px; border: 1px solid var(--brand); padding: .75rem 1.45rem; background: var(--brand); color: var(--brand-ink); font-weight: 600; font-size: .92rem; text-decoration: none; cursor: pointer; }
    .button-sm { min-height: 38px; padding: .45rem 1rem; font-size: .84rem; white-space: nowrap; }
    .content-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 1.2rem; margin-top: 2rem; }
    .content-item, .case-card, .price-card, .contact-card { border: 1px solid var(--line); border-radius: 14px; padding: 1.35rem; background: var(--surface); min-width: 0; }
    .content-item p, .case-card p, .price-card p, .faq-item p { color: var(--muted); white-space: pre-line; }
    .item-meta { margin-top: .8rem; font-size: .85rem; font-weight: 600; color: var(--muted); display: block; }
    .logo-section h2 { color: var(--muted); font-size: .92rem; text-align: center; }
    .logo-list { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 1rem 2.25rem; margin: 1.5rem 0 0; padding: 0; color: var(--muted); font-size: 1.05rem; font-weight: 700; list-style: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 1.2rem; margin-top: 2rem; }
    .stat { display: flex; flex-direction: column; border-left: 2px solid var(--brand); padding: .15rem 0 .15rem 1rem; min-width: 0; }
    .stat strong { font-size: clamp(1.85rem, 4vw, 2.85rem); line-height: 1.1; font-variant-numeric: tabular-nums; }
    .stat span { margin-top: .4rem; color: var(--muted); }
    .split-layout, .contact-layout, .faq-layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(1.5rem, 5vw, 4rem); }
    .split-image { width: 100%; height: auto; max-height: 430px; border-radius: 16px; object-fit: cover; border: 1px solid var(--line); }
    .quote-card { margin: 0; }
    blockquote { margin: 0; font-size: 1.12rem; font-weight: 550; }
    figcaption { margin-top: .9rem; color: var(--muted); font-size: .88rem; }
    .price { color: var(--brand) !important; font-size: 1.35rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .faq-list { border-top: 1px solid var(--line); }
    .faq-item { border-bottom: 1px solid var(--line); padding: 1rem .15rem; }
    .faq-item summary { cursor: pointer; font-weight: 600; min-height: 36px; display: flex; align-items: center; }
    .cta-section { background: var(--cta-bg); color: var(--cta-ink); }
    .cta-inner { max-width: 850px; text-align: center; }
    .cta-section .section-copy { margin-right: auto; margin-left: auto; color: var(--cta-muted); }
    .cta-section .button { margin-top: 1.5rem; border-color: var(--cta-ink); background: var(--cta-ink); color: var(--cta-bg); }
    .inquiry-form { display: flex; flex-direction: column; gap: .85rem; }
    .inquiry-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
    .field { display: flex; flex-direction: column; gap: .35rem; font-size: .84rem; font-weight: 500; color: var(--ink); }
    .field input, .field textarea { width: 100%; min-height: 42px; padding: .6rem .75rem; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); font: inherit; font-size: .92rem; }
    .field textarea { min-height: 88px; resize: vertical; }
    .inquiry-feedback { margin: 0; font-size: .84rem; color: var(--brand); min-height: 1.2em; }
    .site-footer { border-top: 1px solid var(--line); padding: 2rem 1.25rem; color: var(--muted); font-size: .85rem; }
    .footer-inner { width: min(100%, 1080px); margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 1rem; }
    .footer-links { display: flex; flex-wrap: wrap; gap: .75rem 1.25rem; }
    .footer-links a { text-decoration: none; color: var(--muted); }
    .footer-links a:hover { color: var(--ink); }
    .preview-banner { padding: .65rem 1rem; background: #fff3d3; color: #624500; font-size: .85rem; font-weight: 600; text-align: center; }
    @media (max-width: 720px) {
      .site-header { position: static; flex-direction: column; align-items: stretch; }
      .header-left { flex-direction: column; align-items: flex-start; gap: .5rem; }
      .site-nav { width: 100%; gap: .25rem .9rem; }
      .header-cta { width: 100%; }
      .split-layout, .contact-layout, .faq-layout, .inquiry-grid { grid-template-columns: 1fr; }
      .button { width: 100%; max-width: 340px; }
      .footer-inner { flex-direction: column; text-align: center; }
    }
    ${extraCss}
  </style>
</head>
<body>
  ${previewBanner}
  ${announcementHtml}
  <header class="site-header">
    <div class="header-left">
      <a class="brand" href="${homeHref}">${logo}<span>${escapeHtml(website.title)}</span></a>
      <nav class="site-nav" aria-label="Main navigation">${pageNavLinks}${customNavLinks}</nav>
    </div>
    ${headerCtaHtml}
  </header>
  <main data-website-page="${escapeHtml(safePage.slug)}">
    ${(safePage.blocks ?? []).map((blk, idx) => renderBlock(blk, idx, basePath, homeSlug, inquiryAction)).join('')}
  </main>
  <footer class="site-footer">
    <div class="footer-inner">
      <p style="margin:0">${escapeHtml(footerText)}</p>
      ${footerLinksHtml ? `<nav class="footer-links" aria-label="Footer links">${footerLinksHtml}</nav>` : ''}
    </div>
  </footer>
  <script>
    (function(){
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
            name: String(fd.get('name') || ''),
            email: String(fd.get('email') || ''),
            company: String(fd.get('company') || ''),
            message: String(fd.get('message') || '')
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
              out.textContent = 'Thank you. Your inquiry has been received.';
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
  </script>
</body>
</html>`;
}

export function renderFrappeWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
): FrappeWebsitePage {
  const rendered = renderWebsitePage(website, page, hostname);
  const body = rendered.match(/<body>([\s\S]*)<\/body>/i)?.[1];
  const baseCss = rendered.match(/<style>([\s\S]*?)<\/style>/i)?.[1];
  if (body === undefined || baseCss === undefined) {
    throw new Error(`Could not prepare Frappe content for website page "${page.slug}"`);
  }
  const customStyles: string[] = [];
  const html = body.replace(/<style>([\s\S]*?)<\/style>/gi, (_style, css: string) => {
    customStyles.push(css);
    return '';
  });
  return {
    slug: page.slug,
    title: page.title,
    metaTitle: page.metaTitle || page.title,
    metaDescription: page.metaDescription || website.tagline,
    html,
    css: [
      baseCss,
      '.navbar, .web-footer, .page-breadcrumbs, .page-header-wrapper { display: none !important; }',
      '.page-content-wrapper, .page_content { margin: 0; padding: 0; }',
      ...customStyles,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}
