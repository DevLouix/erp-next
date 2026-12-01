import { beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '../src/domain/errors.js';
import { MemoryStore } from '../src/domain/memoryStore.js';
import type { Instance, User } from '../src/domain/types.js';
import { testConfig } from '../src/config.js';
import { InstanceService } from '../src/instances/instanceService.js';
import { silentLogger } from '../src/lib/logger.js';
import { ProvisioningWorker } from '../src/provisioning/worker.js';
import { createTemplatePages } from '../src/websites/templates.js';
import { websitePageSchema } from '../src/websites/types.js';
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

    await websites.removeCustomDomain(owner, published.id);
    const removeJob = await store.claimNextJob(new Date());
    expect(removeJob?.type).toBe('website-domain');
    await expect(worker.processJob(removeJob!)).resolves.toBe('ready');
    expect(bench.calls).toContainEqual({
      op: 'remove-domain',
      args: [published.siteName, 'www.acme.com'],
    });
    expect((await store.findWebsiteByInstanceId(instance.id))?.customDomain).toBeNull();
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

  it('accepts the local-business telephone CTA and rejects conflicting reserved page routes', () => {
    const pages = createTemplatePages('local-business');
    const contact = pages.find((page) => page.slug === 'home')!;
    expect(() => websitePageSchema.parse(contact)).not.toThrow();
    expect(() => websitePageSchema.parse({ ...contact, slug: 'assets' })).toThrow('reserved');
  });
});
