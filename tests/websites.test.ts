import { beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '../src/domain/errors.js';
import { MemoryStore } from '../src/domain/memoryStore.js';
import type { Instance, User } from '../src/domain/types.js';
import { testConfig } from '../src/config.js';
import { InstanceService } from '../src/instances/instanceService.js';
import { silentLogger } from '../src/lib/logger.js';
import { ProvisioningWorker } from '../src/provisioning/worker.js';
import { renderFrappeWebsitePage, renderWebsitePage } from '../src/websites/renderer.js';
import { createTemplatePages } from '../src/websites/templates.js';
import { newWebsiteBlock, websiteBlockSchema, websitePageSchema } from '../src/websites/types.js';
import { WebsiteService, type WebsiteDns } from '../src/websites/websiteService.js';
import { FakeBench, FakeDomainIngress, FakeHealth } from './helpers/fakes.js';

const config = testConfig();
let store: MemoryStore;
let instances: InstanceService;
let websites: WebsiteService;
let owner: User;

beforeEach(async () => {
  store = new MemoryStore();
  instances = new InstanceService(store, config);
  websites = new WebsiteService(store, instances, config);
  owner = await store.createUser({
    oauthSubject: 'website-owner',
    email: 'owner@example.test',
    name: 'Owner',
    role: 'user',
  });
});

async function seedReadyInstance(): Promise<Instance> {
  const instance = await instances.create(owner, {
    companyName: 'Acme Services',
    adminPassword: 'a-long-test-password',
    idempotencyKey: null,
  });
  const provision = await store.findLatestJobForInstance(instance.id);
  await store.updateInstance(instance.id, { status: 'ready' });
  await store.completeJob(provision!.id);
  return (await store.findInstanceById(instance.id))!;
}

function makeWorker(
  bench = new FakeBench(),
  health = new FakeHealth(),
  ingress = new FakeDomainIngress(),
) {
  return {
    bench,
    health,
    ingress,
    worker: new ProvisioningWorker({
      store,
      config,
      bench,
      health,
      domainIngress: ingress,
      logger: silentLogger,
    }),
  };
}

async function provisionWebsite(
  instance: Instance,
  dns?: WebsiteDns,
): Promise<{ website: NonNullable<Awaited<ReturnType<MemoryStore['findWebsiteByInstanceId']>>>; worker: ProvisioningWorker; bench: FakeBench; health: FakeHealth; ingress: FakeDomainIngress }> {
  websites = new WebsiteService(store, instances, config, dns);
  const created = await websites.create(owner, instance.id, 'professional-services');
  expect(created.siteStatus).toBe('queued');
  const { worker, bench, health, ingress } = makeWorker();
  const job = await store.claimNextJob(new Date());
  expect(job?.type).toBe('website-provision');
  await expect(worker.processJob(job!)).resolves.toBe('ready');
  const ready = await store.findWebsiteByInstanceId(instance.id);
  expect(ready?.siteStatus).toBe('ready');
  expect(health.websitePages).toContainEqual({ hostname: created.hostname, slug: 'home' });
  return { website: ready!, worker, bench, health, ingress };
}

describe('dedicated Frappe website lifecycle', () => {
  it('creates a separate Frappe site and publishes saved page blocks there', async () => {
    const instance = await seedReadyInstance();
    const { website, worker, bench, health } = await provisionWebsite(instance);

    expect(website.siteName).toBe(`website-${instance.hostname}`);
    expect(website.hostname).toBe(website.siteName);
    const home = website.pages.find((page) => page.slug === 'home')!;
    const queued = await websites.publishPage(owner, website.id, home.id, website.version);
    expect(queued.siteStatus).toBe('publishing');
    expect(queued.pages.find((page) => page.id === home.id)?.status).toBe('published');

    const publishJob = await store.claimNextJob(new Date());
    expect(publishJob?.type).toBe('website-publish');
    await expect(worker.processJob(publishJob!)).resolves.toBe('ready');
    expect(bench.calls).toContainEqual({
      op: 'publish-website',
      args: [website.siteName, ['home']],
    });
    expect(health.websitePages).toContainEqual({ hostname: website.hostname, slug: 'home' });
    expect((await store.findWebsiteByInstanceId(instance.id))?.siteStatus).toBe('ready');
  });

  it('publishes previously live pages when provisioning a restored website', async () => {
    const instance = await seedReadyInstance();
    const website = await websites.create(owner, instance.id, 'professional-services');
    const pages = website.pages.map((page) => page.slug === 'home'
      ? {
          ...page,
          status: 'published' as const,
          publishedBlocks: page.draftBlocks,
          publishedAt: new Date(),
        }
      : page);
    await store.updateWebsite(website.id, { pages, status: 'published' });

    const { worker, bench, health } = makeWorker();
    const job = await store.claimNextJob(new Date());
    await expect(worker.processJob(job!)).resolves.toBe('ready');

    expect(bench.calls).toContainEqual({
      op: 'publish-website',
      args: [website.siteName, ['home']],
    });
    expect(health.websitePages).toContainEqual({ hostname: website.hostname, slug: 'home' });
  });

  it('publishes edits when an already-live page is saved', async () => {
    const instance = await seedReadyInstance();
    const { website, worker } = await provisionWebsite(instance);
    const homepage = website.pages.find((page) => page.slug === 'home')!;
    await websites.publishPage(owner, website.id, homepage.id, website.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);

    const published = (await store.findWebsiteByInstanceId(instance.id))!;
    const liveHome = published.pages.find((page) => page.id === homepage.id)!;
    const changedBlocks = liveHome.draftBlocks.map((block, index) => (
      index === 0 ? { ...block, heading: 'A new live heading' } : block
    ));
    const saved = await websites.savePage(
      owner,
      published.id,
      liveHome.id,
      {
        title: liveHome.title,
        slug: liveHome.slug,
        metaTitle: liveHome.metaTitle,
        metaDescription: liveHome.metaDescription,
      },
      changedBlocks,
      published.version,
    );

    expect(saved.siteStatus).toBe('publishing');
    const savedHome = saved.pages.find((page) => page.id === liveHome.id)!;
    expect(savedHome.status).toBe('published');
    expect(savedHome.publishedBlocks).toEqual(changedBlocks);
    expect((await store.findLatestJobForInstance(instance.id))?.type).toBe('website-publish');
  });

  it('switches templates without changing branding and republishes live pages', async () => {
    const instance = await seedReadyInstance();
    const { website, worker, bench } = await provisionWebsite(instance);
    const originalHome = website.pages.find((page) => page.slug === 'home')!;
    await websites.publishPage(owner, website.id, originalHome.id, website.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);

    const liveWebsite = (await store.findWebsiteByInstanceId(instance.id))!;
    const switched = await websites.switchTemplate(owner, liveWebsite.id, 'agency', liveWebsite.version);
    expect(switched.templateId).toBe('agency');
    expect(switched.title).toBe(liveWebsite.title);
    expect(switched.accentColor).toBe(liveWebsite.accentColor);
    expect(switched.pages.every((page) => page.status === 'published')).toBe(true);
    expect(switched.siteStatus).toBe('publishing');

    await expect(worker.processJob((await store.claimNextJob(new Date()))!)).resolves.toBe('ready');
    expect(bench.publishedWebsites.at(-1)?.pages.map((page) => page.slug)).toEqual([
      'home',
      'work',
      'about',
      'contact',
    ]);
    expect((await store.findWebsiteByInstanceId(instance.id))?.templateId).toBe('agency');
  });

  it('deletes a non-home page and removes its published route', async () => {
    const instance = await seedReadyInstance();
    const { website, worker, bench } = await provisionWebsite(instance);
    const homepage = website.pages.find((page) => page.slug === 'home')!;
    await expect(
      websites.deletePage(owner, website.id, homepage.id, website.version),
    ).rejects.toThrow('homepage cannot be deleted');

    await websites.publishPage(owner, website.id, homepage.id, website.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);
    const liveWithHome = (await store.findWebsiteByInstanceId(instance.id))!;
    const withAbout = await websites.addPage(owner, website.id, 'About us', liveWithHome.version);
    const about = withAbout.pages.find((page) => page.slug === 'about-us')!;
    await websites.publishPage(owner, website.id, about.id, withAbout.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);

    const liveWebsite = (await store.findWebsiteByInstanceId(instance.id))!;
    const deleted = await websites.deletePage(owner, website.id, about.id, liveWebsite.version);
    expect(deleted.pages.some((page) => page.id === about.id)).toBe(false);
    expect(deleted.siteStatus).toBe('publishing');
    await worker.processJob((await store.claimNextJob(new Date()))!);

    expect(bench.calls.at(-1)).toEqual({
      op: 'publish-website',
      args: [website.siteName, ['home']],
    });
  });

  it('cleans up a failed dedicated site before a manual provisioning retry', async () => {
    const instance = await seedReadyInstance();
    const website = await websites.create(owner, instance.id, 'professional-services');
    const originalJob = await store.findLatestJobForInstance(instance.id);
    await store.failJob(originalJob!.id, 'previous provisioning attempt failed');
    await store.updateWebsite(website.id, { siteStatus: 'failed' });

    await websites.retryProvisioning(owner, website.id);
    const retryJob = await store.claimNextJob(new Date());
    expect(retryJob?.cleanupBeforeRun).toBe(true);

    const { worker, bench } = makeWorker();
    await expect(worker.processJob(retryJob!)).resolves.toBe('ready');
    expect(bench.calls.slice(0, 2).map((call) => call.op)).toEqual([
      'drop-site',
      'ensure-website-site',
    ]);
  });

  it('routes a verified website domain to Frappe and removes its alias safely', async () => {
    const instance = await seedReadyInstance();
    const dns: WebsiteDns = {
      resolveTxt: async () => {
        const website = await store.findWebsiteByInstanceId(instance.id);
        return [[`erpnext-website-verification=${website?.customDomainVerificationToken}`]];
      },
      resolve4: async () => ['203.0.113.10'],
      resolve6: async () => [],
    };
    const { website: initial, worker, bench, health, ingress } = await provisionWebsite(instance, dns);
    const homepage = initial.pages.find((page) => page.slug === 'home')!;
    await websites.publishPage(owner, initial.id, homepage.id, initial.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);
    const published = (await store.findWebsiteByInstanceId(instance.id))!;

    await websites.addCustomDomain(owner, published.id, 'www.acme.com');
    await websites.verifyCustomDomain(owner, published.id);
    const domainJob = await store.claimNextJob(new Date());
    expect(domainJob?.type).toBe('website-domain');
    await expect(worker.processJob(domainJob!)).resolves.toBe('ready');
    expect(bench.calls).toContainEqual({
      op: 'add-domain',
      args: [published.siteName, 'www.acme.com'],
    });
    expect(ingress.surfaces).toContain('website');
    expect(health.websitePages).toContainEqual({ hostname: 'www.acme.com', slug: 'home' });
    expect((await store.findWebsiteByInstanceId(instance.id))?.customDomainStatus).toBe('active');
    expect(bench.calls).toContainEqual({
      op: 'set-hostname',
      args: [published.siteName, 'www.acme.com'],
    });
    const activeWebsite = (await store.findWebsiteByInstanceId(instance.id))!;
    const home = activeWebsite.pages.find((page) => page.slug === 'home')!;
    await expect(websites.unpublishPage(owner, activeWebsite.id, home.id, activeWebsite.version))
      .rejects.toThrow('Remove the primary domain and all aliases');

    await websites.removeCustomDomain(owner, published.id);
    const removeJob = await store.claimNextJob(new Date());
    expect(removeJob?.type).toBe('website-domain');
    await expect(worker.processJob(removeJob!)).resolves.toBe('ready');
    expect(bench.calls).toContainEqual({
      op: 'remove-domain',
      args: [published.siteName, 'www.acme.com'],
    });
    expect(bench.calls).toContainEqual({
      op: 'set-hostname',
      args: [published.siteName, published.hostname],
    });
    expect((await store.findWebsiteByInstanceId(instance.id))?.customDomain).toBeNull();
  });

  it('verifies multiple website domains and permanently redirects aliases to the primary', async () => {
    const instance = await seedReadyInstance();
    const dns: WebsiteDns = {
      resolveTxt: async (recordName) => {
        const website = await store.findWebsiteByInstanceId(instance.id);
        const domain = recordName.replace('_erpnext-website-verification.', '');
        const alias = website
          ? (await store.listWebsiteDomainAliases(website.id)).find((item) => item.domain === domain)
          : null;
        const token = domain === website?.customDomain
          ? website.customDomainVerificationToken
          : alias?.verificationToken;
        return token ? [[`erpnext-website-verification=${token}`]] : [];
      },
      resolve4: async () => ['203.0.113.10'],
      resolve6: async () => [],
    };
    const { website: initial, worker, bench, ingress, health } = await provisionWebsite(instance, dns);
    const homepage = initial.pages.find((page) => page.slug === 'home')!;
    await websites.publishPage(owner, initial.id, homepage.id, initial.version);
    await worker.processJob((await store.claimNextJob(new Date()))!);

    let website = (await store.findWebsiteByInstanceId(instance.id))!;
    await websites.addCustomDomain(owner, website.id, 'www.acme.com');
    await websites.verifyCustomDomain(owner, website.id);
    await worker.processJob((await store.claimNextJob(new Date()))!);

    website = (await store.findWebsiteByInstanceId(instance.id))!;
    const alias = await websites.addDomainAlias(owner, website.id, 'acme.com');
    expect(alias.status).toBe('pending');
    await websites.verifyDomainAlias(owner, website.id, alias.id);
    expect((await store.findWebsiteDomainAliasByDomain('acme.com'))?.status).toBe('configuring');
    await worker.processJob((await store.claimNextJob(new Date()))!);

    expect(ingress.calls).toContainEqual({ op: 'alias', domain: 'acme.com', target: 'www.acme.com' });
    expect(health.hosts).not.toContain('acme.com');
    expect(health.websitePages).not.toContainEqual({ hostname: 'acme.com', slug: 'home' });
    expect(bench.calls.filter((call) => call.op === 'add-domain')).toHaveLength(1);
    await expect(websites.removeCustomDomain(owner, website.id))
      .rejects.toThrow('Remove all domain aliases');

    website = (await store.findWebsiteByInstanceId(instance.id))!;
    await websites.removeDomainAlias(owner, website.id, alias.id);
    await worker.processJob((await store.claimNextJob(new Date()))!);
    expect(await store.findWebsiteDomainAliasByDomain('acme.com')).toBeNull();
    expect(ingress.calls).toContainEqual({ op: 'remove', domain: 'acme.com' });

    website = (await store.findWebsiteByInstanceId(instance.id))!;
    await websites.removeCustomDomain(owner, website.id);
    await worker.processJob((await store.claimNextJob(new Date()))!);
    expect((await store.findWebsiteByInstanceId(instance.id))?.customDomain).toBeNull();
  });

  it('removes alias ingress routes when deleting the linked ERP workspace', async () => {
    const instance = await seedReadyInstance();
    const { website } = await provisionWebsite(instance);
    const pages = website.pages.map((page) => page.slug === 'home'
      ? { ...page, status: 'published' as const, publishedBlocks: page.draftBlocks, publishedAt: new Date() }
      : page);
    const publishedWebsite = await store.updateWebsite(website.id, {
      pages,
      status: 'published',
      customDomain: 'www.acme.com',
      customDomainStatus: 'active',
    });
    await store.createWebsiteDomainAlias(
      publishedWebsite.id,
      'acme.com',
      'alias-verification-token',
      publishedWebsite.version,
    );

    const { worker, ingress } = makeWorker();
    await store.queueInstanceDeletion(instance.id, config.PROVISION_MAX_ATTEMPTS);
    await expect(worker.processJob((await store.claimNextJob(new Date()))!)).resolves.toBe('deleted');

    expect(ingress.calls).toContainEqual({ op: 'remove', domain: 'acme.com' });
    expect(ingress.calls).toContainEqual({ op: 'remove', domain: 'www.acme.com' });
    expect(await store.findWebsiteDomainAliasByDomain('acme.com')).toBeNull();
  });

  it('rejects cross-tenant access and stale edits', async () => {
    const instance = await seedReadyInstance();
    const { website } = await provisionWebsite(instance);
    const other = await store.createUser({
      oauthSubject: 'other-owner',
      email: 'other@example.test',
      name: 'Other',
      role: 'user',
    });
    await expect(websites.getFor(other, website.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      websites.updateSettings(owner, website.id, {
        title: 'Changed',
        tagline: '',
        accentColor: '#123456',
        logoUrl: '',
      }, website.version + 1),
    ).rejects.toThrow('changed in another session');
  });

  it('rejects direct editor writes while website provisioning or publishing is active', async () => {
    const instance = await seedReadyInstance();
    const website = await websites.create(owner, instance.id, 'professional-services');
    await expect(websites.addPage(owner, website.id, 'About', website.version))
      .rejects.toThrow('Wait for the current website operation');

    const { worker } = makeWorker();
    await worker.processJob((await store.claimNextJob(new Date()))!);
    const ready = (await store.findWebsiteByInstanceId(instance.id))!;
    const home = ready.pages.find((page) => page.slug === 'home')!;
    await websites.publishPage(owner, ready.id, home.id, ready.version);
    const publishing = (await store.findWebsiteByInstanceId(instance.id))!;

    await expect(websites.addPage(owner, publishing.id, 'About', publishing.version))
      .rejects.toThrow('Wait for the current website operation');
    await expect(websites.addBlock(owner, publishing.id, home.id, 'faq', publishing.version))
      .rejects.toThrow('Wait for the current website operation');
  });

  it('renders accessible section labels, readable brand colors, and non-fabricated starter proof', async () => {
    const instance = await seedReadyInstance();
    const website = await websites.create(owner, instance.id, 'professional-services');
    const templateContent = JSON.stringify(websites.templates());
    expect(templateContent).not.toContain('15+');
    expect(templateContent).not.toContain('92%');
    expect(templateContent).not.toContain('Atlas');
    expect(templateContent).not.toContain('Est. 2012');

    for (const template of websites.templates()) {
      for (const page of createTemplatePages(template.id)) {
        const html = renderWebsitePage(website, page, website.hostname, true);
        const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
        for (const [, target] of html.matchAll(/aria-labelledby="([^"]+)"/g)) {
          expect(ids.has(target)).toBe(true);
        }
      }
    }

    const home = website.pages.find((page) => page.slug === 'home')!;
    expect(renderWebsitePage({ ...website, accentColor: '#ffffff' }, home, website.hostname, true))
      .toContain('--brand-contrast: #17231f');
    expect(renderWebsitePage({ ...website, accentColor: '#000000' }, home, website.hostname, true))
      .toContain('--brand-contrast: #ffffff');
  });

  it('accepts the local-business telephone CTA and rejects conflicting reserved page routes', () => {
    const pages = createTemplatePages('local-business');
    const contact = pages.find((page) => page.slug === 'home')!;
    expect(() => websitePageSchema.parse(contact)).not.toThrow();
    expect(() => websitePageSchema.parse({ ...contact, slug: 'assets' })).toThrow('reserved');
  });

  it('sanitizes custom HTML and accepts only scoped, resource-free CSS', async () => {
    const instance = await seedReadyInstance();
    const website = await websites.create(owner, instance.id, 'professional-services');
    const home = website.pages.find((page) => page.slug === 'home')!;
    const customBlock = websiteBlockSchema.parse({
      ...newWebsiteBlock('custom-content', 'custom-1'),
      customHtml: '<p onclick="alert(1)">Safe copy <script>alert(2)</script><a href="javascript:alert(3)">link</a></p>',
      customCss: '.custom-content .custom-callout { color: #17231f; padding: 1rem; }',
    });
    const html = renderWebsitePage({
      ...website,
      pages: [{ ...home, draftBlocks: [customBlock] }],
    }, { ...home, draftBlocks: [customBlock] }, website.hostname, true);

    expect(html).toContain('Safe copy');
    expect(html).not.toContain('<script>alert(2)');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('.custom-content .custom-callout');
    expect(() => websiteBlockSchema.parse({
      ...newWebsiteBlock('custom-content', 'custom-2'),
      customCss: 'body { background-color: red; }',
    })).toThrow('scoped to .custom-content');
    expect(() => websiteBlockSchema.parse({
      ...newWebsiteBlock('custom-content', 'custom-3'),
      customCss: '.custom-content { background-color: url(https://example.test/x); }',
    })).toThrow('not allowed');

    const nativeHome = { ...home, status: 'published' as const, publishedBlocks: [customBlock] };
    const nativePage = renderFrappeWebsitePage({
      ...website,
      pages: [nativeHome],
    }, nativeHome, website.hostname);
    expect(nativePage.html).toContain('data-website-page="home"');
    expect(nativePage.html).not.toContain('<!doctype');
    expect(nativePage.css).toContain('.custom-content .custom-callout');
    expect(nativePage.title).toBe(home.title);
  });
});
