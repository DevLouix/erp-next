import { randomBytes, randomUUID } from 'node:crypto';
import { resolve4, resolve6, resolveTxt } from 'node:dns/promises';
import type { AppConfig } from '../config.js';
import type { Store } from '../domain/store.js';
import type { Instance, User, Website, WebsiteDomainAlias } from '../domain/types.js';
import { DuplicateError, NotFoundError, ValidationError } from '../domain/errors.js';
import type { InstanceService } from '../instances/instanceService.js';
import { normalizeCustomDomain } from '../instances/validation.js';
import { createTemplatePages, getWebsiteTemplate, listWebsiteTemplates } from './templates.js';
import { websiteSiteIdentity } from './siteIdentity.js';
import {
  newWebsiteBlock,
  pageSettingsBody,
  websitePageSchema,
  websiteSettingsBody,
  type WebsiteBlockType,
  type WebsitePage,
  type WebsiteTemplateId,
} from './types.js';

export interface WebsiteDns {
  resolveTxt(hostname: string): Promise<string[][]>;
  resolve4(hostname: string): Promise<string[]>;
  resolve6(hostname: string): Promise<string[]>;
}

const systemDns: WebsiteDns = { resolveTxt, resolve4, resolve6 };
const DOMAIN_CLAIM_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_WEBSITE_DOMAIN_ALIASES = 20;

export class WebsiteService {
  constructor(
    private readonly store: Store,
    private readonly instances: InstanceService,
    private readonly config: AppConfig,
    private readonly dns: WebsiteDns = systemDns,
  ) {}

  templates() {
    return listWebsiteTemplates();
  }

