import type { Website } from '../domain/types.js';
import type { WebsiteBlock, WebsitePage } from './types.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function relativeLuminance(color: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastingTextColor(color: string): string {
  const luminance = relativeLuminance(color);
  const darkLuminance = relativeLuminance('#17231f');
  const whiteContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (Math.max(luminance, darkLuminance) + 0.05) /
    (Math.min(luminance, darkLuminance) + 0.05);
  return whiteContrast >= darkContrast ? '#ffffff' : '#17231f';
}

function link(label: string, href: string, className = 'button'): string {
  if (!label || !href) return '';
  return `<a class="${className}" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

function renderItems(items: WebsiteBlock['items'], className: string): string {
  return `<div class="${className}">${items.map((item) => `<article class="content-item">
    <h3>${escapeHtml(item.title)}</h3>
    ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ''}
    ${item.meta ? `<p class="item-meta">${escapeHtml(item.meta)}</p>` : ''}
  </article>`).join('')}</div>`;
}

function renderBlock(block: WebsiteBlock, index: number): string {
  const body = block.body ? `<p class="section-copy">${escapeHtml(block.body)}</p>` : '';
  const eyebrow = block.eyebrow ? `<p class="eyebrow">${escapeHtml(block.eyebrow)}</p>` : '';
  const cta = link(block.ctaLabel, block.ctaHref);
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
          <ul class="logo-list">${block.items.map((item) => `<li>${escapeHtml(item.title)}</li>`).join('')}</ul>
        </div>
      </section>`;
    case 'feature-grid':
      return `<section class="section" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}${body}${renderItems(block.items, 'content-grid')}
      </div></section>`;
    case 'stats':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="stats-grid">${block.items.map((item) => `<div class="stat">
          <strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.body)}</span>
        </div>`).join('')}</div>
      </div></section>`;
    case 'split-content':
      return `<section class="section" ${labelledBy}><div class="section-inner split-layout">
        ${block.imageUrl ? `<img class="split-image" src="${escapeHtml(block.imageUrl)}" alt="${escapeHtml(block.imageAlt)}" loading="lazy">` : ''}
        <div>${eyebrow}${sectionHeading}${body}${cta}</div>
      </div></section>`;
    case 'testimonials':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="content-grid">${block.items.map((item) => `<figure class="quote-card">
          <blockquote>${escapeHtml(item.title)}</blockquote>
          <figcaption>${escapeHtml(item.body)}${item.meta ? ` · ${escapeHtml(item.meta)}` : ''}</figcaption>
        </figure>`).join('')}</div>
      </div></section>`;
    case 'case-studies':
      return `<section class="section" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}
        <div class="content-grid case-grid">${block.items.map((item) => `<article class="case-card">
          <p class="eyebrow">${escapeHtml(item.meta)}</p><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.body)}</p>
        </article>`).join('')}</div>
      </div></section>`;
    case 'pricing':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner">
        ${eyebrow}${sectionHeading}${body}
        <div class="content-grid pricing-grid">${block.items.map((item) => `<article class="price-card">
          <h3>${escapeHtml(item.title)}</h3><p class="price">${escapeHtml(item.meta)}</p><p>${escapeHtml(item.body)}</p>
        </article>`).join('')}</div>
      </div></section>`;
    case 'faq':
      return `<section class="section" ${labelledBy}><div class="section-inner faq-layout">
        <div>${eyebrow}${sectionHeading}${body}</div>
        <div class="faq-list">${block.items.map((item) => `<details class="faq-item">
          <summary>${escapeHtml(item.title)}</summary><p>${escapeHtml(item.body)}</p>
        </details>`).join('')}</div>
      </div></section>`;
    case 'cta':
      return `<section class="section cta-section" ${labelledBy}><div class="section-inner cta-inner">
        ${eyebrow}${sectionHeading}${body}${cta}
      </div></section>`;
    case 'contact':
      return `<section class="section section-muted" ${labelledBy}><div class="section-inner contact-layout">
        <div>${eyebrow}${sectionHeading}${body}</div>
        <div class="contact-card">${cta || '<p>Contact details coming soon.</p>'}</div>
      </div></section>`;
    case 'custom-content':
      return `<section class="section custom-content" ${labelledBy}>
        <div class="section-inner">${eyebrow}${sectionHeading}${body}${block.customHtml}
          ${block.customCss ? `<style>${block.customCss}</style>` : ''}
        </div>
      </section>`;
  }
}

export function renderWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
  preview = false,
): string {
  const blocks = preview ? page.draftBlocks : page.publishedBlocks ?? [];
  const pages = website.pages.filter((item) => preview || item.status === 'published');
  const canonical = preview ? '' : `https://${hostname}${page.slug === 'home' ? '/' : `/${page.slug}`}`;
  const navigation = pages.map((item) =>
    `<a href="${item.slug === 'home' ? '/' : `/${encodeURIComponent(item.slug)}`}">${escapeHtml(item.title)}</a>`,
  ).join('');
  const logo = website.logoUrl
    ? `<img src="${escapeHtml(website.logoUrl)}" alt="${escapeHtml(website.title)}" class="brand-logo">`
    : `<span class="brand-mark" aria-hidden="true">${escapeHtml(website.title.trim().slice(0, 1).toUpperCase())}</span>`;
  const description = page.metaDescription || website.tagline;
  const previewBanner = preview
    ? '<div class="preview-banner">Preview mode · This page is not public until published.</div>'
    : '';
  const canonicalTag = canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(page.metaTitle || page.title)} · ${escapeHtml(website.title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:title" content="${escapeHtml(page.metaTitle || page.title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  ${canonicalTag}
  ${preview ? '<meta name="robots" content="noindex,nofollow">' : ''}
  <style>
    :root { color-scheme: light; --brand: ${escapeHtml(website.accentColor)}; --brand-contrast: ${contrastingTextColor(website.accentColor)}; --ink: #17231f; --muted: #64716c; --paper: #fff; --soft: #f3f6f4; --line: #e2e9e5; }
    * { box-sizing: border-box; }
    body { margin: 0; color: var(--ink); background: var(--paper); font: 16px/1.65 Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
    a { color: var(--brand); text-underline-offset: .2em; }
    a:focus-visible, summary:focus-visible { outline: 3px solid color-mix(in srgb, var(--brand), white 35%); outline-offset: 3px; }
    .site-header { position: sticky; z-index: 3; top: 0; display: flex; min-height: 76px; align-items: center; justify-content: space-between; gap: 2rem; border-bottom: 1px solid var(--line); padding: .8rem max(1.5rem, calc((100% - 1120px) / 2)); background: color-mix(in srgb, white, transparent 4%); backdrop-filter: blur(14px); }
    .brand { display: inline-flex; align-items: center; gap: .75rem; color: var(--ink); font-size: 1rem; font-weight: 720; text-decoration: none; }
    .brand-mark { display: grid; width: 2.4rem; height: 2.4rem; place-items: center; border-radius: 10px; background: var(--brand); color: var(--brand-contrast); font-weight: 700; }
    .brand-logo { max-width: 10rem; max-height: 2.7rem; object-fit: contain; }
    .site-nav { display: flex; align-items: center; justify-content: end; flex-wrap: wrap; gap: .35rem 1.2rem; }
    .site-nav a { color: var(--muted); font-size: .9rem; font-weight: 550; text-decoration: none; }
    .site-nav a:hover { color: var(--brand); }
    .section { padding: clamp(4rem, 8vw, 7rem) 1.5rem; }
    .section-compact { padding-top: 2.8rem; padding-bottom: 2.8rem; }
    .section-inner { width: min(100%, 1120px); margin: 0 auto; }
    .hero { display: grid; min-height: min(680px, 76vh); align-items: center; background: radial-gradient(ellipse at 82% 18%, color-mix(in srgb, var(--brand), white 88%), transparent 48%), linear-gradient(135deg, #fff 45%, #f7faf8); }
    .hero-inner { max-width: 900px; }
    h1 { max-width: 850px; margin: .25rem 0 1.2rem; font-size: clamp(2.8rem, 7vw, 5.6rem); font-weight: 650; letter-spacing: -.065em; line-height: 1.02; }
    h2 { margin: 0 0 1rem; font-size: clamp(1.8rem, 4vw, 3rem); font-weight: 640; letter-spacing: -.05em; line-height: 1.12; }
    h3 { margin: 0 0 .55rem; font-size: 1.15rem; line-height: 1.35; }
    p { margin: .45rem 0 0; }
    .eyebrow { margin: 0 0 .9rem; color: var(--brand); font-size: .76rem; font-weight: 750; letter-spacing: .13em; text-transform: uppercase; }
    .section-copy, .hero .section-copy { max-width: 680px; color: var(--muted); font-size: clamp(1.05rem, 2vw, 1.25rem); white-space: pre-line; }
    .hero-actions { display: flex; flex-wrap: wrap; gap: .8rem; margin-top: 1.8rem; }
    .button { display: inline-flex; min-height: 2.9rem; align-items: center; justify-content: center; border: 1px solid var(--brand); border-radius: 8px; padding: .65rem 1.05rem; background: var(--brand); color: var(--brand-contrast); font-weight: 650; text-decoration: none; }
    .button:hover { filter: brightness(.92); color: var(--brand-contrast); }
    .section-muted { background: var(--soft); }
    .content-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 1rem; margin-top: 2rem; }
    .content-item, .quote-card, .case-card, .price-card, .contact-card { border: 1px solid var(--line); border-radius: 14px; padding: 1.45rem; background: white; }
    .content-item p, .case-card p, .price-card p, .faq-item p { color: var(--muted); white-space: pre-line; }
    .item-meta { margin-top: .8rem; font-size: .85rem; font-weight: 600; }
    .logo-section h2 { color: var(--muted); font-size: .92rem; font-weight: 650; letter-spacing: .02em; text-align: center; }
    .logo-list { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 1rem 3rem; margin: 1.5rem 0 0; padding: 0; color: #64716c; font-size: 1.15rem; font-weight: 720; list-style: none; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1.2rem; margin-top: 2rem; }
    .stat { display: flex; flex-direction: column; border-left: 2px solid var(--brand); padding: .15rem 0 .15rem 1rem; }
    .stat strong { font-size: clamp(2rem, 4vw, 3rem); letter-spacing: -.06em; line-height: 1.1; }
    .stat span { margin-top: .45rem; color: var(--muted); }
    .split-layout, .contact-layout, .faq-layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(2rem, 6vw, 5rem); }
    .split-image { width: 100%; max-height: 430px; border-radius: 16px; object-fit: cover; }
    .quote-card { margin: 0; }
    blockquote { margin: 0; font-size: 1.15rem; font-weight: 570; }
    figcaption { margin-top: 1rem; color: var(--muted); font-size: .88rem; }
    .case-card { min-height: 220px; background: linear-gradient(145deg, white, var(--soft)); }
    .price-card { padding: 1.6rem; }
    .price { color: var(--brand) !important; font-size: 1.35rem; font-weight: 720; }
    .faq-list { border-top: 1px solid var(--line); }
    .faq-item { border-bottom: 1px solid var(--line); padding: 1rem .15rem; }
    .faq-item summary { cursor: pointer; font-weight: 650; }
    .cta-section { background: var(--ink); color: white; }
    .cta-inner { max-width: 850px; text-align: center; }
    .cta-section .eyebrow { color: color-mix(in srgb, var(--brand), white 35%); }
    .cta-section .section-copy { margin-right: auto; margin-left: auto; color: #c4cfca; }
    .cta-section .button { margin-top: 1.5rem; border-color: white; background: white; color: var(--ink); }
    .contact-card { display: flex; min-height: 150px; align-items: center; justify-content: center; }
    .site-footer { border-top: 1px solid var(--line); padding: 2rem 1.5rem; color: var(--muted); font-size: .85rem; text-align: center; }
    .preview-banner { position: sticky; z-index: 4; top: 76px; padding: .65rem 1rem; background: #fff3d3; color: #624500; font-size: .85rem; font-weight: 650; text-align: center; }
    @media (max-width: 720px) { .site-header { position: static; align-items: start; flex-direction: column; gap: .8rem; padding: 1rem 1.25rem; } .site-nav { justify-content: start; gap: .5rem 1rem; } .hero { min-height: auto; padding-top: 5rem; padding-bottom: 5rem; } .split-layout, .contact-layout, .faq-layout { grid-template-columns: 1fr; } .preview-banner { position: static; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; } }
  </style>
</head>
<body>
  ${previewBanner}
  <header class="site-header">
    <a class="brand" href="/">${logo}<span>${escapeHtml(website.title)}</span></a>
    <nav class="site-nav" aria-label="Main navigation">${navigation}</nav>
  </header>
  <main data-website-page="${escapeHtml(page.slug)}">
    ${blocks.map(renderBlock).join('')}
  </main>
  <footer class="site-footer"><p>${escapeHtml(website.title)}${website.tagline ? ` · ${escapeHtml(website.tagline)}` : ''}</p></footer>
</body>
</html>`;
}

export interface FrappeWebsitePage {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  html: string;
  css: string;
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
    ].filter(Boolean).join('\n'),
  };
}
