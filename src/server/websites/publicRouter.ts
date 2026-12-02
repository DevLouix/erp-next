import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { normalizeWebsitePages } from '../../shared/templates.js';
import type { User, Website, WebsitePage } from '../../shared/types.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import { renderWebsitePage } from './renderer.js';

export interface PublicWebsiteRouterDeps {
  uow: UnitOfWork;
  resolveSessionUser?: (req: Request) => Promise<User | null>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function renderStatusHtml(title: string, heading: string, message: string, backHref?: string): string {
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
    a { display: inline-flex; min-height: 44px; align-items: center; padding: 10px 18px; border-radius: 8px; background: #1F5E43; color: #fff; text-decoration: none; font-size: 0.9rem; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
    ${backHref ? `<a href="${escapeHtml(backHref)}">Return to home page</a>` : ''}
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
    } else {
      // Operator-session sandbox mode
      isAuthorizedViewer = true;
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

  const rawSlug = (requestedSlug || '').trim().toLowerCase().replace(/\.html$/, '');
  const slug = rawSlug || 'home';
  let page: WebsitePage | undefined = pages.find((p) => p.slug.toLowerCase() === slug);
  if (!page && (slug === 'home' || slug === 'index')) {
    page = pages.find((p) => p.slug.toLowerCase() === 'home') ?? pages[0];
  }
  if (!page) {
    res
      .status(404)
      .type('text/html; charset=utf-8')
      .send(
        renderStatusHtml(
          `Page Not Found · ${website.title}`,
          'Page not found',
          `The requested page "/${slug}" does not exist on ${website.title}.`,
          basePath || '/',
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

  // 1) Path-based site access: /sites/:slug and /sites/:slug/:pageSlug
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
              '/',
            ),
          );
        return;
      }

      const pageSlug = req.params.pageSlug ? safeDecodeURIComponent(req.params.pageSlug) : 'home';
      const basePath = `/sites/${encodeURIComponent(website.slug)}`;
      await serveWebsitePage(
        req,
        res,
        website,
        pageSlug,
        website.customDomain && isDomainEligible(website.customDomainStatus)
          ? website.customDomain
          : website.hostname,
        basePath,
        deps,
      );
    } catch (err) {
      next(err);
    }
  };

  router.get('/sites/:slug', (req, res, next) => {
    void handlePathRoute(req, res, next);
  });
  router.get('/sites/:slug/:pageSlug', (req, res, next) => {
    void handlePathRoute(req, res, next);
  });

  // 2) Host-header site serving for attached website hostnames, active/configuring custom domains, and active aliases
  router.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (
      req.path.startsWith('/api/') ||
      req.path === '/api' ||
      req.path.startsWith('/auth/') ||
      req.path === '/auth' ||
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
          const safePath =
            req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
              ? req.originalUrl
              : '/';
          res.redirect(301, `https://${canonicalHost}${safePath}`);
          return;
        }

        const isPrimaryCustom =
          Boolean(website.customDomain) &&
          hostMatches(website.customDomain, reqHost) &&
          isDomainEligible(website.customDomainStatus);
        const isDefaultHostname = hostMatches(website.hostname, reqHost);

        if (isPrimaryCustom || isDefaultHostname) {
          const rawSlug = req.path.replace(/^\/+|\/+$/g, '') || 'home';
          const pageSlug = rawSlug.replace(/\.html$/, '');
          await serveWebsitePage(req, res, website, pageSlug, reqHost, '', deps);
          return;
        }
      }

      // Check workspace instances configured with a custom domain
      for (const inst of instances) {
        if (
          hostMatches(inst.customDomain, reqHost) &&
          isDomainEligible(inst.customDomainStatus)
        ) {
          const attachedWeb = websites.find((w) => w.instanceId === inst.id);
          if (attachedWeb) {
            const rawSlug = req.path.replace(/^\/+|\/+$/g, '') || 'home';
            const pageSlug = rawSlug.replace(/\.html$/, '');
            await serveWebsitePage(req, res, attachedWeb, pageSlug, reqHost, '', deps);
            return;
          }

          res
            .status(200)
            .type('text/html; charset=utf-8')
            .send(
              renderStatusHtml(
                inst.companyName,
                `${inst.companyName} is Connected`,
                `Domain "${reqHost}" is linked to your ERPNext workspace. Create and publish an attached website in Website Builder to publish your public storefront.`,
                '/',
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
