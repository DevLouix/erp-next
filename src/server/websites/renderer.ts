import sanitizeHtml from 'sanitize-html';
import type { Website, WebsiteBlock, WebsitePage } from '../../shared/types.js';
import { normalizeWebsitePages } from '../../shared/templates.js';

export interface FrappeWebsitePage {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  html: string;
  css: string;
}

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

function resolveSiteHref(rawHref: string, basePath: string): string {
  const href = rawHref.trim();
  if (!href) return '';
  if (!basePath) return href;
  if (href === '/' || href === '/home') return basePath;
  if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith(`${basePath}/`) && href !== basePath) {
    return `${basePath}${href}`;
  }
  return href;
}

function renderLink(label: string, href: string, className = 'button', basePath = ''): string {
  if (!label || !href) return '';
  return `<a class="${className}" href="${escapeHtml(resolveSiteHref(href, basePath))}">${escapeHtml(label)}</a>`;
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

function renderBlock(block: WebsiteBlock, index: number, basePath = ''): string {
  const body = block.body ? `<p class="section-copy">${escapeHtml(block.body)}</p>` : '';
  const eyebrow = block.eyebrow ? `<p class="eyebrow">${escapeHtml(block.eyebrow)}</p>` : '';
  const cta = renderLink(block.ctaLabel, block.ctaHref, 'button', basePath);
  const safeItems = Array.isArray(block.items) ? block.items : [];
  const sectionTitleId = `section-title-${index}`;
  const labelledBy = block.heading ? `aria-labelledby="${sectionTitleId}"` : '';
  const sectionHeading = block.heading
    ? `<h2 id="${sectionTitleId}">${escapeHtml(block.heading)}</h2>`
    : '';

  switch (block.type) {
    case 'hero':
      return `<section class="section hero" ${labelledBy}>
        <div class="section-inner hero-inner">
          ${eyebrow}
          <h1 id="${sectionTitleId}">${escapeHtml(block.heading)}</h1>
          ${body}
          ${cta ? `<div class="hero-actions">${cta}</div>` : ''}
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
        </div>`,
          )
          .join('')}</div>
      </div></section>`;
    case 'split-content':
      return `<section class="section" ${labelledBy}><div class="section-inner split-layout">
        ${block.imageUrl ? `<img class="split-image" src="${escapeHtml(block.imageUrl)}" alt="${escapeHtml(block.imageAlt)}" loading="lazy">` : ''}
        <div>${eyebrow}${sectionHeading}${body}${cta}</div>
      </div></section>`;
    case 'testimonials':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="content-grid">${safeItems
          .map(
            (item) => `<figure class="quote-card">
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
          <p class="eyebrow">${escapeHtml(item.meta ?? '')}</p><h3>${escapeHtml(item.title ?? '')}</h3><p>${escapeHtml(item.body ?? '')}</p>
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
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner contact-layout">
        <div>${eyebrow}${sectionHeading}${body}</div>
        <div class="contact-card">${cta}</div>
      </div></section>`;
    case 'custom-content':
      return `<section class="section">${sanitizeCustomMarkup(block.customHtml || block.body || '')}</section>`;
    default:
      return '';
  }
}

export function renderWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
  options: { preview?: boolean; basePath?: string; bannerText?: string } = {},
): string {
  const basePath = options.basePath ? options.basePath.replace(/\/+$/, '') : '';
  const pages = normalizeWebsitePages(website.pages);
  const safePage =
    pages.find((p) => p.id === page.id || p.slug === page.slug) ??
    normalizeWebsitePages([page])[0] ??
    page;
  const brand = /^#[0-9a-f]{6}$/i.test(website.accentColor) ? website.accentColor : '#0D9488';
  const brandInk = contrastingTextColor(brand);
  const title = escapeHtml(safePage.metaTitle || safePage.title || website.title);
  const description = escapeHtml(safePage.metaDescription || website.tagline || website.title);
  const canonicalPath = safePage.slug === 'home' ? '/' : `/${encodeURIComponent(safePage.slug)}`;
  const homeHref = basePath || '/';
  const navigation = pages
    .map((entry) => {
      const href =
        entry.slug === 'home' ? homeHref : `${basePath}/${encodeURIComponent(entry.slug)}`;
      const current = entry.slug === safePage.slug ? 'aria-current="page"' : '';
      return `<a href="${href}" ${current}>${escapeHtml(entry.title)}</a>`;
    })
    .join('');

  const logo = website.logoUrl
    ? `<img class="brand-logo" src="${escapeHtml(website.logoUrl)}" alt="${escapeHtml(website.title)} logo">`
    : '';

  const bannerMsg =
    options.bannerText ??
    (options.preview
      ? 'Draft preview · Publish changes in your workspace studio to deploy live.'
      : '');
  const previewBanner = bannerMsg
    ? `<div class="preview-banner">${escapeHtml(bannerMsg)}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="https://${escapeHtml(hostname)}${canonicalPath}">
  <style>
    :root { --brand: ${brand}; --brand-ink: ${brandInk}; --ink: #17231f; --muted: #51615c; --line: #dce4e1; --soft: #f5f7f6; }
    * { box-sizing: border-box; }
    html, body { overflow-x: hidden; }
    body { margin: 0; color: var(--ink); background: #fff; font: 16px/1.65 system-ui, -apple-system, sans-serif; }
    a { color: inherit; }
    img, svg, video, table { max-width: 100%; }
    .site-header { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 1rem 1.5rem; border-bottom: 1px solid var(--line); padding: .85rem clamp(1rem, 4vw, 2rem); background: rgba(255,255,255,.94); backdrop-filter: blur(8px); }
    .brand { display: inline-flex; align-items: center; gap: .65rem; font-weight: 700; text-decoration: none; min-width: 0; }
    .brand-logo { width: 28px; height: 28px; object-fit: contain; border-radius: 6px; flex-shrink: 0; }
    .site-nav { display: flex; align-items: center; gap: .5rem 1.25rem; flex-wrap: wrap; }
    .site-nav a { color: var(--muted); font-size: .92rem; text-decoration: none; padding: .35rem .15rem; }
    .site-nav a[aria-current="page"] { color: var(--ink); font-weight: 650; }
    .section { padding: clamp(2.75rem, 6vw, 5.5rem) clamp(1rem, 4vw, 1.5rem); }
    .section-compact { padding-top: 2.2rem; padding-bottom: 2.2rem; }
    .section-muted { background: var(--soft); }
    .section-inner { width: min(100%, 1080px); margin: 0 auto; }
    .eyebrow { margin: 0 0 .85rem; color: var(--brand); font-size: .78rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    h1 { margin: 0; font-size: clamp(2rem, 5.2vw, 3.85rem); line-height: 1.08; letter-spacing: -.03em; overflow-wrap: anywhere; }
    h2 { margin: 0; font-size: clamp(1.5rem, 3.4vw, 2.35rem); line-height: 1.15; letter-spacing: -.02em; overflow-wrap: anywhere; }
    h3 { margin: 0 0 .45rem; font-size: 1.08rem; }
    .section-copy { max-width: 62ch; color: var(--muted); margin-top: 1rem; }
    .hero-actions { margin-top: 2rem; }
    .button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; border-radius: 999px; border: 1px solid var(--brand); padding: .75rem 1.45rem; background: var(--brand); color: var(--brand-ink); font-weight: 600; text-decoration: none; }
    .content-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 1.2rem; margin-top: 2rem; }
    .content-item, .case-card, .price-card, .contact-card { border: 1px solid var(--line); border-radius: 14px; padding: 1.35rem; background: #fff; min-width: 0; }
    .content-item p, .case-card p, .price-card p, .faq-item p { color: var(--muted); white-space: pre-line; }
    .item-meta { margin-top: .8rem; font-size: .85rem; font-weight: 600; }
    .logo-section h2 { color: var(--muted); font-size: .92rem; text-align: center; }
    .logo-list { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 1rem 2.25rem; margin: 1.5rem 0 0; padding: 0; color: #64716c; font-size: 1.05rem; font-weight: 700; list-style: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 1.2rem; margin-top: 2rem; }
    .stat { display: flex; flex-direction: column; border-left: 2px solid var(--brand); padding: .15rem 0 .15rem 1rem; min-width: 0; }
    .stat strong { font-size: clamp(1.85rem, 4vw, 2.85rem); line-height: 1.1; }
    .stat span { margin-top: .4rem; color: var(--muted); }
    .split-layout, .contact-layout, .faq-layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(1.5rem, 5vw, 4rem); }
    .split-image { width: 100%; height: auto; max-height: 430px; border-radius: 16px; object-fit: cover; }
    .quote-card { margin: 0; }
    blockquote { margin: 0; font-size: 1.12rem; font-weight: 550; }
    figcaption { margin-top: .9rem; color: var(--muted); font-size: .88rem; }
    .price { color: var(--brand) !important; font-size: 1.35rem; font-weight: 700; }
    .faq-list { border-top: 1px solid var(--line); }
    .faq-item { border-bottom: 1px solid var(--line); padding: 1rem .15rem; }
    .faq-item summary { cursor: pointer; font-weight: 600; }
    .cta-section { background: var(--ink); color: #fff; }
    .cta-inner { max-width: 850px; text-align: center; }
    .cta-section .section-copy { margin-right: auto; margin-left: auto; color: #c4cfca; }
    .cta-section .button { margin-top: 1.5rem; border-color: #fff; background: #fff; color: var(--ink); }
    .site-footer { border-top: 1px solid var(--line); padding: 2rem 1.25rem; color: var(--muted); font-size: .85rem; text-align: center; }
    .preview-banner { padding: .65rem 1rem; background: #fff3d3; color: #624500; font-size: .85rem; font-weight: 600; text-align: center; }
    @media (max-width: 720px) { .site-header { position: static; flex-direction: column; align-items: flex-start; } .site-nav { width: 100%; gap: .35rem .95rem; } .split-layout, .contact-layout, .faq-layout { grid-template-columns: 1fr; } .button { width: 100%; max-width: 320px; } }
  </style>
</head>
<body>
  ${previewBanner}
  <header class="site-header">
    <a class="brand" href="${homeHref}">${logo}<span>${escapeHtml(website.title)}</span></a>
    <nav class="site-nav" aria-label="Main navigation">${navigation}</nav>
  </header>
  <main data-website-page="${escapeHtml(safePage.slug)}">
    ${(safePage.blocks ?? []).map((blk, idx) => renderBlock(blk, idx, basePath)).join('')}
  </main>
  <footer class="site-footer"><p>${escapeHtml(website.title)}${website.tagline ? ` · ${escapeHtml(website.tagline)}` : ''}</p></footer>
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
