import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import express from 'express';
import { DomainEventBus } from '../src/server/core/eventBus.js';
import { createApiRouter } from '../src/server/http/apiRouter.js';
import { ProvisioningWorker } from '../src/server/provisioning/worker.js';
import { MemoryUnitOfWork } from '../src/server/repositories/memoryUnitOfWork.js';
import { AdminService } from '../src/server/services/adminService.js';
import { BackupService } from '../src/server/services/backupService.js';
import { InstanceService } from '../src/server/services/instanceService.js';
import { StorageService } from '../src/server/services/storageService.js';
import { WebhookService } from '../src/server/services/webhookService.js';
import { WebsiteService } from '../src/server/services/websiteService.js';
import { renderSharedWebsitePage } from '../src/shared/siteRenderer.js';
import { defaultWebsiteSiteSettings } from '../src/shared/templates.js';
import type { Website } from '../src/shared/types.js';

function makeSampleWebsite(overrides?: Partial<Website>): Website {
  const baseSettings = defaultWebsiteSiteSettings('Acme Global <Ltd>', 'Unified Operations');
  return {
    id: 'web_test_1',
    instanceId: 'inst_test_1',
    siteName: 'acme-web.erpsite.devlouix.com',
    hostname: 'acme-web.erpsite.devlouix.com',
    slug: 'acme-site',
    templateId: 'corporate-saas',
    title: 'Acme Global',
    tagline: 'Unified Operations',
    accentColor: '#0D9488',
    logoUrl: '/media/fil_logo/logo.png',
    status: 'published',
    version: 3,
    customDomain: null,
    customDomainStatus: 'none',
    customDomainTxtRecord: null,
    customDomainVerifiedAt: null,
    domainAliases: [],
    redirects: [],
    pages: [
      {
        id: 'pg_home',
        slug: 'home',
        title: 'Home',
        metaTitle: 'Acme Home',
        metaDescription: 'Main landing page',
        blocks: [
          {
            id: 'blk_hero_1',
            type: 'hero',
            anchorId: 'hero-section',
            padding: 'spacious',
            eyebrow: 'Enterprise Core',
            headline: 'Run every site cleanly',
            body: 'Visible block copy',
            ctaLabel: 'Get Started',
            ctaHref: '/contact',
            secondaryCtaLabel: 'Explore',
            secondaryCtaHref: '#solutions',
            imageUrl: '',
            variant: 'split-right',
            surface: 'default',
            items: [],
          } as any,
          {
            id: 'blk_hidden_1',
            type: 'cta',
            hidden: true,
            padding: 'compact',
            heading: 'SECRET_DRAFT_HEADLINE_SHOULD_NOT_LEAK',
            body: 'Internal draft promotion',
            ctaLabel: '',
            ctaHref: '',
            items: [],
          },
          {
            id: 'blk_cta_2',
            type: 'cta',
            anchorId: 'bad! <script>',
            padding: 'compact',
            heading: 'Compact Band',
            body: 'Unsafe anchor should be stripped',
            ctaLabel: 'Go',
            ctaHref: '/contact',
            items: [],
          },
        ],
      },
      {
        id: 'pg_secret',
        slug: 'landing-promo',
        title: 'Hidden Nav Promo',
        metaTitle: 'Promo',
        metaDescription: 'Standalone landing',
        hideInNav: true,
        hideHeader: true,
        hideFooter: true,
        hideAnnouncement: true,
        hidePreFooter: true,
        blocks: [
          {
            id: 'blk_promo_1',
            type: 'hero',
            heading: 'Focused Campaign Page',
            body: 'No header or footer chrome',
            ctaLabel: 'Book Demo',
            ctaHref: '/contact',
            variant: 'centered',
            items: [],
          },
        ],
      },
      {
        id: 'pg_contact',
        slug: 'contact',
        title: 'Contact Us',
        metaTitle: 'Contact',
        metaDescription: 'Reach us',
        blocks: [],
      },
    ],
    siteSettings: {
      ...baseSettings,
      announcementEnabled: true,
      announcementText: 'Q4 Launch <script>alert(1)</script>',
      announcementHref: '/landing-promo',
      showHeader: true,
      headerStyle: 'sticky',
      headerLayout: 'centered',
      headerShowLogo: true,
      headerShowTitle: true,
      headerNavMode: 'pages-and-custom',
      headerCtaLabel: 'Start <img src=x onerror=alert(1)>',
      headerCtaHref: '/contact',
      headerSecondaryCtaLabel: 'Login',
      headerSecondaryCtaHref: 'https://portal.example.com',
      customNavLinks: [{ label: 'Docs', href: 'https://docs.example.com', external: true }],
      preFooterEnabled: true,
      preFooterEyebrow: 'READY NOW',
      preFooterHeading: 'Scale <script>x</script> Today',
      preFooterBody: 'Deploy multi-entity ERP in minutes.',
      preFooterCtaLabel: 'Book Call',
      preFooterCtaHref: '/contact',
      preFooterSecondaryCtaLabel: 'Read Docs',
      preFooterSecondaryCtaHref: 'https://docs.example.com',
      preFooterSurface: 'contrast',
      showFooter: true,
      footerLayout: 'columns',
      footerDescription: 'Enterprise infrastructure built for speed.',
      footerText: '© 2026 Acme Global',
      footerColumns: [
        {
          heading: 'Platform <script>',
          links: [
            { label: 'Home', href: '/home', external: false },
            { label: 'Status', href: 'https://status.example.com', external: true },
          ],
        },
      ],
      footerLinks: [{ label: 'Privacy Policy', href: '/privacy', external: false }],
      footerSocialLinks: [
        { platform: 'linkedin', label: 'LinkedIn', url: 'https://linkedin.com/company/acme' },
      ],
      footerShowNewsletter: true,
      showBackToTop: true,
      cookieBannerEnabled: true,
      cookieBannerText: 'We use essential cookies <script>bad()</script>',
      schemaOrgJsonLd: true,
    },
    lastSyncedAt: null,
    lastPublishedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

// Normalize hero heading property for sample helper
describe('Shared Website Renderer — Hide/Show, Globals, Anchors, Spacing & XSS Safety', () => {
  it('omits hidden blocks on live render while surfacing preview markers when includeHiddenBlocks=true', () => {
    const site = makeSampleWebsite();
    (site.pages[0]!.blocks[0] as any).heading = 'Run every site cleanly';
    const home = site.pages[0]!;

    const liveHtml = renderSharedWebsitePage(site, home, site.hostname);
    assert.ok(liveHtml.includes('Run every site cleanly'));
    assert.ok(!liveHtml.includes('SECRET_DRAFT_HEADLINE_SHOULD_NOT_LEAK'));
    assert.ok(!liveHtml.includes('data-hidden-block="true"'));

    const studioHtml = renderSharedWebsitePage(site, home, site.hostname, {
      preview: true,
      includeHiddenBlocks: true,
      previewPageSwitchLinks: true,
    });
    assert.ok(studioHtml.includes('SECRET_DRAFT_HEADLINE_SHOULD_NOT_LEAK'));
    assert.ok(studioHtml.includes('data-hidden-block="true"'));
  });

  it('renders site-wide Globals, multi-column footer, social links, mobile nav toggle, sanitized anchorIds, and escapes malicious payloads', () => {
    const site = makeSampleWebsite({ title: 'Acme </script><script>alert(9)</script>' });
    (site.pages[0]!.blocks[0] as any).heading = 'Run every site cleanly';
    const home = site.pages[0]!;
    const html = renderSharedWebsitePage(site, home, site.hostname);

    assert.ok(html.includes('site-header-centered'));
    assert.ok(html.includes('data-mobile-nav-toggle="true"'));
    assert.ok(html.includes('brand-logo'));
    assert.ok(html.includes('https://portal.example.com'));

    const headerMatch = html.match(/<header[\s\S]*?<\/header>/);
    assert.ok(headerMatch);
    assert.ok(!headerMatch[0].includes('Hidden Nav Promo'));
    assert.ok(headerMatch[0].includes('Contact Us'));
    assert.ok(headerMatch[0].includes('Docs'));

    // Valid anchorId rendered; unsafe anchorId rejected; compact & spacious spacing rendered
    assert.ok(html.includes('id="hero-section"'));
    assert.ok(!html.includes('id="bad!'));
    assert.ok(html.includes('section-spacious'));
    assert.ok(html.includes('section-compact'));

    assert.ok(html.includes('class="section pre-footer'));
    assert.ok(html.includes('site-footer-columns'));
    assert.ok(html.includes('Enterprise infrastructure built for speed.'));
    assert.ok(html.includes('https://linkedin.com/company/acme'));
    assert.ok(html.includes('class="footer-newsletter"'));

    assert.ok(html.includes('<div id="top"></div>'));
    assert.ok(html.includes('class="back-to-top"'));
    assert.ok(html.includes('data-cookie-banner="true"'));

    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(!html.includes('<script>alert(9)</script>'));
    assert.ok(!html.includes('<script>bad()</script>'));
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    assert.ok(html.includes('type="application/ld+json"'));
    assert.ok(html.includes('\\u003c/script>'));
  });

  it('enforces global showHeader/showFooter and per-page hideHeader/hideFooter/hideAnnouncement/hidePreFooter overrides', () => {
    const site = makeSampleWebsite();
    const standalonePromo = site.pages[1]!;

    const promoHtml = renderSharedWebsitePage(site, standalonePromo, site.hostname);
    assert.ok(!promoHtml.includes('class="announcement-bar"'));
    assert.ok(!promoHtml.includes('<header class="site-header'));
    assert.ok(!promoHtml.includes('class="section pre-footer'));
    assert.ok(!promoHtml.includes('<footer class="site-footer'));
    assert.ok(promoHtml.includes('Focused Campaign Page'));

    const noChromeSite = makeSampleWebsite({
      siteSettings: {
        ...makeSampleWebsite().siteSettings,
        showHeader: false,
        showFooter: false,
        preFooterEnabled: false,
        announcementEnabled: false,
      },
    });
    const homeNoChrome = renderSharedWebsitePage(noChromeSite, noChromeSite.pages[0]!, noChromeSite.hostname);
    assert.ok(!homeNoChrome.includes('<header class="site-header'));
    assert.ok(!homeNoChrome.includes('<footer class="site-footer'));
    assert.ok(!homeNoChrome.includes('class="announcement-bar"'));
    assert.ok(!homeNoChrome.includes('class="section pre-footer'));
  });

  it('respects headerNavMode custom-only vs pages-only', () => {
    const base = makeSampleWebsite();
    const customOnlySite = makeSampleWebsite({
      siteSettings: { ...base.siteSettings, headerNavMode: 'custom-only' },
    });
    const customOnlyHeader =
      renderSharedWebsitePage(
        customOnlySite,
        customOnlySite.pages[0]!,
        customOnlySite.hostname,
      ).match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    assert.ok(customOnlyHeader.includes('Docs'));
    assert.ok(!customOnlyHeader.includes('Contact Us'));

    const pagesOnlySite = makeSampleWebsite({
      siteSettings: { ...base.siteSettings, headerNavMode: 'pages-only' },
    });
    const pagesOnlyHeader =
      renderSharedWebsitePage(
        pagesOnlySite,
        pagesOnlySite.pages[0]!,
        pagesOnlySite.hostname,
      ).match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    assert.ok(!pagesOnlyHeader.includes('Docs'));
    assert.ok(pagesOnlyHeader.includes('Contact Us'));
  });
});

describe('Per-Scope Exports, Frappe Import Docs, Cross-Instance Reuse & RBAC Isolation', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'erp-export-reuse-'));
  const storageRoot = join(tempRoot, 'vault');
  const benchPath = join(tempRoot, 'frappe-bench');
  const encryptionKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const uow = new MemoryUnitOfWork('erpsite.devlouix.com', encryptionKey);
  const eventBus = new DomainEventBus();
  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: 'erpsite.devlouix.com',
    encryptionKey,
    maxAttempts: 3,
    verifyDns: false,
  });
  const websiteService = new WebsiteService(uow, instanceService, eventBus, {
    baseDomain: 'erpsite.devlouix.com',
    maxAttempts: 3,
    verifyDns: false,
  });
  const backupService = new BackupService(uow, instanceService, eventBus, {
    encryptionKey,
    baseDomain: 'erpsite.devlouix.com',
    maxAttempts: 3,
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  const webhookService = new WebhookService(uow, eventBus);
  const storageService = new StorageService(uow, instanceService, eventBus, {
    encryptionKey,
    storageRoot,
    benchPath,
    maxFileBytes: 5 * 1024 * 1024,
    publicBaseUrl: 'http://127.0.0.1',
    provisioningMode: 'simulated',
  });
  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey,
    lockTimeoutMs: 60_000,
    pollIntervalMs: 60_000,
  });

  const { user: ownerA } = await uow.users.upsertFromImport({
    id: 'usr_owner_a',
    oauthSubject: 'owner-a-sub',
    email: 'ownera@example.com',
    name: 'Owner A',
    role: 'user',
    disabled: false,
  });
  const { user: ownerB } = await uow.users.upsertFromImport({
    id: 'usr_owner_b',
    oauthSubject: 'owner-b-sub',
    email: 'ownerb@example.com',
    name: 'Owner B',
    role: 'user',
    disabled: false,
  });

  const instA1 = await instanceService.create(ownerA, 'Alpha ERP One', 'super-secret-erp-pass-1', null);
  const instA2 = await instanceService.create(ownerA, 'Alpha ERP Two', 'super-secret-erp-pass-2', null);
  const instB1 = await instanceService.create(ownerB, 'Beta ERP One', 'super-secret-erp-pass-b', null);

  await uow.instances.update(instA1.id, { status: 'ready' });
  await uow.instances.update(instA2.id, { status: 'ready' });
  await uow.instances.update(instB1.id, { status: 'ready' });

  const siteA1 = await websiteService.create(ownerA, instA1.id, 'corporate-saas');
  const siteA2 = await websiteService.create(ownerA, instA2.id, 'editorial-minimal');
  await websiteService.create(ownerB, instB1.id, 'corporate-saas');

  await mkdir(join(benchPath, 'sites', instA2.siteName, 'public', 'files'), { recursive: true });

  const app = express();
  app.use(
    '/api',
    createApiRouter({
      uow,
      eventBus,
      worker,
      instanceService,
      websiteService,
      backupService,
      adminService,
      webhookService,
      storageService,
      maxUploadBytes: 5 * 1024 * 1024,
      baseDomain: 'erpsite.devlouix.com',
      publicBaseUrl: 'http://127.0.0.1',
      encryptionKey,
    }),
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('exports Frappe Web Page & Website Settings docs honoring Globals and hidden items', async () => {
    const updated = await websiteService.updateSettings(
      ownerA,
      siteA1.id,
      {
        title: 'Alpha Portable Brand',
        tagline: 'Multi-region Ops',
        accentColor: '#0D9488',
        logoUrl: '',
        siteSettings: {
          ...siteA1.siteSettings,
          showHeader: true,
          showFooter: true,
          footerLayout: 'columns',
          footerColumns: [
            {
              heading: 'Company',
              links: [{ label: 'Security', href: 'https://sec.example.com', external: true }],
            },
          ],
          customNavLinks: [{ label: 'Docs', href: 'https://docs.example.com', external: true }],
        },
      },
      siteA1.version,
    );
    const nextPages = structuredClone(updated.pages);
    nextPages[0]!.blocks[0] = {
      ...nextPages[0]!.blocks[0]!,
      hidden: true,
      heading: 'HIDDEN_FROM_FRAPPE_EXPORT',
    };
    await websiteService.updatePages(
      ownerA,
      siteA1.id,
      [
        ...nextPages,
        {
          id: 'pg_hidden_nav',
          slug: 'campaign-secret',
          title: 'Campaign Hidden Nav',
          metaTitle: 'Campaign',
          metaDescription: 'Standalone',
          hideInNav: true,
          blocks: [],
        },
      ],
      updated.version,
    );

    const frappeRes = await fetch(`${baseUrl}/api/exports/website/${siteA1.id}?format=frappe`, {
      headers: { 'x-operator-user-id': ownerA.id },
    });
    assert.equal(frappeRes.status, 200);
    const frappeBundle = (await frappeRes.json()) as any;
    assert.equal(frappeBundle.format, 'frappe-import-doc');

    const homeDoc = frappeBundle.docs.find((d: any) => d.doctype === 'Web Page' && d.route === 'home');
    assert.ok(homeDoc);
    assert.ok(!homeDoc.main_section_html.includes('HIDDEN_FROM_FRAPPE_EXPORT'));

    const settingsDoc = frappeBundle.docs.find((d: any) => d.doctype === 'Website Settings');
    assert.ok(settingsDoc);
    assert.equal(settingsDoc.app_name, 'Alpha Portable Brand');
    assert.ok(Array.isArray(settingsDoc.top_bar_items));
    assert.ok(!settingsDoc.top_bar_items.some((i: any) => i.label === 'Campaign Hidden Nav'));
    assert.ok(settingsDoc.top_bar_items.some((i: any) => i.label === 'Docs' && i.open_in_new_tab === 1));
    assert.ok(Array.isArray(settingsDoc.footer_items));
    assert.ok(
      settingsDoc.footer_items.some(
        (i: any) => i.label === 'Security' && i.parent_label === 'Company' && i.open_in_new_tab === 1,
      ),
    );
  });

  it('allows per-scope export & cross-instance import/copy reuse for ownerA while blocking cross-tenant ownerB', async () => {
    const wsExportRes = await fetch(`${baseUrl}/api/exports/workspace/${instA1.id}`, {
      headers: { 'x-operator-user-id': ownerA.id },
    });
    assert.equal(wsExportRes.status, 200);
    const wsText = await wsExportRes.text();
    assert.ok(!wsText.includes('super-secret-erp-pass'));
    assert.ok(!wsText.includes('adminPasswordCiphertext'));
    const wsBundle = JSON.parse(wsText);
    assert.equal(wsBundle.scope, 'workspace');
    assert.equal(wsBundle.workspace.companyName, 'Alpha ERP One');

    const importRes = await fetch(`${baseUrl}/api/websites/${siteA2.id}/import`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-operator-user-id': ownerA.id,
      },
      body: JSON.stringify({
        expectedVersion: siteA2.version,
        mode: 'replace-all',
        bundle: wsBundle,
      }),
    });
    assert.equal(importRes.status, 200);
    const { website: importedSite } = (await importRes.json()) as { website: Website };
    assert.equal(importedSite.id, siteA2.id);
    assert.equal(importedSite.hostname, siteA2.hostname);
    assert.equal(importedSite.title, 'Alpha Portable Brand');
    assert.equal(importedSite.siteSettings.footerLayout, 'columns');
    assert.ok(importedSite.pages.some((p) => p.slug === 'campaign-secret' && p.hideInNav === true));

    const upRes = await fetch(`${baseUrl}/api/storage/upload`, {
      method: 'POST',
      headers: {
        'x-file-name': 'brand-kit.txt',
        'x-storage-scope': 'workspace',
        'x-storage-visibility': 'public',
        'x-storage-folder': 'brand',
        'x-instance-id': instA1.id,
        'x-operator-user-id': ownerA.id,
      },
      body: Buffer.from('Portable brand asset payload'),
    });
    assert.equal(upRes.status, 201);
    const { file } = (await upRes.json()) as { file: any };

    const copyRes = await fetch(`${baseUrl}/api/storage/files/${file.id}/copy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-operator-user-id': ownerA.id,
      },
      body: JSON.stringify({
        targetInstanceId: instA2.id,
        visibility: 'public',
        folder: 'brand',
      }),
    });
    assert.equal(copyRes.status, 201);
    const { file: copiedFile } = (await copyRes.json()) as { file: any };
    assert.notEqual(copiedFile.id, file.id);
    assert.equal(copiedFile.instanceId, instA2.id);

    const storageExpRes = await fetch(
      `${baseUrl}/api/exports/storage?scope=workspace&instanceId=${encodeURIComponent(instA2.id)}`,
      { headers: { 'x-operator-user-id': ownerA.id } },
    );
    assert.equal(storageExpRes.status, 200);
    const catalog = (await storageExpRes.json()) as { scope: string; totalObjects: number; files: any[] };
    assert.ok(catalog.totalObjects >= 1);
    assert.ok(catalog.files.some((o) => o.id === copiedFile.id));

    // Cross-tenant RBAC checks
    const denyWsExport = await fetch(`${baseUrl}/api/exports/workspace/${instA1.id}`, {
      headers: { 'x-operator-user-id': ownerB.id },
    });
    assert.ok(denyWsExport.status === 403 || denyWsExport.status === 404);

    const denyWebExport = await fetch(`${baseUrl}/api/exports/website/${siteA1.id}`, {
      headers: { 'x-operator-user-id': ownerB.id },
    });
    assert.ok(denyWebExport.status === 403 || denyWebExport.status === 404);

    const denyStorageExport = await fetch(
      `${baseUrl}/api/exports/storage?instanceId=${encodeURIComponent(instA1.id)}`,
      { headers: { 'x-operator-user-id': ownerB.id } },
    );
    assert.ok(denyStorageExport.status === 403 || denyStorageExport.status === 404);

    const denyImport = await fetch(`${baseUrl}/api/websites/${siteA2.id}/import`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-operator-user-id': ownerB.id,
      },
      body: JSON.stringify({
        expectedVersion: importedSite.version,
        mode: 'pages-only',
        bundle: wsBundle,
      }),
    });
    assert.ok(denyImport.status === 403 || denyImport.status === 404);

    const denyCopy = await fetch(`${baseUrl}/api/storage/files/${file.id}/copy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-operator-user-id': ownerB.id,
      },
      body: JSON.stringify({ targetInstanceId: instB1.id }),
    });
    assert.ok(denyCopy.status === 403 || denyCopy.status === 404);
  });
});
