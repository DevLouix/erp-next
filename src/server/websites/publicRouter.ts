import express, { type NextFunction, type Request, type Response, Router } from 'express';
import {
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import type { User, Website, WebsitePage } from '../../shared/types.js';
import { AppError } from '../core/errors.js';
import { createRateLimiter } from '../http/rateLimit.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { WebsiteService } from '../services/websiteService.js';
import { renderWebsitePage } from './renderer.js';

export interface PublicWebsiteRouterDeps {
  uow: UnitOfWork;
  resolveSessionUser?: (req: Request) => Promise<User | null>;
  websiteService?: WebsiteService;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value: string): string {
  return escapeHtml(value);
}

function extractRequestHostname(req: Request): string {
  const forwarded = req.get('x-forwarded-host');
  const raw = (forwarded || req.get('host') || '').split(',')[0]?.trim().toLowerCase() ?? '';
  return raw.replace(/:\d+$/, '');
}

function hostMatches(configuredDomain: string | null | undefined, requestHost: string): boolean {
  if (!configuredDomain) return false;
  const conf = configuredDomain.trim().toLowerCase().replace(/:\d+$/, '');
  const req = requestHost.trim().toLowerCase().replace(/:\d+$/, '');
  if (conf === req) return true;
  if (`www.${conf}` === req || conf === `www.${req}`) return true;
  return false;
}

function isDomainEligible(status: string | null | undefined): boolean {
  return ['active', 'configuring', 'verified'].includes(status ?? '');
}

function renderStatusHtml(
  title: string,
  heading: string,
  message: string,
  actions: Array<{ label: string; href: string; secondary?: boolean }> = [],
): string {
  const actionButtons = actions
    .map(
      (a) =>
        `<a class="btn ${a.secondary ? 'btn-secondary' : 'btn-primary'}" href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: #17231f; background: #f8faf9; display: grid; min-height: 100vh; place-items: center; padding: 16px; box-sizing: border-box; }
    .card { width: 100%; max-width: 520px; background: #fff; border: 1px solid #dce4e1; border-radius: 16px; padding: 24px; box-sizing: border-box; box-shadow: 0 4px 20px rgba(0,0,0,.04); overflow-wrap: anywhere; }
    h1 { margin: 0 0 12px; font-size: 1.4rem; letter-spacing: -.02em; }
    p { margin: 0 0 20px; color: #51615c; line-height: 1.6; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .btn { display: inline-flex; min-height: 44px; align-items: center; justify-content: center; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-size: 0.9rem; font-weight: 600; }
    .btn-primary { background: #1F5E43; color: #fff; }
    .btn-secondary { background: #fff; color: #17231f; border: 1px solid #dce4e1; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
    ${actionButtons ? `<div class="actions">${actionButtons}</div>` : ''}
  </div>
</body>
</html>`;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function matchWebsiteRedirect(
  website: Website,
  relativePath: string,
  rawQuery = '',
  basePath = '',
): { statusCode: 301 | 302; location: string } | null {
  const rules = normalizeWebsiteRedirects(website.redirects).filter((r) => r.enabled);
  if (rules.length === 0) return null;

  const trimmed = relativePath.replace(/^\/+|\/+$/g, '');
  const origPath = trimmed ? `/${trimmed}` : '/';
  const normPath = origPath.toLowerCase();
  if (normPath === '/' || normPath.startsWith('/api') || normPath.startsWith('/auth')) {
    return null;
  }

  let matchedTarget: string | null = null;
  let matchedRule: (typeof rules)[number] | null = null;

  for (const rule of rules) {
    if (!rule.sourcePath.includes('*')) {
      if (rule.sourcePath === normPath) {
        matchedTarget = rule.targetUrl;
        matchedRule = rule;
        break;
      }
      continue;
    }
    const prefix = rule.sourcePath.slice(0, -1); // ends with /
    const barePrefix = prefix.slice(0, -1);
    if (normPath === barePrefix || normPath.startsWith(prefix)) {
      const suffix = normPath === barePrefix ? '' : origPath.slice(prefix.length);
      if (rule.targetUrl.includes('$1')) {
        matchedTarget = rule.targetUrl.replace(/\$1/g, suffix);
      } else if (suffix) {
        const sep = rule.targetUrl.endsWith('/') ? '' : '/';
        matchedTarget = `${rule.targetUrl}${sep}${suffix}`;
      } else {
        matchedTarget = rule.targetUrl;
      }
      matchedRule = rule;
      break;
    }
  }

  if (!matchedTarget || !matchedRule) return null;

  // Prevent unsafe protocol/scheme-relative open redirects and header splitting
  let location = matchedTarget.trim().replace(/[\r\n]/g, '');
  if (location.startsWith('//')) return null;
  if (!location.startsWith('/') && !/^https?:\/\//i.test(location)) {
    return null;
  }

  if (basePath && location.startsWith('/') && !location.startsWith(`${basePath}/`) && location !== basePath) {
    location = location === '/' ? basePath : `${basePath}${location}`;
  }

  if (matchedRule.preserveQuery && rawQuery) {
    const cleanQ = (rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery).replace(/[\r\n]/g, '');
    if (cleanQ) {
      location += location.includes('?') ? `&${cleanQ}` : `?${cleanQ}`;
    }
  }

  return { statusCode: matchedRule.statusCode, location };
}

function serveRobotsTxt(
  website: Website,
  canonicalOrigin: string,
  basePath: string,
  res: Response,
): void {
  const settings = normalizeWebsiteSiteSettings(
    website.siteSettings,
    website.title,
    website.tagline,
  );
  const body = settings.searchEngineIndexing
    ? `User-agent: *\nAllow: /\nSitemap: ${canonicalOrigin}${basePath}/sitemap.xml\n`
    : `User-agent: *\nDisallow: /\n`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(body);
}

function serveSitemapXml(
  website: Website,
  canonicalOrigin: string,
  basePath: string,
  res: Response,
): void {
  const pages = normalizeWebsitePages(website.pages);
  const settings = normalizeWebsiteSiteSettings(
    website.siteSettings,
    website.title,
    website.tagline,
  );
  const homeSlug = resolveHomePageSlug(pages, settings.homePageSlug);
  const lastmod = website.updatedAt.slice(0, 10);
  const urls = pages
    .map((p) => {
      const pathPart = p.slug === homeSlug ? basePath || '/' : `${basePath}/${encodeURIComponent(p.slug)}`;
      return `  <url><loc>${escapeXml(`${canonicalOrigin}${pathPart}`)}</loc><lastmod>${escapeXml(lastmod)}</lastmod></url>`;
    })
    .join('\n');

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`,
  );
}

async function handleInquirySubmission(
  website: Website,
  req: Request,
  res: Response,
  deps: PublicWebsiteRouterDeps,
): Promise<void> {
  if (!deps.websiteService) {
    res.status(503).json({ error: { code: 'UNAVAILABLE', message: 'Inquiry handler unavailable' } });
    return;
  }
  try {
    const result = await deps.websiteService.submitPublicInquiry(website.id, req.body ?? {});
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors },
      });
      return;
    }
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: err instanceof Error ? err.message : 'Invalid inquiry submission',
      },
    });
  }
}

async function serveWebsitePage(
  req: Request,
  res: Response,
  website: Website,
  requestedSlug: string,
  hostname: string,
  basePath: string,
  deps: PublicWebsiteRouterDeps,
): Promise<void> {
  const pages = normalizeWebsitePages(website.pages);
  if (pages.length === 0) {
    res
      .status(404)
      .type('text/html; charset=utf-8')
      .send(
        renderStatusHtml(
          website.title,
          `${website.title} has no pages yet`,
          'Add at least one page in the Website Builder and publish the site.',
        ),
      );
    return;
  }

  let isAuthorizedViewer = false;
  if (website.status !== 'published') {
    if (deps.resolveSessionUser) {
      const user = await deps.resolveSessionUser(req).catch(() => null);
      if (user && !user.disabled) {
        if (user.role === 'admin') {
          isAuthorizedViewer = true;
        } else {
          const inst = await deps.uow.instances.findById(website.instanceId);
          isAuthorizedViewer = Boolean(inst && inst.ownerUserId === user.id);
        }
      }
    }

    if (!isAuthorizedViewer) {
      res
        .status(200)
        .type('text/html; charset=utf-8')
        .send(
          renderStatusHtml(
            `${website.title} · Coming Soon`,
            `${website.title} is not published yet`,
            'This website is currently in draft mode. Publish it from the workspace Website Builder to make it live.',
          ),
        );
      return;
    }
  }

  const settings = normalizeWebsiteSiteSettings(
    website.siteSettings,
    website.title,
    website.tagline,
  );
  const homeSlug = resolveHomePageSlug(pages, settings.homePageSlug);
  const rawSlug = (requestedSlug || '').trim().toLowerCase().replace(/\.html$/, '');
  const isRootRequest = !rawSlug || rawSlug === 'index';
  const targetSlug = isRootRequest ? homeSlug : rawSlug;

  let page: WebsitePage | undefined = pages.find((p) => p.slug.toLowerCase() === targetSlug);
  if (!page && (targetSlug === 'home' || isRootRequest)) {
    page = pages.find((p) => p.slug.toLowerCase() === homeSlug) ?? pages[0];
  }

  if (!page) {
    res
      .status(404)
      .type('text/html; charset=utf-8')
      .send(
        renderStatusHtml(
          `Page Not Found · ${website.title}`,
          'Page not found',
          `The requested page "/${targetSlug}" does not exist on ${website.title}.`,
          [{ label: 'Return to home page', href: basePath || '/' }],
        ),
      );
    return;
  }

  const html = renderWebsitePage(website, page, hostname, {
    preview: website.status !== 'published',
    basePath,
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', website.status === 'published' ? 'public, max-age=60' : 'no-store');
  res.send(html);
}

export function createPublicWebsiteRouter(deps: PublicWebsiteRouterDeps): Router {
  const router = Router();
  const bodyParsers = [
    express.json({ limit: '64kb' }),
    express.urlencoded({ extended: false }),
  ];
  const inquiryRateLimiter = createRateLimiter({
    name: 'public-site-inquiry',
    windowMs: 10 * 60_000,
    max: 10,
    message: 'Too many inquiries submitted from this address. Please try again shortly.',
  });
  const publicPageRateLimiter = createRateLimiter({
    name: 'public-site-pages',
    windowMs: 60_000,
    max: 240,
    skip: (req) =>
      req.path === '/health' ||
      req.path.startsWith('/api/') ||
      req.path.startsWith('/auth/') ||
      req.path.startsWith('/assets/'),
  });

  // 1) SEO & Inquiry endpoints under /sites/:slug
  router.get('/sites/:slug/robots.txt', (req, res, next) => {
    void (async () => {
      const slugOrId = safeDecodeURIComponent(req.params.slug ?? '').trim();
      const allWebsites = await deps.uow.websites.listAll();
      const website = allWebsites.find((w) => w.slug === slugOrId || w.id === slugOrId) ?? null;
      if (!website) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      const canonicalHost =
        website.customDomain && isDomainEligible(website.customDomainStatus)
          ? website.customDomain
          : website.hostname;
      serveRobotsTxt(
        website,
        `https://${canonicalHost}`,
        `/sites/${encodeURIComponent(website.slug)}`,
        res,
      );
    })().catch(next);
  });

  router.get('/sites/:slug/sitemap.xml', (req, res, next) => {
    void (async () => {
      const slugOrId = safeDecodeURIComponent(req.params.slug ?? '').trim();
      const allWebsites = await deps.uow.websites.listAll();
      const website = allWebsites.find((w) => w.slug === slugOrId || w.id === slugOrId) ?? null;
      if (!website) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      const canonicalHost =
        website.customDomain && isDomainEligible(website.customDomainStatus)
          ? website.customDomain
          : website.hostname;
      serveSitemapXml(
        website,
        `https://${canonicalHost}`,
        `/sites/${encodeURIComponent(website.slug)}`,
        res,
      );
    })().catch(next);
  });

  router.post('/sites/:slug/inquiry', inquiryRateLimiter, ...bodyParsers, (req, res, next) => {
    void (async () => {
      const slugOrId = safeDecodeURIComponent(req.params.slug ?? '').trim();
      const allWebsites = await deps.uow.websites.listAll();
      const website = allWebsites.find((w) => w.slug === slugOrId || w.id === slugOrId) ?? null;
      if (!website) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Website not found' } });
        return;
      }
      await handleInquirySubmission(website, req, res, deps);
    })().catch(next);
  });

  // 2) Path-based site access: /sites/:slug and /sites/:slug/*
  const handlePathRoute = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const slugOrId = safeDecodeURIComponent(req.params.slug ?? '').trim();
      if (!slugOrId) {
        next();
        return;
      }
      const allWebsites = await deps.uow.websites.listAll();
      const website =
        allWebsites.find((w) => w.slug === slugOrId || w.id === slugOrId) ?? null;
      if (!website) {
        res
          .status(404)
          .type('text/html; charset=utf-8')
          .send(
            renderStatusHtml(
              'Website Not Found',
              'Attached website not found',
              `No website matched "${slugOrId}". Open your workspace in the ERPNext Control Plane to attach or publish a website.`,
              [{ label: 'Return to home page', href: '/' }],
            ),
          );
        return;
      }

      const rawSubPath = req.params[0] ? safeDecodeURIComponent(req.params[0]) : '';
      const basePath = `/sites/${encodeURIComponent(website.slug)}`;
      const queryIdx = req.originalUrl.indexOf('?');
      const rawQuery = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';

      const redirectMatch = matchWebsiteRedirect(website, `/${rawSubPath}`, rawQuery, basePath);
      if (redirectMatch) {
        res.redirect(redirectMatch.statusCode, redirectMatch.location);
        return;
      }

      const canonicalHost =
        website.customDomain && isDomainEligible(website.customDomainStatus)
          ? website.customDomain
          : website.hostname;

      await serveWebsitePage(req, res, website, rawSubPath, canonicalHost, basePath, deps);
    } catch (err) {
      next(err);
    }
  };

  router.get(['/sites/:slug', '/sites/:slug/*'], publicPageRateLimiter, (req, res, next) => {
    void handlePathRoute(req, res, next);
  });

  // 3) Host-header inquiry POST for custom website domains
  router.post('/inquiry', inquiryRateLimiter, ...bodyParsers, (req, res, next) => {
    const reqHost = extractRequestHostname(req);
    if (!reqHost) {
      next();
      return;
    }
    void (async () => {
      const websites = await deps.uow.websites.listAll();
      const matched = websites.find(
        (w) =>
          hostMatches(w.hostname, reqHost) ||
          (Boolean(w.customDomain) &&
            hostMatches(w.customDomain, reqHost) &&
            isDomainEligible(w.customDomainStatus)),
      );
      if (!matched) {
        next();
        return;
      }
      await handleInquirySubmission(matched, req, res, deps);
    })().catch(next);
  });

  // 4) Host-header site serving strictly separating ERP Admin hostnames from Public Website hostnames
  router.use(publicPageRateLimiter, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (
      req.path === '/health' ||
      req.path.startsWith('/api/') ||
      req.path === '/api' ||
      req.path.startsWith('/auth/') ||
      req.path === '/auth' ||
      req.path.startsWith('/media/') ||
      req.path.startsWith('/assets/') ||
      req.path.startsWith('/sites/') ||
      req.path.startsWith('/@') ||
      req.path.startsWith('/node_modules/')
    ) {
      next();
      return;
    }

    const reqHost = extractRequestHostname(req);
    if (!reqHost) {
      next();
      return;
    }

    void (async () => {
      const [websites, instances] = await Promise.all([
        deps.uow.websites.listAll(),
        deps.uow.instances.listAll(),
      ]);

      // Website hostnames, primary custom domains, and aliases ONLY
      for (const website of websites) {
        const aliases = Array.isArray(website.domainAliases) ? website.domainAliases : [];
        const matchedAlias = aliases.find(
          (a) => hostMatches(a.domain, reqHost) && isDomainEligible(a.status),
        );
        if (matchedAlias) {
          const canonicalHost =
            website.customDomain && isDomainEligible(website.customDomainStatus)
              ? website.customDomain
              : website.hostname;
          const safePath = (
            req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
              ? req.originalUrl
              : '/'
          ).replace(/[\r\n]/g, '');
          res.redirect(301, `https://${canonicalHost}${safePath}`);
          return;
        }

        const isPrimaryCustom =
          Boolean(website.customDomain) &&
          hostMatches(website.customDomain, reqHost) &&
          isDomainEligible(website.customDomainStatus);
        const isDefaultHostname = hostMatches(website.hostname, reqHost);

        if (isPrimaryCustom || isDefaultHostname) {
          if (req.path === '/robots.txt') {
            serveRobotsTxt(website, `https://${reqHost}`, '', res);
            return;
          }
          if (req.path === '/sitemap.xml') {
            serveSitemapXml(website, `https://${reqHost}`, '', res);
            return;
          }

          const queryIdx = req.originalUrl.indexOf('?');
          const rawQuery = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';

          const redirectMatch = matchWebsiteRedirect(website, req.path, rawQuery, '');
          if (redirectMatch) {
            res.redirect(redirectMatch.statusCode, redirectMatch.location);
            return;
          }

          const siteSettings = normalizeWebsiteSiteSettings(
            website.siteSettings,
            website.title,
            website.tagline,
          );
          if (req.path.length > 1) {
            if (siteSettings.trailingSlashMode === 'strip' && req.path.endsWith('/')) {
              const stripped = req.path.replace(/\/+$/, '') || '/';
              res.redirect(301, `${stripped}${rawQuery}`);
              return;
            }
            if (
              siteSettings.trailingSlashMode === 'append' &&
              !req.path.endsWith('/') &&
              !/\.[a-z0-9]{1,8}$/i.test(req.path)
            ) {
              res.redirect(301, `${req.path}/${rawQuery}`);
              return;
            }
          }

          const rawSlug = req.path.replace(/^\/+|\/+$/g, '');
          const pageSlug = rawSlug.replace(/\.html$/, '');
          await serveWebsitePage(req, res, website, pageSlug, reqHost, '', deps);
          return;
        }
      }

      // ERP Admin instance domains remain strictly dedicated to ERPNext Admin Desk (/app)
      for (const inst of instances) {
        const matchesErpCustom =
          Boolean(inst.customDomain) &&
          hostMatches(inst.customDomain, reqHost) &&
          isDomainEligible(inst.customDomainStatus);
        const matchesErpDefault = hostMatches(inst.hostname, reqHost);
        if (matchesErpCustom || matchesErpDefault) {
          const attachedWeb = websites.find((w) => w.instanceId === inst.id);
          const actions: Array<{ label: string; href: string; secondary?: boolean }> = [
            { label: 'Open ERPNext Admin (/app)', href: '/app' },
          ];
          if (attachedWeb) {
            const webHref =
              attachedWeb.customDomain && isDomainEligible(attachedWeb.customDomainStatus)
                ? `https://${attachedWeb.customDomain}`
                : `/sites/${encodeURIComponent(attachedWeb.slug)}`;
            actions.push({ label: 'Open Public Website', href: webHref, secondary: true });
          }
          res
            .status(200)
            .type('text/html; charset=utf-8')
            .send(
              renderStatusHtml(
                `${inst.companyName} · ERPNext Admin`,
                `${inst.companyName} Admin Workspace`,
                `Domain "${reqHost}" routes strictly to the ERPNext Admin Desk, isolated from your public website storefront.`,
                actions,
              ),
            );
          return;
        }
      }

      next();
    })().catch(next);
  });

  return router;
}