  async create(user: User, instanceId: string, templateId: WebsiteTemplateId): Promise<Website> {
    const instance = await this.instances.getFor(user, instanceId);
    if (instance.status !== 'ready') {
      throw new ValidationError('Create a website after the ERP workspace is ready');
    }
    if (await this.store.findWebsiteByInstanceId(instanceId)) {
      throw new ValidationError('This workspace already has a website');
    }
    const template = getWebsiteTemplate(templateId);
    const identity = websiteSiteIdentity(instance.hostname);
    const slug = `${instance.siteName.replace(/[^a-z0-9-]/g, '-')}-site`.slice(0, 100);
    let website: Website;
    try {
      website = await this.store.createWebsite({
        instanceId,
        ...identity,
        slug,
        templateId,
        title: instance.companyName,
        pages: createTemplatePages(templateId),
      }, this.config.PROVISION_MAX_ATTEMPTS);
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('A website is already set up for this workspace');
      }
      throw err;
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.create',
      targetType: 'website',
      targetId: website.id,
      metadata: { template: template.id, pageCount: website.pages.length },
    });
    return website;
  }

  async retryProvisioning(user: User, websiteId: string): Promise<void> {
    const { website } = await this.getFor(user, websiteId);
    await this.store.queueWebsiteProvisioningJob(website.instanceId, this.config.PROVISION_MAX_ATTEMPTS);
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.provisioning_retried',
      targetType: 'website',
      targetId: website.id,
      metadata: { siteName: website.siteName },
    });
  }

  async getFor(user: User, websiteId: string): Promise<{ website: Website; instance: Instance }> {
    const website = await this.store.findWebsiteById(websiteId);
    if (!website) throw new NotFoundError('Website not found');
    const instance = await this.instances.getFor(user, website.instanceId);
    return { website, instance };
  }

  async getForInstance(user: User, instanceId: string): Promise<{ website: Website | null; instance: Instance }> {
    const instance = await this.instances.getFor(user, instanceId);
    return { website: await this.store.findWebsiteByInstanceId(instanceId), instance };
  }

  async updateSettings(
    user: User,
    websiteId: string,
    input: unknown,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const settings = websiteSettingsBody.parse(input);
    const updated = website.status === 'published'
      ? await this.store.queueWebsitePublishJob(
          website.instanceId,
          settings,
          expectedVersion,
          this.config.PROVISION_MAX_ATTEMPTS,
        )
      : await this.store.updateWebsite(website.id, settings, expectedVersion);
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.settings_updated',
      targetType: 'website',
      targetId: website.id,
      metadata: { title: updated.title, version: updated.version },
    });
    return updated;
  }

  async switchTemplate(
    user: User,
    websiteId: string,
    templateId: WebsiteTemplateId,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    getWebsiteTemplate(templateId);

    const wasPublished = website.status === 'published' ||
      website.pages.some((page) => page.status === 'published');
    if (wasPublished && website.siteStatus !== 'ready') {
      throw new ValidationError('Wait for the website site to be ready before switching a live template');
    }
    const publishedAt = new Date();
    const pages = createTemplatePages(templateId).map((page) =>
      wasPublished
        ? websitePageSchema.parse({
            ...page,
            status: 'published',
            publishedBlocks: page.draftBlocks,
            publishedAt,
          })
        : page,
    );
    const patch = {
      templateId,
      pages,
      status: wasPublished ? 'published' as const : 'draft' as const,
    };
    const updated = wasPublished
      ? await this.store.queueWebsitePublishJob(
          website.instanceId,
          patch,
          expectedVersion,
          this.config.PROVISION_MAX_ATTEMPTS,
        )
      : await this.store.updateWebsite(website.id, patch, expectedVersion);

    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.template_switched',
      targetType: 'website',
      targetId: website.id,
      metadata: {
        previousTemplate: website.templateId,
        template: templateId,
        pageCount: pages.length,
        published: wasPublished,
        version: updated.version,
      },
    });
    return updated;
  }

  async savePage(
    user: User,
    websiteId: string,
    pageId: string,
    input: unknown,
    blocks: unknown,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const settings = pageSettingsBody.parse(input);
    const pageIndex = website.pages.findIndex((page) => page.id === pageId);
    if (pageIndex < 0) throw new NotFoundError('Website page not found');
    const currentPage = website.pages[pageIndex]!;
    if (currentPage.slug === 'home' && settings.slug !== 'home') {
      throw new ValidationError('The homepage URL is fixed at /');
    }
    if (website.pages.some((page) => page.id !== pageId && page.slug === settings.slug)) {
      throw new ValidationError('That page URL is already in use');
    }
    const draftBlocks = websitePageSchema.shape.draftBlocks.parse(blocks);
    const updatedPage: WebsitePage = websitePageSchema.parse({
      ...currentPage,
      ...settings,
      draftBlocks,
      ...(currentPage.status === 'published'
        ? { publishedBlocks: draftBlocks, publishedAt: new Date() }
        : {}),
    });
    const pages = website.pages.map((page, index) => index === pageIndex ? updatedPage : page);
    const updated = currentPage.status === 'published'
      ? await this.store.queueWebsitePublishJob(
          website.instanceId,
          { pages },
          expectedVersion,
          this.config.PROVISION_MAX_ATTEMPTS,
        )
      : await this.store.updateWebsite(website.id, { pages }, expectedVersion);
    await this.store.recordAudit({
      actorUserId: user.id,
      action: currentPage.status === 'published'
        ? 'website.page_updated_and_published'
        : 'website.page_saved',
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId, slug: updatedPage.slug, version: updated.version },
    });
    return updated;
  }

  async addPage(user: User, websiteId: string, title: string, expectedVersion: number): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    if (website.pages.length >= 40) throw new ValidationError('A website can contain up to 40 pages');
    const slug = this.slugify(title);
    if (!slug || website.pages.some((page) => page.slug === slug)) {
      throw new ValidationError('Use a unique page title to create a page URL');
    }
    const page: WebsitePage = websitePageSchema.parse({
      id: randomUUID(),
      slug,
      title: title.trim(),
      metaTitle: title.trim(),
      metaDescription: '',
      draftBlocks: [newWebsiteBlock('hero', randomUUID())],
      publishedBlocks: null,
      status: 'draft',
      publishedAt: null,
    });
    const updated = await this.store.updateWebsite(
      website.id,
      { pages: [...website.pages, page] },
      expectedVersion,
    );
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.page_created',
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId: page.id, slug },
    });
    return updated;
  }

  async deletePage(
    user: User,
    websiteId: string,
    pageId: string,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    if (page.slug === 'home') throw new ValidationError('The homepage cannot be deleted');

    const pages = website.pages.filter((item) => item.id !== pageId);
    const status = pages.some((item) => item.status === 'published') ? 'published' : 'draft';
    const updated = page.status === 'published' && website.siteStatus === 'ready'
      ? await this.store.queueWebsitePublishJob(
        website.instanceId,
        { pages, status },
        expectedVersion,
        this.config.PROVISION_MAX_ATTEMPTS,
      )
      : await this.store.updateWebsite(website.id, { pages, status }, expectedVersion);

    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.page_deleted',
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId, slug: page.slug, version: updated.version },
    });
    return updated;
  }

  async addBlock(
    user: User,
    websiteId: string,
    pageId: string,
    type: WebsiteBlockType,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    if (page.draftBlocks.length >= 32) throw new ValidationError('A page can contain up to 32 blocks');
    return this.updatePageBlocks(user, website, page, [...page.draftBlocks, newWebsiteBlock(type, randomUUID())], expectedVersion, 'website.block_added');
  }

  async moveBlock(
    user: User,
    websiteId: string,
    pageId: string,
    blockId: string,
    direction: 'up' | 'down',
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    const index = page.draftBlocks.findIndex((block) => block.id === blockId);
    const next = index + (direction === 'up' ? -1 : 1);
    if (index < 0 || next < 0 || next >= page.draftBlocks.length) {
      throw new ValidationError('That block cannot be moved in this direction');
    }
    const blocks = [...page.draftBlocks];
    [blocks[index], blocks[next]] = [blocks[next]!, blocks[index]!];
    return this.updatePageBlocks(user, website, page, blocks, expectedVersion, 'website.block_moved');
  }

  async removeBlock(
    user: User,
    websiteId: string,
    pageId: string,
    blockId: string,
    expectedVersion: number,
  ): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    if (page.draftBlocks.length <= 1) {
      throw new ValidationError('Keep at least one content block on each page');
    }
    const blocks = page.draftBlocks.filter((block) => block.id !== blockId);
    if (blocks.length === page.draftBlocks.length) throw new NotFoundError('Website block not found');
    return this.updatePageBlocks(user, website, page, blocks, expectedVersion, 'website.block_removed');
  }

  private async updatePageBlocks(
    user: User,
    website: Website,
    page: WebsitePage,
    blocks: WebsitePage['draftBlocks'],
    expectedVersion: number,
    action: string,
  ): Promise<Website> {
    const pages = website.pages.map((item) => item.id === page.id ? { ...item, draftBlocks: blocks } : item);
    const updated = await this.store.updateWebsite(website.id, { pages }, expectedVersion);
    await this.store.recordAudit({
      actorUserId: user.id,
      action,
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId: page.id, version: updated.version },
    });
    return updated;
  }

  async publishPage(user: User, websiteId: string, pageId: string, expectedVersion: number): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    if (website.siteStatus !== 'ready') {
      throw new ValidationError('The linked website site must be ready before publishing');
    }
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    const updatedPages = website.pages.map((item) => item.id === pageId
      ? { ...item, publishedBlocks: item.draftBlocks, status: 'published' as const, publishedAt: new Date() }
      : item);
    const updated = await this.store.queueWebsitePublishJob(
      website.instanceId,
      { pages: updatedPages, status: 'published' },
      expectedVersion,
      this.config.PROVISION_MAX_ATTEMPTS,
    );
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.page_published',
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId, slug: page.slug },
    });
    return updated;
  }

  async unpublishPage(user: User, websiteId: string, pageId: string, expectedVersion: number): Promise<Website> {
    const { website } = await this.getFor(user, websiteId);
    await this.assertWebsiteEditable(website);
    if (website.siteStatus !== 'ready') {
      throw new ValidationError('Wait for the current website operation to finish before unpublishing');
    }
    const page = website.pages.find((item) => item.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    if (page.slug === 'home' && website.customDomain) {
      throw new ValidationError('Remove the primary domain and all aliases before unpublishing the homepage');
    }
    const updatedPages = website.pages.map((item) => item.id === pageId
      ? { ...item, publishedBlocks: null, status: 'draft' as const, publishedAt: null }
      : item);
    const status = updatedPages.some((item) => item.status === 'published') ? 'published' : 'draft';
    const updated = await this.store.queueWebsitePublishJob(
      website.instanceId,
      { pages: updatedPages, status },
      expectedVersion,
      this.config.PROVISION_MAX_ATTEMPTS,
    );
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.page_unpublished',
      targetType: 'website',
      targetId: website.id,
      metadata: { pageId, slug: page.slug },
    });
    return updated;
  }

  async addCustomDomain(user: User, websiteId: string, input: string): Promise<Website> {
    const { website, instance } = await this.getFor(user, websiteId);
    if (website.siteStatus !== 'ready') {
      throw new ValidationError('Wait for the linked website site to finish provisioning');
    }
    if (website.status !== 'published' || !website.pages.some((page) => page.slug === 'home' && page.status === 'published')) {
      throw new ValidationError('Publish the home page before connecting a website domain');
    }
    if (website.customDomain) {
      const expired =
        website.customDomainStatus === 'pending' &&
        website.customDomainCreatedAt &&
        Date.now() - website.customDomainCreatedAt.getTime() >= DOMAIN_CLAIM_TTL_MS;
      if (!expired) throw new ValidationError('Remove the current website domain before adding another');
      await this.store.updateWebsite(website.id, {
        customDomain: null,
        customDomainVerificationToken: null,
        customDomainStatus: null,
        customDomainCreatedAt: null,
        customDomainVerifiedAt: null,
        customDomainError: null,
      });
    }
    const domain = normalizeCustomDomain(input);
    const platformDomain = this.config.PROVISIONING_BASE_DOMAIN.toLowerCase();
    const platformHost = new URL(this.config.PUBLIC_BASE_URL).hostname.toLowerCase();
    if (
      domain === instance.hostname ||
      domain.endsWith(`.${platformDomain}`) ||
      domain === platformHost ||
      domain.endsWith(`.${platformHost}`)
    ) {
      throw new ValidationError('Use a domain outside the platform-managed domains');
    }
    if (
      await this.store.findInstanceByHostname(domain) ||
      await this.store.findInstanceByCustomDomain(domain) ||
      await this.store.findWebsiteByCustomDomain(domain) ||
      await this.store.findWebsiteDomainAliasByDomain(domain)
    ) {
      throw new ValidationError('This domain is already assigned to a workspace or website');
    }
    const now = new Date();
    const token = randomBytes(24).toString('hex');
    let updated: Website;
    try {
      updated = await this.store.updateWebsite(website.id, {
        customDomain: domain,
        customDomainVerificationToken: token,
        customDomainStatus: 'pending',
        customDomainCreatedAt: now,
        customDomainVerifiedAt: null,
        customDomainError: null,
      });
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('This domain is already assigned to a workspace or website');
      }
      throw err;
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.custom_domain_added',
      targetType: 'website',
      targetId: website.id,
      metadata: { domain },
    });
    return updated;
  }

  async listDomainAliases(user: User, websiteId: string): Promise<WebsiteDomainAlias[]> {
    const { website } = await this.getFor(user, websiteId);
    return this.store.listWebsiteDomainAliases(website.id);
  }

  async addDomainAlias(user: User, websiteId: string, input: string): Promise<WebsiteDomainAlias> {
    const { website, instance } = await this.getFor(user, websiteId);
    if (
      website.siteStatus !== 'ready' ||
      website.status !== 'published' ||
      website.customDomainStatus !== 'active' ||
      !website.customDomain ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published')
    ) {
      throw new ValidationError('Add an alias after the primary domain is active and the homepage is published');
    }
    const aliases = await this.store.listWebsiteDomainAliases(website.id);
    if (aliases.length >= MAX_WEBSITE_DOMAIN_ALIASES) {
      throw new ValidationError(`A website can have up to ${MAX_WEBSITE_DOMAIN_ALIASES} domain aliases`);
    }
    const domain = normalizeCustomDomain(input);
    const platformDomain = this.config.PROVISIONING_BASE_DOMAIN.toLowerCase();
    const platformHost = new URL(this.config.PUBLIC_BASE_URL).hostname.toLowerCase();
    if (
      domain === instance.hostname ||
      domain === website.customDomain ||
      domain.endsWith(`.${platformDomain}`) ||
      domain === platformHost ||
      domain.endsWith(`.${platformHost}`)
    ) {
      throw new ValidationError('Use a domain outside the platform-managed domains and different from the primary');
    }
    if (
      await this.store.findInstanceByHostname(domain) ||
      await this.store.findInstanceByCustomDomain(domain) ||
      await this.store.findWebsiteByCustomDomain(domain) ||
      await this.store.findWebsiteDomainAliasByDomain(domain)
    ) {
      throw new ValidationError('This domain is already assigned to a workspace or website');
    }
    try {
      const alias = await this.store.createWebsiteDomainAlias(
        website.id,
        domain,
        randomBytes(24).toString('hex'),
        website.version,
      );
      await this.store.recordAudit({
        actorUserId: user.id,
        action: 'website.domain_alias_added',
        targetType: 'website',
        targetId: website.id,
        metadata: { domain },
      });
      return alias;
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('This domain is already assigned to a workspace or website');
      }
      throw err;
    }
  }

  async verifyDomainAlias(user: User, websiteId: string, aliasId: string): Promise<void> {
    const { website } = await this.getFor(user, websiteId);
    const alias = (await this.store.listWebsiteDomainAliases(website.id))
      .find((item) => item.id === aliasId);
    if (!alias) throw new NotFoundError('Website domain alias not found');
    if (!website.customDomain || website.customDomainStatus !== 'active') {
      throw new ValidationError('The primary domain must be active before verifying an alias');
    }
    if (
      website.siteStatus !== 'ready' ||
      website.status !== 'published' ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published')
    ) {
      throw new ValidationError('Publish the homepage before verifying a domain alias');
    }
    if (!['pending', 'failed'].includes(alias.status)) {
      throw new ValidationError('This domain alias cannot be verified in its current state');
    }
    if (alias.status === 'pending' && Date.now() - alias.createdAt.getTime() >= DOMAIN_CLAIM_TTL_MS) {
      await this.store.deleteWebsiteDomainAlias(alias.id, website.version);
      throw new ValidationError('The verification challenge expired. Add the domain again to get a new TXT value.');
    }
    const txtName = `_erpnext-website-verification.${alias.domain}`;
    let records: string[][];
    try {
      records = await this.dns.resolveTxt(txtName);
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
      if (['ENODATA', 'ENOTFOUND', 'ENONAME', 'ESERVFAIL'].includes(code)) {
        throw new ValidationError('The website verification TXT record is not visible yet. Check DNS and try again after propagation.');
      }
      throw new Error(`Website DNS verification lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const expected = `erpnext-website-verification=${alias.verificationToken}`;
    if (!records.some((record) => record.join('') === expected)) {
      throw new ValidationError(`The TXT record at ${txtName} does not match the verification value`);
    }
    await this.assertDomainRoutesToPlatform(alias.domain);
    try {
      await this.store.queueWebsiteDomainAliasJob(
        website.instanceId,
        alias.id,
        'configuring',
        website.version,
        this.config.PROVISION_MAX_ATTEMPTS,
      );
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('Another website operation is in progress; try again when it finishes');
      }
      throw err;
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.domain_alias_verified',
      targetType: 'website',
      targetId: website.id,
      metadata: { domain: alias.domain },
    });
  }

  async removeDomainAlias(user: User, websiteId: string, aliasId: string): Promise<void> {
    const { website } = await this.getFor(user, websiteId);
    const alias = (await this.store.listWebsiteDomainAliases(website.id))
      .find((item) => item.id === aliasId);
    if (!alias) throw new NotFoundError('Website domain alias not found');
    if (alias.status === 'pending') {
      await this.store.deleteWebsiteDomainAlias(alias.id, website.version);
    } else if (alias.status === 'removing') {
      throw new ValidationError('This domain alias is already being removed');
    } else {
      try {
        await this.store.queueWebsiteDomainAliasJob(
          website.instanceId,
          alias.id,
          'removing',
          website.version,
          this.config.PROVISION_MAX_ATTEMPTS,
        );
      } catch (err) {
        if (err instanceof DuplicateError) {
          throw new ValidationError('Another website operation is in progress; try again when it finishes');
        }
        throw err;
      }
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.domain_alias_remove_requested',
      targetType: 'website',
      targetId: website.id,
      metadata: { domain: alias.domain },
    });
  }

  async verifyCustomDomain(user: User, websiteId: string): Promise<void> {
    const { website } = await this.getFor(user, websiteId);
    if (!website.customDomain || !website.customDomainVerificationToken) {
      throw new ValidationError('Add a website domain before verifying it');
    }
    if (
      website.siteStatus !== 'ready' ||
      website.status !== 'published' ||
      !website.pages.some((page) => page.slug === 'home' && page.status === 'published')
    ) {
      throw new ValidationError('Publish the homepage before verifying the website domain');
    }
    if (!['pending', 'failed'].includes(website.customDomainStatus ?? '')) {
      throw new ValidationError('This website domain cannot be verified in its current state');
    }
    if (
      website.customDomainStatus === 'pending' &&
      website.customDomainCreatedAt &&
      Date.now() - website.customDomainCreatedAt.getTime() >= DOMAIN_CLAIM_TTL_MS
    ) {
      await this.clearCustomDomain(website.id);
      throw new ValidationError('The verification challenge expired. Add the domain again to get a new TXT value.');
    }
    const txtName = `_erpnext-website-verification.${website.customDomain}`;
    let records: string[][];
    try {
      records = await this.dns.resolveTxt(txtName);
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
      if (['ENODATA', 'ENOTFOUND', 'ENONAME', 'ESERVFAIL'].includes(code)) {
        throw new ValidationError('The website verification TXT record is not visible yet. Check DNS and try again after propagation.');
      }
      throw new Error(`Website DNS verification lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const expected = `erpnext-website-verification=${website.customDomainVerificationToken}`;
    if (!records.some((record) => record.join('') === expected)) {
      throw new ValidationError(`The TXT record at ${txtName} does not match the verification value`);
    }
    await this.assertDomainRoutesToPlatform(website.customDomain);
    try {
      await this.store.queueWebsiteDomainJob(website.instanceId, {
        customDomainStatus: 'configuring',
        customDomainVerifiedAt: new Date(),
        customDomainError: null,
      }, this.config.PROVISION_MAX_ATTEMPTS);
    } catch (err) {
      if (err instanceof DuplicateError) {
        throw new ValidationError('Another workspace operation is in progress; try again when it finishes');
      }
      throw err;
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.custom_domain_verified',
      targetType: 'website',
      targetId: website.id,
      metadata: { domain: website.customDomain },
    });
  }

  async removeCustomDomain(user: User, websiteId: string): Promise<void> {
    const { website } = await this.getFor(user, websiteId);
    if (!website.customDomain) throw new ValidationError('This website has no custom domain to remove');
    if ((await this.store.listWebsiteDomainAliases(website.id)).length > 0) {
      throw new ValidationError('Remove all domain aliases before removing the primary domain');
    }
    if (website.customDomainStatus === 'pending') {
      await this.clearCustomDomain(website.id);
    } else {
      try {
        await this.store.queueWebsiteDomainJob(website.instanceId, {
          customDomainStatus: 'removing',
          customDomainError: null,
        }, this.config.PROVISION_MAX_ATTEMPTS);
      } catch (err) {
        if (err instanceof DuplicateError) {
          throw new ValidationError('Another workspace operation is in progress; try again when it finishes');
        }
        throw err;
      }
    }
    await this.store.recordAudit({
      actorUserId: user.id,
      action: 'website.custom_domain_remove_requested',
      targetType: 'website',
      targetId: website.id,
      metadata: { domain: website.customDomain },
    });
  }

  async publicWebsiteForDomain(domain: string): Promise<Website | null> {
    const website = await this.store.findWebsiteByCustomDomain(domain.toLowerCase());
    if (!website || website.status !== 'published' || website.customDomainStatus !== 'active') return null;
    return website;
  }

  async getBySlug(slug: string): Promise<Website | null> {
    return this.store.findWebsiteBySlug(slug);
  }

  private async clearCustomDomain(websiteId: string): Promise<void> {
    await this.store.updateWebsite(websiteId, {
      customDomain: null,
      customDomainVerificationToken: null,
      customDomainStatus: null,
      customDomainCreatedAt: null,
      customDomainVerifiedAt: null,
      customDomainError: null,
    });
  }

  private async assertDomainRoutesToPlatform(domain: string): Promise<void> {
    const target = new URL(this.config.PUBLIC_BASE_URL).hostname;
    const [domainAddresses, targetAddresses] = await Promise.all([
      this.resolveAddresses(domain),
      this.resolveAddresses(target),
    ]);
    if (domainAddresses.length === 0) {
      throw new ValidationError('The website hostname does not resolve to the platform ingress yet. Add its CNAME or A/AAAA record and retry after DNS propagation.');
    }
    if (targetAddresses.length === 0) {
      throw new Error(`The platform hostname ${target} does not resolve to an ingress address`);
    }
    const normalizedDomain = [...new Set(domainAddresses)].sort();
    const normalizedTarget = [...new Set(targetAddresses)].sort();
    if (
      normalizedDomain.length !== normalizedTarget.length ||
      normalizedDomain.some((address, index) => address !== normalizedTarget[index])
    ) {
      throw new ValidationError(`DNS for ${domain} must resolve to the platform ingress used by ${target}`);
    }
  }

  private async assertWebsiteEditable(website: Website): Promise<void> {
    const aliases = await this.store.listWebsiteDomainAliases(website.id);
    if (
      ['queued', 'provisioning', 'publishing'].includes(website.siteStatus) ||
      ['configuring', 'removing'].includes(website.customDomainStatus ?? '') ||
      aliases.some((alias) => ['configuring', 'removing'].includes(alias.status))
    ) {
      throw new ValidationError('Wait for the current website operation to finish before editing');
    }
  }

  private async resolveAddresses(hostname: string): Promise<string[]> {
    const addresses: string[] = [];
    for (const resolve of [this.dns.resolve4, this.dns.resolve6]) {
      try {
        addresses.push(...await resolve(hostname));
      } catch (err) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
        if (!['ENODATA', 'ENOTFOUND', 'ENONAME'].includes(code)) {
          throw new Error(`DNS routing lookup failed for ${hostname}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return addresses;
  }

  private slugify(value: string): string {
    return value.toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80);
  }
}
