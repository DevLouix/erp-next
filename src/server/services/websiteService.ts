import { randomBytes, randomUUID } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import type {
  Instance,
  User,
  Website,
  WebsiteInquiry,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteTemplateId,
} from '../../shared/types.js';
import {
  createTemplatePages,
  defaultWebsiteSiteSettings,
  getWebsiteTemplate,
  normalizeWebsitePages,
  normalizeWebsiteRedirects,
  normalizeWebsiteSiteSettings,
  resolveHomePageSlug,
} from '../../shared/templates.js';
import {
  importWebsiteBundleSchema,
  normalizeCustomDomain,
  updateWebsiteInquirySchema,
  WEBSITE_TEMPLATES,
  websiteInquirySchema,
  websitePageSchema,
  websiteRedirectsSchema,
  websiteSettingsSchema,
  workspacePackageImportSchema,
} from '../../shared/validation.js';
import { NotFoundError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { InstanceService } from './instanceService.js';

export interface WebsiteCRMClient {
  hasSite(siteName: string): Promise<boolean>;
  createLead(
    siteName: string,
    inquiry: { name: string; email: string; company?: string; message?: string },
  ): Promise<{ name: string | null }>;
}

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export class WebsiteService {
  private readonly uow: UnitOfWork;
  private readonly instances: InstanceService;
  private readonly eventBus: DomainEventBus;
  private readonly baseDomain: string;
  private readonly maxAttempts: number;
  private readonly verifyDns: boolean;
  private readonly inquiriesRootDir: string | null;
  private readonly bench?: WebsiteCRMClient;
  private readonly memoryInquiries = new Map<string, WebsiteInquiry[]>();

  constructor(
    uow: UnitOfWork,
    instances: InstanceService,
    eventBus: DomainEventBus,
    config: {
      baseDomain: string;
      maxAttempts: number;
      verifyDns?: boolean;
      stateDir?: string;
      bench?: WebsiteCRMClient;
    },
  ) {
    this.uow = uow;
    this.instances = instances;
    this.eventBus = eventBus;
    this.baseDomain = config.baseDomain;
    this.maxAttempts = config.maxAttempts;
    this.verifyDns = Boolean(config.verifyDns);
    this.inquiriesRootDir = config.stateDir?.trim()
      ? resolve(config.stateDir.trim(), 'inquiries')
      : null;
    this.bench = config.bench;
  }

  private resolveInquiryFile(websiteId: string): string | null {
    if (!this.inquiriesRootDir) return null;
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(websiteId)) {
      throw new ValidationError('Invalid website identifier');
    }
    const target = resolve(this.inquiriesRootDir, `${websiteId}.json`);
    const rel = relative(this.inquiriesRootDir, target);
    if (!rel || rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
      throw new ValidationError('Unsafe inquiry storage path');
    }
    return target;
  }

  private readInquiries(websiteId: string): WebsiteInquiry[] {
    const filePath = this.resolveInquiryFile(websiteId);
    if (!filePath) {
      return [...(this.memoryInquiries.get(websiteId) ?? [])];
    }
    if (!existsSync(filePath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed) ? (parsed as WebsiteInquiry[]) : [];
    } catch {
      return [];
    }
  }

  private writeInquiries(websiteId: string, rows: WebsiteInquiry[]): void {
    const sorted = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const filePath = this.resolveInquiryFile(websiteId);
    if (!filePath) {
      this.memoryInquiries.set(websiteId, sorted);
      return;
    }
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.tmp.${randomBytes(6).toString('hex')}`;
    writeFileSync(tmp, JSON.stringify(sorted, null, 2), { encoding: 'utf8', mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, filePath);
    chmodSync(filePath, 0o600);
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

  async importBundle(
    user: User,
    websiteId: string,
    rawInput: unknown,
  ): Promise<Website> {
    const website = await this.getFor(user, websiteId);
    const parsedInput = importWebsiteBundleSchema.parse(rawInput);
    const rawBundle = parsedInput.bundle;
    if (!rawBundle || typeof rawBundle !== 'object' || Array.isArray(rawBundle)) {
      throw new ValidationError('Import payload must be a JSON object');
    }

    const record = rawBundle as Record<string, unknown>;
    let candidate: Record<string, unknown> = record;
    if (record.scope === 'workspace') {
      if (!record.website || typeof record.website !== 'object' || Array.isArray(record.website)) {
        throw new ValidationError('This workspace export does not contain website pages to import');
      }
      candidate = record.website as Record<string, unknown>;
    } else if (record.website && typeof record.website === 'object' && !Array.isArray(record.website)) {
      candidate = record.website as Record<string, unknown>;
    }

    const mode = parsedInput.mode;
    let nextPages = website.pages;
    if (mode !== 'design-only') {
      if (!Array.isArray(candidate.pages) || candidate.pages.length === 0) {
        throw new ValidationError('Imported website JSON must contain a non-empty pages array');
      }
      const normalized = normalizeWebsitePages(candidate.pages).map((p) => ({
        ...p,
        id: `pg_${randomUUID().slice(0, 8)}`,
        blocks: (p.blocks ?? []).map((b) => ({
          ...b,
          id: `blk_${randomUUID().slice(0, 8)}`,
        })),
      }));
      nextPages = websitePageSchema.array().min(1).parse(normalized);
      const slugs = new Set<string>();
      for (const page of nextPages) {
        if (slugs.has(page.slug)) {
          throw new ValidationError(`Duplicate imported page slug "${page.slug}"`);
        }
        slugs.add(page.slug);
      }
    }

    let nextTitle = website.title;
    let nextTagline = website.tagline;
    let nextAccentColor = website.accentColor;
    let nextLogoUrl = website.logoUrl;
    let nextTemplateId = website.templateId;
    let nextSiteSettings = website.siteSettings;
    let nextRedirects = website.redirects;

    if (mode !== 'pages-only') {
      const candidateTitle =
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim()
          : website.title;
      const candidateTagline =
        typeof candidate.tagline === 'string' ? candidate.tagline.trim() : website.tagline;
      const candidateAccent =
        typeof candidate.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(candidate.accentColor)
          ? candidate.accentColor
          : website.accentColor;
      const candidateLogo =
        typeof candidate.logoUrl === 'string' ? candidate.logoUrl.trim() : website.logoUrl;

      const validatedSettings = websiteSettingsSchema.parse({
        title: candidateTitle,
        tagline: candidateTagline,
        accentColor: candidateAccent,
        logoUrl: candidateLogo,
        siteSettings:
          candidate.siteSettings && typeof candidate.siteSettings === 'object'
            ? candidate.siteSettings
            : undefined,
      });

      nextTitle = validatedSettings.title;
      nextTagline = validatedSettings.tagline;
      nextAccentColor = validatedSettings.accentColor;
      nextLogoUrl = validatedSettings.logoUrl;
      nextSiteSettings = normalizeWebsiteSiteSettings(
        {
          ...website.siteSettings,
          ...(validatedSettings.siteSettings ?? {}),
        },
        nextTitle,
        nextTagline,
      );

      if (
        typeof candidate.templateId === 'string' &&
        (WEBSITE_TEMPLATES as readonly string[]).includes(candidate.templateId)
      ) {
        nextTemplateId = candidate.templateId as WebsiteTemplateId;
      }

      if (Array.isArray(candidate.redirects)) {
        const cleanedRedirects = normalizeWebsiteRedirects(candidate.redirects);
        nextRedirects = websiteRedirectsSchema.parse(cleanedRedirects);
      }
    }

    const effectiveHomeSlug = resolveHomePageSlug(nextPages, nextSiteSettings?.homePageSlug);
    if (nextSiteSettings && nextSiteSettings.homePageSlug !== effectiveHomeSlug) {
      nextSiteSettings = { ...nextSiteSettings, homePageSlug: effectiveHomeSlug };
    }

    const updated = await this.uow.websites.update(
      website.id,
      {
        templateId: nextTemplateId,
        title: nextTitle,
        tagline: nextTagline,
        accentColor: nextAccentColor,
        logoUrl: nextLogoUrl,
        pages: nextPages,
        siteSettings: nextSiteSettings,
        redirects: nextRedirects,
        status: 'draft',
      },
      parsedInput.expectedVersion,
    );

    await this.enqueueWebsiteSync(updated.instanceId, updated.siteStatus);
    await this.eventBus.emit({
      type: 'website.imported',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Imported reusable website bundle into ${updated.title} (${mode})`,
      metadata: { mode, pageCount: nextPages.length, version: updated.version },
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

  async importWorkspacePackage(
    user: User,
    instanceId: string,
    rawInput: unknown,
  ): Promise<{ instance: Instance; website: Website | null; importedCompanyName: boolean }> {
    let instance = await this.instances.getFor(user, instanceId);
    const parsed = workspacePackageImportSchema.parse(rawInput);
    const rawBundle = parsed.bundle;
    if (!rawBundle || typeof rawBundle !== 'object' || Array.isArray(rawBundle)) {
      throw new ValidationError('Workspace package payload must be a JSON object');
    }

    const record = rawBundle as Record<string, unknown>;
    let importedCompanyName = false;
    if (
      parsed.importCompanyName &&
      record.scope === 'workspace' &&
      record.workspace &&
      typeof record.workspace === 'object' &&
      !Array.isArray(record.workspace)
    ) {
      const ws = record.workspace as Record<string, unknown>;
      if (typeof ws.companyName === 'string' && ws.companyName.trim().length >= 2) {
        instance = await this.uow.instances.update(instance.id, {
          companyName: ws.companyName.trim().slice(0, 80),
        });
        importedCompanyName = true;
      }
    }

    const hasWebsiteSection =
      (record.scope === 'workspace' &&
        record.website &&
        typeof record.website === 'object' &&
        !Array.isArray(record.website)) ||
      record.scope === 'website' ||
      Array.isArray(record.pages);

    if (!hasWebsiteSection) {
      return { instance, website: await this.uow.websites.findByInstanceId(instance.id), importedCompanyName };
    }

    const existingWebsite = await this.uow.websites.findByInstanceId(instance.id);
    if (existingWebsite) {
      const updated = await this.importBundle(user, existingWebsite.id, {
        expectedVersion: existingWebsite.version,
        mode: parsed.mode,
        bundle: rawBundle,
      });
      return { instance, website: updated, importedCompanyName };
    }

    if (instance.status !== 'ready') {
      throw new ValidationError('Provision the workspace first before attaching a website package');
    }

    const candidate =
      record.website && typeof record.website === 'object' && !Array.isArray(record.website)
        ? (record.website as Record<string, unknown>)
        : record;

    const templateId: WebsiteTemplateId =
      typeof candidate.templateId === 'string' &&
      (WEBSITE_TEMPLATES as readonly string[]).includes(candidate.templateId)
        ? (candidate.templateId as WebsiteTemplateId)
        : 'saas-platform';
    const template = getWebsiteTemplate(templateId);

    let nextPages: WebsitePage[];
    if (Array.isArray(candidate.pages) && candidate.pages.length > 0 && parsed.mode !== 'design-only') {
      const normalized = normalizeWebsitePages(candidate.pages).map((p) => ({
        ...p,
        id: `pg_${randomUUID().slice(0, 8)}`,
        blocks: (p.blocks ?? []).map((b) => ({
          ...b,
          id: `blk_${randomUUID().slice(0, 8)}`,
        })),
      }));
      nextPages = websitePageSchema.array().min(1).parse(normalized);
    } else {
      nextPages = createTemplatePages(template.id, () => `blk_${randomUUID().slice(0, 8)}`);
    }

    const nextTitle =
      typeof candidate.title === 'string' && candidate.title.trim()
        ? candidate.title.trim().slice(0, 120)
        : instance.companyName;
    const nextTagline =
      typeof candidate.tagline === 'string'
        ? candidate.tagline.trim().slice(0, 240)
        : template.tagline;
    const nextAccentColor =
      typeof candidate.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(candidate.accentColor)
        ? candidate.accentColor
        : template.accentColor;
    const nextLogoUrl = typeof candidate.logoUrl === 'string' ? candidate.logoUrl.trim() : '';
    const nextSiteSettings = normalizeWebsiteSiteSettings(
      {
        ...defaultWebsiteSiteSettings(nextTitle, nextTagline),
        ...(candidate.siteSettings && typeof candidate.siteSettings === 'object'
          ? (candidate.siteSettings as Record<string, unknown>)
          : {}),
        homePageSlug: resolveHomePageSlug(
          nextPages,
          (candidate.siteSettings as { homePageSlug?: string } | undefined)?.homePageSlug,
        ),
      },
      nextTitle,
      nextTagline,
    );
    const nextRedirects = Array.isArray(candidate.redirects)
      ? websiteRedirectsSchema.parse(normalizeWebsiteRedirects(candidate.redirects))
      : [];

    const validatedMeta = websiteSettingsSchema.parse({
      title: nextTitle,
      tagline: nextTagline,
      accentColor: nextAccentColor,
      logoUrl: nextLogoUrl,
      siteSettings: nextSiteSettings,
    });

    const sitePrefix = instance.siteName.split('.')[0] || 'site';
    const webHost = `${sitePrefix}-web.${this.baseDomain}`;
    const created = await this.uow.websites.create({
      instanceId: instance.id,
      siteName: webHost,
      hostname: webHost,
      slug: `${sitePrefix}-site`.slice(0, 80),
      templateId,
      title: validatedMeta.title,
      tagline: validatedMeta.tagline,
      accentColor: validatedMeta.accentColor,
      pages: nextPages,
      siteSettings: nextSiteSettings,
      redirects: nextRedirects,
    });

    const updated = validatedMeta.logoUrl
      ? await this.uow.websites.update(created.id, { logoUrl: validatedMeta.logoUrl }, created.version)
      : created;

    await this.uow.jobs.enqueue({
      instanceId: instance.id,
      type: 'website-provision',
      maxAttempts: this.maxAttempts,
    });
    await this.eventBus.emit({
      type: 'website.imported',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: updated.id,
      summary: `Imported workspace package and provisioned ${updated.title}`,
      metadata: { instanceId: instance.id, pageCount: nextPages.length, mode: parsed.mode },
    });
    return { instance, website: updated, importedCompanyName };
  }

  async submitPublicInquiry(
    websiteIdOrSlug: string,
    rawPayload: unknown,
  ): Promise<{ ok: true; websiteTitle: string; inquiryId: string }> {
    const parsed = websiteInquirySchema.parse(rawPayload);
    const all = await this.uow.websites.listAll();
    const website = all.find((w) => w.id === websiteIdOrSlug || w.slug === websiteIdOrSlug) ?? null;
    if (!website) {
      throw new NotFoundError('Website not found');
    }

    const now = new Date().toISOString();
    let record: WebsiteInquiry = {
      id: `inq_${randomBytes(6).toString('hex')}`,
      websiteId: website.id,
      instanceId: website.instanceId,
      name: parsed.name,
      email: parsed.email,
      company: parsed.company ?? '',
      message: parsed.message,
      source: parsed.source ?? 'contact',
      status: 'new',
      frappeSynced: false,
      frappeLeadName: null,
      createdAt: now,
      updatedAt: now,
    };

    if (this.bench) {
      const instance = await this.uow.instances.findById(website.instanceId);
      if (instance && instance.status === 'ready') {
        try {
          if (await this.bench.hasSite(instance.siteName)) {
            const lead = await this.bench.createLead(instance.siteName, {
              name: record.name,
              email: record.email,
              company: record.company,
              message: record.message,
            });
            record = {
              ...record,
              frappeSynced: true,
              frappeLeadName: lead.name,
            };
          }
        } catch (err) {
          console.warn(`[websites] Non-fatal ERPNext Lead sync failure for ${website.id}:`, err);
        }
      }
    }

    const existing = this.readInquiries(website.id);
    this.writeInquiries(website.id, [record, ...existing]);

    await this.eventBus.emit({
      type: 'website.inquiry_submitted',
      module: 'websites',
      targetType: 'website',
      targetId: website.id,
      summary: `New inquiry from ${record.name}${record.company ? ` (${record.company})` : ''} on ${website.title}`,
      metadata: {
        inquiryId: record.id,
        email: record.email,
        company: record.company,
        name: record.name,
        frappeSynced: record.frappeSynced,
      },
    });
    return { ok: true, websiteTitle: website.title, inquiryId: record.id };
  }

  async listInquiries(user: User, websiteId: string): Promise<WebsiteInquiry[]> {
    await this.getFor(user, websiteId);
    return this.readInquiries(websiteId);
  }

  async updateInquiryStatus(
    user: User,
    websiteId: string,
    inquiryId: string,
    rawInput: unknown,
  ): Promise<WebsiteInquiry> {
    await this.getFor(user, websiteId);
    const { status } = updateWebsiteInquirySchema.parse(rawInput);
    const rows = this.readInquiries(websiteId);
    const index = rows.findIndex((r) => r.id === inquiryId);
    if (index === -1) throw new NotFoundError('Website inquiry not found');
    const updated: WebsiteInquiry = {
      ...rows[index]!,
      status,
      updatedAt: new Date().toISOString(),
    };
    rows[index] = updated;
    this.writeInquiries(websiteId, rows);
    return updated;
  }

  async deleteInquiry(user: User, websiteId: string, inquiryId: string): Promise<void> {
    await this.getFor(user, websiteId);
    const rows = this.readInquiries(websiteId);
    const next = rows.filter((r) => r.id !== inquiryId);
    if (next.length === rows.length) {
      throw new NotFoundError('Website inquiry not found');
    }
    this.writeInquiries(websiteId, next);
  }

  async syncInquiryToFrappe(
    user: User,
    websiteId: string,
    inquiryId: string,
  ): Promise<WebsiteInquiry> {
    const website = await this.getFor(user, websiteId);
    const instance = await this.instances.getFor(user, website.instanceId);
    const rows = this.readInquiries(websiteId);
    const index = rows.findIndex((r) => r.id === inquiryId);
    if (index === -1) throw new NotFoundError('Website inquiry not found');
    const row = rows[index]!;

    if (!this.bench) {
      throw new ValidationError(
        'Direct ERPNext CRM sync requires live Frappe Bench provisioning mode',
      );
    }
    if (instance.status !== 'ready' || !(await this.bench.hasSite(instance.siteName))) {
      throw new ValidationError(`ERPNext site ${instance.siteName} is not ready yet`);
    }

    const lead = await this.bench.createLead(instance.siteName, {
      name: row.name,
      email: row.email,
      company: row.company,
      message: row.message,
    });
    const updated: WebsiteInquiry = {
      ...row,
      frappeSynced: true,
      frappeLeadName: lead.name,
      updatedAt: new Date().toISOString(),
    };
    rows[index] = updated;
    this.writeInquiries(websiteId, rows);
    await this.eventBus.emit({
      type: 'website.updated',
      module: 'websites',
      actorUserId: user.id,
      targetType: 'website',
      targetId: website.id,
      summary: `Synced lead ${row.name} into ERPNext CRM (${instance.siteName})`,
      metadata: { inquiryId: row.id, frappeLeadName: lead.name },
    });
    return updated;
  }

  async exportInquiriesCsv(user: User, websiteId: string): Promise<string> {
    await this.getFor(user, websiteId);
    const rows = this.readInquiries(websiteId);
    const header = [
      'id',
      'name',
      'email',
      'company',
      'status',
      'source',
      'frappeSynced',
      'frappeLeadName',
      'message',
      'createdAt',
    ].join(',');
    const lines = rows.map((r) =>
      [
        escapeCsvCell(r.id),
        escapeCsvCell(r.name),
        escapeCsvCell(r.email),
        escapeCsvCell(r.company),
        escapeCsvCell(r.status),
        escapeCsvCell(r.source),
        escapeCsvCell(r.frappeSynced ? 'yes' : 'no'),
        escapeCsvCell(r.frappeLeadName ?? ''),
        escapeCsvCell(r.message),
        escapeCsvCell(r.createdAt),
      ].join(','),
    );
    return [header, ...lines].join('\r\n');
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
