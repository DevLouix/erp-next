import { randomBytes, randomUUID } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import type { User, Website, WebsitePage, WebsiteRedirectRule, WebsiteTemplateId } from '../../shared/types.js';
import {
  createTemplatePages,
  defaultWebsiteSiteSettings,
  getWebsiteTemplate,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import {
  normalizeCustomDomain,
  websiteInquirySchema,
  websitePageSchema,
  websiteRedirectsSchema,
  websiteSettingsSchema,
} from '../../shared/validation.js';
import { NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { InstanceService } from './instanceService.js';

export class WebsiteService {
  private readonly uow: UnitOfWork;
  private readonly instances: InstanceService;
  private readonly eventBus: DomainEventBus;
  private readonly baseDomain: string;
  private readonly maxAttempts: number;
  private readonly verifyDns: boolean;

  constructor(
    uow: UnitOfWork,
    instances: InstanceService,
    eventBus: DomainEventBus,
    config: { baseDomain: string; maxAttempts: number; verifyDns?: boolean },
  ) {
    this.uow = uow;
    this.instances = instances;
    this.eventBus = eventBus;
    this.baseDomain = config.baseDomain;
    this.maxAttempts = config.maxAttempts;
    this.verifyDns = Boolean(config.verifyDns);
  }

  async listVisible(user: User): Promise<Website[]> {
    const [websites, ownedInstances] = await Promise.all([
      this.uow.websites.listAll(),
      this.instances.listFor(user),
    ]);
    const ownedIds = new Set(ownedInstances.map((i) => i.id));
    return websites.filter((w) => ownedIds.has(w.instanceId));
  }

  async getForInstance(user: User, instanceId: string): Promise<Website | null> {
    await this.instances.getFor(user, instanceId);
    return this.uow.websites.findByInstanceId(instanceId);
  }

  async getFor(user: User, websiteId: string): Promise<Website> {
    const website = await this.uow.websites.findById(websiteId);
    if (!website) throw new NotFoundError('Website not found');
    await this.instances.getFor(user, website.instanceId);
    return website;
  }

  async create(user: User, instanceId: string, templateId: WebsiteTemplateId): Promise<Website> {
    const instance = await this.instances.getFor(user, instanceId);
    if (instance.status !== 'ready') {
      throw new ValidationError('Provision a website after the ERP workspace is ready');
    }
    const existing = await this.uow.websites.findByInstanceId(instanceId);
    if (existing) {
      throw new ValidationError('This workspace already has an attached website');
    }

    const template = getWebsiteTemplate(templateId);
    const pages = createTemplatePages(template.id, () => `blk_${randomUUID().slice(0, 8)}`);
    const slug = `${instance.siteName.split('.')[0]}-site`.slice(0, 80);
    const webHost = `${instance.siteName.split('.')[0]}-web.${this.baseDomain}`;
    const initialTagline = template.tagline || 'Connected directly to your ERPNext operational core.';
    const initialSiteSettings = normalizeWebsiteSiteSettings(
      {
        ...defaultWebsiteSiteSettings(instance.companyName, initialTagline),
        ...template.recommendedSettings,
        homePageSlug: resolveHomePageSlug(pages, template.recommendedSettings.homePageSlug),
      },
      instance.companyName,
      initialTagline,
    );

    const website = await this.uow.websites.create({
      instanceId: instance.id,
      siteName: webHost,
      hostname: webHost,
      slug,
      templateId: template.id,
      title: instance.companyName,
      tagline: initialTagline,
      accentColor: template.accentColor,
      pages,
      siteSettings: initialSiteSettings,
      redirects: [],
    });

    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'website-provision',
      maxAttempts: this.maxAttempts,
    });

    await this.eventBus.emit({
      type: 'website.created',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Created ${template.name} website for ${instance.companyName}`,
      metadata: { templateId: template.id, pages: website.pages.length },
    });

    return website;
  }

  private async enqueueWebsiteSync(instanceId: string, siteStatus: Website['siteStatus']): Promise<void> {
    if (siteStatus === 'queued') return;
    await this.uow.jobs.enqueue({
      instanceId,
      type: 'website-sync',
      maxAttempts: this.maxAttempts,
    });
  }

  async switchTemplate(
    user: User,
    websiteId: string,
    templateId: WebsiteTemplateId,
    expectedVersion: number,
  ): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const template = getWebsiteTemplate(templateId);
    const nextPages = createTemplatePages(template.id, () => `blk_${randomUUID().slice(0, 8)}`);
    const nextSettings = normalizeWebsiteSiteSettings(
      {
        ...website.siteSettings,
        ...template.recommendedSettings,
        homePageSlug: resolveHomePageSlug(nextPages, template.recommendedSettings.homePageSlug),
      },
      website.title,
      template.tagline || website.tagline,
    );
    const updated = await this.uow.websites.update(
      website.id,
      {
        templateId: template.id,
        accentColor: template.accentColor,
        tagline: website.tagline || template.tagline,
        pages: nextPages,
        siteSettings: nextSettings,
        status: 'draft',
      },
      expectedVersion,
    );
    await this.enqueueWebsiteSync(updated.instanceId, updated.siteStatus);
    await this.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Switched ${updated.title} template to ${template.name}`,
      metadata: { templateId: template.id, version: updated.version },
    });
    return updated;
  }

  async updateSettings(
    user: User,
    websiteId: string,
    rawSettings: unknown,
    expectedVersion: number,
  ): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const settings = websiteSettingsSchema.parse(rawSettings);
    const mergedSiteSettings = settings.siteSettings
      ? normalizeWebsiteSiteSettings(
          { ...website.siteSettings, ...settings.siteSettings },
          settings.title,
          settings.tagline,
        )
      : website.siteSettings;
    if (
      mergedSiteSettings.homePageSlug &&
      !website.pages.some((p) => p.slug === mergedSiteSettings.homePageSlug)
    ) {
      throw new ValidationError(
        `Home page slug "/${mergedSiteSettings.homePageSlug}" does not exist on this site`,
      );
    }

    const updated = await this.uow.websites.update(
      website.id,
      {
        title: settings.title,
        tagline: settings.tagline,
        accentColor: settings.accentColor,
        logoUrl: settings.logoUrl,
        siteSettings: mergedSiteSettings,
      },
      expectedVersion,
    );
    await this.enqueueWebsiteSync(updated.instanceId, updated.siteStatus);
    await this.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Updated site settings for ${updated.title} (v${updated.version})`,
      metadata: { version: updated.version },
    });
    return updated;
  }

  async updatePages(
    user: User,
    websiteId: string,
    rawPages: unknown,
    expectedVersion: number,
  ): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const pages: WebsitePage[] = websitePageSchema.array().min(1).parse(rawPages);
    const slugs = new Set<string>();
    for (const page of pages) {
      if (slugs.has(page.slug)) {
        throw new ValidationError(`Duplicate page slug "${page.slug}"`);
      }
      slugs.add(page.slug);
    }

    const effectiveHome = resolveHomePageSlug(pages, website.siteSettings?.homePageSlug);
    const nextSiteSettings =
      website.siteSettings && website.siteSettings.homePageSlug !== effectiveHome
        ? { ...website.siteSettings, homePageSlug: effectiveHome }
        : website.siteSettings;

    const updated = await this.uow.websites.update(
      website.id,
      { pages, ...(nextSiteSettings ? { siteSettings: nextSiteSettings } : {}) },
      expectedVersion,
    );
    await this.enqueueWebsiteSync(updated.instanceId, updated.siteStatus);
    await this.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Saved ${pages.length} page(s) on ${updated.title} (v${updated.version})`,
      metadata: { pageCount: pages.length, version: updated.version },
    });
    return updated;
  }

  async updateRedirects(
    user: User,
    websiteId: string,
    rawRedirects: unknown,
    expectedVersion: number,
  ): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const redirects: WebsiteRedirectRule[] = websiteRedirectsSchema.parse(rawRedirects);
    const updated = await this.uow.websites.update(website.id, { redirects }, expectedVersion);
    await this.enqueueWebsiteSync(updated.instanceId, updated.siteStatus);
    await this.eventBus.emit({
      type: 'website.redirects_updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Updated ${redirects.length} URL redirect rule(s) for ${updated.title}`,
      metadata: { count: redirects.length, version: updated.version },
    });
    return updated;
  }

  async submitPublicInquiry(
    websiteIdOrSlug: string,
    rawPayload: unknown,
  ): Promise<{ ok: true; websiteTitle: string }> {
    const inquiry = websiteInquirySchema.parse(rawPayload);
    const all = await this.uow.websites.listAll();
    const website = all.find((w) => w.id === websiteIdOrSlug || w.slug === websiteIdOrSlug) ?? null;
    if (!website) {
      throw new NotFoundError('Website not found');
    }
    await this.eventBus.emit({
      type: 'website.inquiry_submitted',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `New inquiry from ${inquiry.name}${inquiry.company ? ` (${inquiry.company})` : ''} on ${website.title}`,
      metadata: {
        email: inquiry.email,
        company: inquiry.company,
        name: inquiry.name,
      },
    });
    return { ok: true, websiteTitle: website.title };
  }

  async syncWithFrappe(user: User, websiteId: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    await this.uow.jobs.enqueue({
      instanceId: website.instanceId,
      type: 'website-sync',
      maxAttempts: this.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Queued two-way Frappe sync for ${website.title}`,
      metadata: { version: website.version },
    });
    return website;
  }

  async publish(user: User, websiteId: string, expectedVersion: number): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const updated = await this.uow.websites.update(
      website.id,
      { status: 'publishing' },
      expectedVersion,
    );
    await this.uow.jobs.enqueue({
      instanceId: website.instanceId,
      type: 'website-publish',
      maxAttempts: this.maxAttempts,
    });
    return updated;
  }

  private async assertDomainAvailable(domain: string, excludeWebsiteId?: string): Promise<void> {
    if (domain.endsWith(`.${this.baseDomain}`) || domain === this.baseDomain) {
      throw new ValidationError('Custom domain cannot be inside the platform base domain');
    }
    const [allInstances, allWebsites] = await Promise.all([
      this.uow.instances.listAll(),
      this.uow.websites.listAll(),
    ]);
    if (allInstances.some((inst) => inst.customDomain === domain)) {
      throw new ValidationError(`Domain ${domain} is already attached to an ERP workspace`);
    }
    for (const site of allWebsites) {
      if (site.id !== excludeWebsiteId && site.customDomain === domain) {
        throw new ValidationError(`Domain ${domain} is already attached to another website`);
      }
      if (site.domainAliases.some((a) => a.domain === domain)) {
        throw new ValidationError(`Domain ${domain} is already configured as a website alias`);
      }
    }
  }

  async attachCustomDomain(user: User, websiteId: string, rawDomain: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    let domain: string;
    try {
      domain = normalizeCustomDomain(rawDomain);
    } catch (err) {
      throw new ValidationError(err instanceof Error ? err.message : 'Invalid domain');
    }
    await this.assertDomainAvailable(domain, website.id);
    const token = `erpnext-web=${randomBytes(8).toString('hex')}`;
    const updated = await this.uow.websites.update(website.id, {
      customDomain: domain,
      customDomainVerificationToken: token,
      customDomainStatus: 'pending',
      customDomainCreatedAt: new Date().toISOString(),
      customDomainVerifiedAt: null,
      customDomainError: null,
    });
    await this.eventBus.emit({
      type: 'website.domain_updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Requested primary domain ${domain} for ${website.title}`,
      metadata: { customDomain: domain },
    });
    return updated;
  }

  private async assertWebsiteDnsVerified(domain: string, token: string): Promise<void> {
    if (!this.verifyDns) return;
    const txtName = `_erpnext-website-verification.${domain}`;
    let records: string[][];
    try {
      records = await resolveTxt(txtName);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (['ENODATA', 'ENOTFOUND', 'ENONAME', 'ESERVFAIL'].includes(code)) {
        throw new ValidationError(
          `DNS TXT record at ${txtName} is not visible yet. Check propagation and retry.`,
        );
      }
      throw err;
    }
    if (!records.some((r) => r.join('').includes(token))) {
      throw new ValidationError(`TXT record at ${txtName} does not match verification token`);
    }
  }

  async verifyCustomDomain(user: User, websiteId: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    if (!website.customDomain) {
      throw new ValidationError('No custom domain configured on this website');
    }
    if (website.customDomainVerificationToken) {
      await this.assertWebsiteDnsVerified(
        website.customDomain,
        website.customDomainVerificationToken,
      );
    }
    const updated = await this.uow.websites.update(website.id, {
      customDomainStatus: 'configuring',
      customDomainVerifiedAt: new Date().toISOString(),
    });
    await this.uow.jobs.enqueue({
      instanceId: website.instanceId,
      type: 'website-domain',
      maxAttempts: this.maxAttempts,
    });
    return updated;
  }

  async detachCustomDomain(user: User, websiteId: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    if (!website.customDomain) return website;
    const updated = await this.uow.websites.update(website.id, {
      customDomainStatus: 'removing',
    });
    await this.uow.jobs.enqueue({
      instanceId: website.instanceId,
      type: 'website-domain',
      maxAttempts: this.maxAttempts,
    });
    return updated;
  }

  async addAlias(user: User, websiteId: string, rawDomain: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    if (website.domainAliases.length >= 20) {
      throw new ValidationError('Maximum of 20 domain aliases per website reached');
    }
    let domain: string;
    try {
      domain = normalizeCustomDomain(rawDomain);
    } catch (err) {
      throw new ValidationError(err instanceof Error ? err.message : 'Invalid domain');
    }
    if (website.customDomain === domain) {
      throw new ValidationError('Domain alias cannot match the primary custom domain');
    }
    await this.assertDomainAvailable(domain);
    const token = `erpnext-alias=${randomBytes(6).toString('hex')}`;
    await this.uow.websites.addAlias(website.id, domain, token);
    await this.eventBus.emit({
      type: 'website.alias_added',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Added domain alias ${domain} to ${website.title}`,
      metadata: { domain },
    });
    return this.getFor(user, website.id);
  }

  async verifyAlias(user: User, websiteId: string, aliasId: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const alias = website.domainAliases.find((a) => a.id === aliasId);
    if (!alias) throw new NotFoundError('Domain alias not found');
    await this.assertWebsiteDnsVerified(alias.domain, alias.verificationToken);
    await this.uow.websites.updateAlias(alias.id, { status: 'configuring' });
    await this.uow.jobs.enqueue({
      instanceId: website.instanceId,
      type: 'website-domain-alias',
      aliasId: alias.id,
      maxAttempts: this.maxAttempts,
    });
    return this.getFor(user, website.id);
  }

  async removeAlias(user: User, websiteId: string, aliasId: string): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const alias = website.domainAliases.find((a) => a.id === aliasId);
    if (!alias) throw new NotFoundError('Domain alias not found');

    if (alias.status === 'active' || alias.status === 'configuring' || alias.status === 'removing') {
      await this.uow.websites.updateAlias(alias.id, { status: 'removing' });
      await this.uow.jobs.enqueue({
        instanceId: website.instanceId,
        type: 'website-domain-alias',
        aliasId: alias.id,
        maxAttempts: this.maxAttempts,
      });
    } else {
      await this.uow.websites.removeAlias(website.id, alias.id);
    }
    await this.eventBus.emit({
      type: 'website.alias_removed',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Removed domain alias ${alias.domain} from ${website.title}`,
      metadata: { aliasId, domain: alias.domain },
    });
    return this.getFor(user, website.id);
  }
}
