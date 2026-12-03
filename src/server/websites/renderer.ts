import sanitizeHtml from 'sanitize-html';
import type { Website, WebsitePage } from '../../shared/types.js';
import {
  renderSharedWebsitePage,
  type RenderWebsiteOptions,
} from '../../shared/siteRenderer.js';

export interface FrappeWebsitePage {
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  html: string;
  css: string;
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

export function renderWebsitePage(
  website: Website,
  page: WebsitePage,
  hostname: string,
  options: Omit<RenderWebsiteOptions, 'sanitizeCustomHtml'> = {},
): string {
  return renderSharedWebsitePage(website, page, hostname, {
    ...options,
    sanitizeCustomHtml: sanitizeCustomMarkup,
  });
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
