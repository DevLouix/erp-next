import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  chmod,
  chown,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type {
  SiteBackupPart,
  SiteBackupSettings,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
} from '../../shared/types.js';
import { resolveHomePageSlug } from '../../shared/templates.js';
import type { FrappeWebsitePage } from '../websites/renderer.js';
import { BenchCommandError, type CommandResult, type CommandRunner, redact } from './commands.js';

export interface FrappeFetchedWebPage {
  name: string;
  title?: string | null;
  route?: string | null;
  published?: number | boolean | null;
  content_type?: string | null;
  main_section_html?: string | null;
  main_section?: string | null;
  meta_title?: string | null;
  meta_description?: string | null;
  css?: string | null;
  modified?: string | null;
}

export interface BenchConfig {
  benchBin: string;
  benchPath: string;
  mariadbRootPassword: string;
  erpnextAdminPassword: string;
  mariadbHost?: string;
  erpnextApp: string;
  backupPath?: string;
}

function parseWebsiteManifest(value: unknown): {
  files: string[];
  pendingDelete: string[];
  pages: string[];
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Website publish manifest is invalid');
  }
  const manifest = value as { files?: unknown; pendingDelete?: unknown; pages?: unknown };
  const pendingDelete = manifest.pendingDelete ?? [];
  const validFiles = (files: unknown): files is string[] =>
    Array.isArray(files) &&
    files.every((file) => typeof file === 'string' && /^(?:index|[a-z0-9]+(?:-[a-z0-9]+)*)\.html$/.test(file));
  const pages = manifest.pages ?? [];
  const validPages =
    Array.isArray(pages) &&
    pages.every((page) => typeof page === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page));
  if (!validFiles(manifest.files) || !validFiles(pendingDelete) || !validPages) {
    throw new Error('Website publish manifest contains invalid file names');
  }
  return { files: manifest.files, pendingDelete, pages };
}

/**
 * Production wrapper around the Frappe `bench` CLI and S3 backup archival.
 * Every command uses array-form arguments (never shell strings) with secret redaction.
 */
export class BenchClient {
  private readonly runner: CommandRunner;
  private readonly config: BenchConfig;

  constructor(runner: CommandRunner, config: BenchConfig) {
    this.runner = runner;
    this.config = config;
  }

  private get secrets(): string[] {
    return [this.config.mariadbRootPassword, this.config.erpnextAdminPassword];
  }

  private async bench(args: string[], extraSecrets: string[] = []): Promise<CommandResult> {
    const result = await this.runner.run(this.config.benchBin, args, {
      cwd: this.config.benchPath,
    });
    return {
      ...result,
      stdout: redact(result.stdout, [...this.secrets, ...extraSecrets]),
      stderr: redact(result.stderr, [...this.secrets, ...extraSecrets]),
    };
  }

  private assertOk(result: CommandResult, description: string): void {
    if (result.code !== 0) {
      const detail = redact((result.stderr || result.stdout).trim(), this.secrets).slice(0, 500);
      throw new BenchCommandError(`${description} failed${detail ? `: ${detail}` : ''}`, result);
    }
  }

  private assertSafeSiteName(siteName: string): void {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(siteName) || siteName.includes('..')) {
      throw new Error('Invalid Frappe site name');
    }
  }

  async newSite(
    siteName: string,
    adminPassword = this.config.erpnextAdminPassword,
  ): Promise<CommandResult> {
    const args = [
      'new-site',
      siteName,
      '--admin-password',
      adminPassword,
      '--mariadb-root-password',
      this.config.mariadbRootPassword,
      '--no-mariadb-socket',
    ];
    if (this.config.mariadbHost) args.push('--db-host', this.config.mariadbHost);
    const result = await this.bench(args, [adminPassword]);
    this.assertOk(result, `Creating site ${siteName}`);
    return result;
  }

  async setAdminPassword(siteName: string, password: string): Promise<void> {
    const result = await this.bench(
      ['--site', siteName, 'set-admin-password', password],
      [password],
    );
    this.assertOk(result, `Changing Administrator password for ${siteName}`);
  }

  async listApps(siteName: string): Promise<string[]> {
    const result = await this.bench(['--site', siteName, 'list-apps']);
    this.assertOk(result, `Listing apps for ${siteName}`);
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[0] ?? line);
  }

  async installApp(siteName: string, app: string): Promise<CommandResult> {
    const result = await this.bench(['--site', siteName, 'install-app', app]);
    this.assertOk(result, `Installing ${app} on ${siteName}`);
    return result;
  }

  async ensureAppInstalled(siteName: string, app: string): Promise<void> {
    const apps = await this.listApps(siteName);
    if (apps.includes(app)) return;
    await this.installApp(siteName, app);
  }

  async setHostname(siteName: string, hostname: string): Promise<void> {
    const result = await this.bench([
      '--site',
      siteName,
      'set-config',
      'host_name',
      `https://${hostname}`,
    ]);
    this.assertOk(result, `Configuring hostname for ${siteName}`);
  }

  async hasSite(siteName: string): Promise<boolean> {
    this.assertSafeSiteName(siteName);
    const sitePath = join(this.config.benchPath, 'sites', siteName);
    try {
      const metadata = await lstat(sitePath);
      return metadata.isDirectory() && !metadata.isSymbolicLink();
    } catch {
      return false;
    }
  }

  async ensureWebsiteSite(siteName: string, hostname: string, adminPassword: string): Promise<void> {
    this.assertSafeSiteName(siteName);
    const sitePath = join(this.config.benchPath, 'sites', siteName);
    let siteExists = false;
    try {
      const metadata = await lstat(sitePath);
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
        throw new Error(`Website site path is not a regular directory: ${siteName}`);
      }
      siteExists = true;
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) throw err;
    }
    if (siteExists) await this.listApps(siteName);
    else await this.newSite(siteName, adminPassword);
    await this.setHostname(siteName, hostname);
  }

  async ensureErpAdminLanding(siteName: string): Promise<void> {
    this.assertSafeSiteName(siteName);
    if (!(await this.hasSite(siteName))) return;
    const wwwPath = join(this.config.benchPath, 'sites', siteName, 'www');
    const manifestPath = join(wwwPath, '.platform-pages.json');
    try {
      const previous = await this.readWebsiteManifest(manifestPath);
      for (const filename of [...new Set([...previous.files, ...previous.pendingDelete, 'index.html', 'home.html'])]) {
        await rm(join(wwwPath, filename), { force: true }).catch(() => undefined);
      }
      await this.atomicWrite(
        manifestPath,
        JSON.stringify({ files: [], pendingDelete: [], pages: previous.pages }),
      );
    } catch {
      await rm(join(wwwPath, 'index.html'), { force: true }).catch(() => undefined);
      await rm(join(wwwPath, 'home.html'), { force: true }).catch(() => undefined);
    }
    await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.db.set_single_value',
      '--args',
      JSON.stringify(['Website Settings', 'home_page', 'login']),
    ]).catch(() => undefined);
    await this.bench(['--site', siteName, 'clear-website-cache']).catch(() => undefined);
  }

  private async syncWebsiteSettingsToFrappe(
    siteName: string,
    effectiveHomeSlug: string,
    publishedFlag: 0 | 1,
    options: {
      siteSettings?: WebsiteSiteSettings;
      redirects?: WebsiteRedirectRule[];
      websiteTitle?: string;
      navPages?: WebsitePage[];
    },
  ): Promise<void> {
    const homePageValue = publishedFlag === 1 ? effectiveHomeSlug : 'login';
    await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.db.set_single_value',
      '--args',
      JSON.stringify(['Website Settings', 'home_page', homePageValue]),
    ]).catch(() => undefined);

    if (options.websiteTitle) {
      await this.bench([
        '--site',
        siteName,
        'execute',
        'frappe.db.set_single_value',
        '--args',
        JSON.stringify(['Website Settings', 'app_name', options.websiteTitle]),
      ]).catch(() => undefined);
    }

    const docPatch: Record<string, unknown> = {
      doctype: 'Website Settings',
      name: 'Website Settings',
      home_page: homePageValue,
    };

    if (options.siteSettings) {
      const s = options.siteSettings;
      docPatch.copyright = s.footerText || '';
      if (s.faviconUrl) {
        docPatch.favicon = s.faviconUrl;
      }
      if (s.ogImageUrl) {
        docPatch.banner_image = s.ogImageUrl;
      }
      docPatch.robots_txt = s.searchEngineIndexing
        ? 'User-agent: *\nAllow: /'
        : 'User-agent: *\nDisallow: /';

      // Global Header navigation (top_bar_items)
      if (s.showHeader === false) {
        docPatch.top_bar_items = [];
      } else {
        const pageLinks = (options.navPages ?? [])
          .filter((p) => !p.hideInNav)
          .map((p) => ({
            label: p.title,
            href: p.slug === effectiveHomeSlug ? '/' : `/${p.slug}`,
            external: false,
          }));
        const customLinks = Array.isArray(s.customNavLinks) ? s.customNavLinks : [];
        const navItems =
          s.headerNavMode === 'custom-only'
            ? customLinks
            : s.headerNavMode === 'pages-only'
              ? pageLinks
              : [...pageLinks, ...customLinks];

        docPatch.top_bar_items = navItems.map((link) => ({
          doctype: 'Top Bar Item',
          label: link.label,
          url: link.href,
          open_in_new_tab: link.external ? 1 : 0,
        }));
      }

      // Global Footer navigation (footer_items)
      if (s.showFooter === false) {
        docPatch.footer_items = [];
      } else {
        const footerItems: Array<Record<string, unknown>> = [];
        for (const col of s.footerColumns ?? []) {
          for (const link of col.links ?? []) {
            footerItems.push({
              doctype: 'Top Bar Item',
              parent_label: col.heading,
              label: link.label,
              url: link.href,
              open_in_new_tab: link.external ? 1 : 0,
            });
          }
        }
        for (const link of s.footerLinks ?? []) {
          footerItems.push({
            doctype: 'Top Bar Item',
            label: link.label,
            url: link.href,
            open_in_new_tab: link.external ? 1 : 0,
          });
        }
        if (footerItems.length > 0) {
          docPatch.footer_items = footerItems;
        }
      }
    }

    if (Array.isArray(options.redirects)) {
      docPatch.route_redirects = options.redirects
        .filter((r) => r.enabled)
        .map((r) => ({
          doctype: 'Website Route Redirect',
          source: r.sourcePath,
          target: r.targetUrl,
          redirect_http_status: r.statusCode,
        }));
    }

    await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.client.save',
      '--kwargs',
      JSON.stringify({ doc: docPatch }),
    ]).catch(() => undefined);
  }

  async publishWebsite(
    siteName: string,
    pages: FrappeWebsitePage[],
    options: {
      published?: boolean;
      deskMirrorOnly?: boolean;
      homePageSlug?: string;
      siteSettings?: WebsiteSiteSettings;
      redirects?: WebsiteRedirectRule[];
      websiteTitle?: string;
      tagline?: string;
      navPages?: WebsitePage[];
    } = {},
  ): Promise<void> {
    const deskMirrorOnly = Boolean(options.deskMirrorOnly);
    const publishedFlag: 0 | 1 = !deskMirrorOnly && options.published !== false ? 1 : 0;
    this.assertSafeSiteName(siteName);
    const unique = new Set<string>();
    for (const page of pages) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page.slug) || unique.has(page.slug)) {
        throw new Error('Website publish contains an invalid or duplicate page URL');
      }
      unique.add(page.slug);
      if (!page.html.includes(`data-website-page="${page.slug}"`)) {
        throw new Error(`Website HTML did not contain the expected page marker for ${page.slug}`);
      }
    }

    const effectiveHomeSlug =
      options.homePageSlug && unique.has(options.homePageSlug)
        ? options.homePageSlug
        : unique.has('home')
          ? 'home'
          : (pages[0]?.slug ?? 'home');

    const sitePath = join(this.config.benchPath, 'sites', siteName);
    const siteDirectory = await lstat(sitePath);
    if (!siteDirectory.isDirectory() || siteDirectory.isSymbolicLink()) {
      throw new Error(`Website site path is not a regular directory: ${siteName}`);
    }
    const wwwPath = join(sitePath, 'www');
    await mkdir(wwwPath, { recursive: true, mode: 0o755 });
    const manifestPath = join(wwwPath, '.platform-pages.json');
    const previous = await this.readWebsiteManifest(manifestPath);
    const previousSlugs = new Set([
      ...previous.pages,
      ...[...previous.files, ...previous.pendingDelete].map((filename) =>
        filename === 'index.html' ? 'home' : filename.slice(0, -'.html'.length),
      ),
    ]);

    const existingPages = await this.fetchFrappeWebPages(siteName).catch(() => []);
    const existingNameByRoute = new Map<string, string>();
    for (const fp of existingPages) {
      const normalizedRoute = (fp.route ?? '')
        .trim()
        .toLowerCase()
        .replace(/^\/+|\/+$/g, '');
      const key = !normalizedRoute || normalizedRoute === 'index' ? 'home' : normalizedRoute;
      if (key && fp.name && !existingNameByRoute.has(key)) {
        existingNameByRoute.set(key, fp.name);
      }
    }

    const documents = [
      ...pages.map((page) => ({
        doctype: 'Web Page',
        name: existingNameByRoute.get(page.slug) ?? `platform-website-${page.slug}`,
        title: page.title,
        route: page.slug,
        published: publishedFlag,
        content_type: 'HTML',
        main_section_html: page.html,
        show_title: 0,
        full_width: 1,
        insert_style: 1,
        css: page.css,
        javascript: '',
        meta_title: page.metaTitle,
        meta_description: page.metaDescription,
      })),
      ...(!deskMirrorOnly && !unique.has('home')
        ? [
            {
              doctype: 'Web Page',
              name: existingNameByRoute.get('home') ?? 'platform-website-home',
              title: 'Website not published',
              route: 'home',
              published: publishedFlag,
              content_type: 'HTML',
              main_section_html:
                '<main data-website-page="home"><section class="section"><div class="section-inner"><h1>This website is not published yet</h1><p>The owner has not published the homepage.</p></div></section></main>',
              show_title: 0,
              full_width: 1,
              insert_style: 1,
              css: 'body { margin: 0; color: #17231f; font: 16px/1.65 system-ui, sans-serif; } .section { padding: 4rem 1.5rem; } .section-inner { width: min(100%, 720px); margin: 0 auto; }',
              javascript: '',
              meta_title: 'Website not published',
              meta_description: 'This website is not published yet.',
              set_meta_tags: 0,
            },
          ]
        : []),
      ...[...previousSlugs]
        .filter((slug) => slug !== 'home' && !unique.has(slug) && existingNameByRoute.has(slug))
        .map((slug) => ({
          doctype: 'Web Page',
          name: existingNameByRoute.get(slug)!,
          title: slug,
          route: slug,
          published: 0,
          content_type: 'HTML',
          main_section_html: '',
          javascript: '',
        })),
    ];

    const filesPath = join(sitePath, 'private', 'files');
    await mkdir(filesPath, { recursive: true, mode: 0o750 });
    const importPath = await mkdtemp(join(filesPath, '.platform-website-import-'));
    const docJsonPath = join(importPath, 'website-documents.json');
    try {
      await writeFile(docJsonPath, JSON.stringify(documents), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      const imported = await this.bench(['--site', siteName, 'import-doc', docJsonPath]);
      this.assertOk(imported, `Publishing native Frappe pages for ${siteName}`);
      if (deskMirrorOnly) {
        await this.bench([
          '--site',
          siteName,
          'execute',
          'frappe.db.set_single_value',
          '--args',
          JSON.stringify(['Website Settings', 'home_page', 'login']),
        ]).catch(() => undefined);
      } else {
        await this.syncWebsiteSettingsToFrappe(siteName, effectiveHomeSlug, publishedFlag, options);
      }
      await this.bench(['--site', siteName, 'clear-website-cache']).catch(() => undefined);
    } finally {
      await rm(importPath, { recursive: true, force: true });
    }

    const writtenFiles: string[] = [];
    if (publishedFlag === 1) {
      const homePage = pages.find((p) => p.slug === effectiveHomeSlug) ?? pages[0];
      if (homePage) {
        await writeFile(join(wwwPath, 'index.html'), homePage.html, { encoding: 'utf8', mode: 0o644 });
        writtenFiles.push('index.html');
      }
      for (const page of pages) {
        const filename = `${page.slug}.html`;
        await writeFile(join(wwwPath, filename), page.html, { encoding: 'utf8', mode: 0o644 });
        writtenFiles.push(filename);
      }
    }

    for (const filename of [...new Set([...previous.files, ...previous.pendingDelete, ...(deskMirrorOnly ? ['index.html', 'home.html'] : [])])]) {
      if (!writtenFiles.includes(filename)) {
        await rm(join(wwwPath, filename), { force: true }).catch(() => undefined);
      }
    }
    await this.atomicWrite(
      manifestPath,
      JSON.stringify({ files: writtenFiles, pendingDelete: [], pages: [...unique] }),
    );
  }

  async fetchFrappeWebPages(siteName: string): Promise<FrappeFetchedWebPage[]> {
    this.assertSafeSiteName(siteName);
    const kwargs = JSON.stringify({
      fields: [
        'name',
        'title',
        'route',
        'published',
        'content_type',
        'main_section_html',
        'main_section',
        'meta_title',
        'meta_description',
        'css',
        'modified',
      ],
      limit_page_length: 500,
    });
    const result = await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.get_all',
      '--args',
      '["Web Page"]',
      '--kwargs',
      kwargs,
    ]);
    this.assertOk(result, `Fetching Web Pages from ${siteName}`);
    const out = result.stdout.trim();
    const startIdx = out.indexOf('[');
    if (startIdx === -1) return [];
    try {
      const parsed = JSON.parse(out.slice(startIdx)) as unknown;
      return Array.isArray(parsed) ? (parsed as FrappeFetchedWebPage[]) : [];
    } catch {
      return [];
    }
  }

  private async readWebsiteManifest(
    filePath: string,
  ): Promise<{ files: string[]; pendingDelete: string[]; pages: string[] }> {
    try {
      const metadata = await lstat(filePath);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('Website publish manifest is not a regular file');
      }
      const parsed = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
      return parseWebsiteManifest(parsed);
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
        return { files: [], pendingDelete: [], pages: [] };
      }
      throw err;
    }
  }

  private async atomicWrite(filePath: string, contents: string): Promise<void> {
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, contents, { encoding: 'utf8', mode: 0o644, flag: 'wx' });
      await rename(temporary, filePath);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async addDomain(siteName: string, domain: string): Promise<void> {
    this.assertSafeSiteName(siteName);
    this.assertSafeSiteName(domain);
    const result = await this.bench(['setup', 'add-domain', domain, '--site', siteName]);
    if (result.code !== 0) {
      const combined = `${result.stderr}\n${result.stdout}`.toLowerCase();
      if (!combined.includes('already') && !combined.includes('exists')) {
        this.assertOk(result, `Adding custom domain ${domain} to ${siteName}`);
      }
    }

    // Ensure frappe-frontend (FRAPPE_SITE_NAME_HEADER=$host) and frappe-backend resolve the custom domain
    if (domain !== siteName) {
      const linkPath = join(this.config.benchPath, 'sites', domain);
      try {
        const meta = await lstat(linkPath);
        if (meta.isSymbolicLink()) {
          const target = await readlink(linkPath);
          if (target !== siteName) {
            await rm(linkPath, { force: true });
            await symlink(siteName, linkPath);
          }
        }
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
          await symlink(siteName, linkPath);
        }
      }
    }
  }

  async removeDomain(siteName: string, domain: string): Promise<void> {
    this.assertSafeSiteName(siteName);
    this.assertSafeSiteName(domain);
    if (domain !== siteName) {
      const linkPath = join(this.config.benchPath, 'sites', domain);
      try {
        const meta = await lstat(linkPath);
        if (meta.isSymbolicLink() && (await readlink(linkPath)) === siteName) {
          await rm(linkPath, { force: true });
        }
      } catch {
        // ignore if missing
      }
    }
    const result = await this.bench(['setup', 'remove-domain', domain, '--site', siteName]);
    if (result.code !== 0) {
      const combined = `${result.stderr}\n${result.stdout}`.toLowerCase();
      if (!combined.includes('does not exist') && !combined.includes('not found')) {
        this.assertOk(result, `Removing custom domain ${domain} from ${siteName}`);
      }
    }
  }

  async configureRouting(): Promise<void> {
    const setup = await this.bench(['setup', 'nginx']);
    this.assertOk(setup, 'Regenerating nginx configuration');
  }

  async dropSite(siteName: string): Promise<CommandResult> {
    this.assertSafeSiteName(siteName);
    const result = await this.bench([
      'drop-site',
      siteName,
      '--force',
      '--no-backup',
      '--mariadb-root-password',
      this.config.mariadbRootPassword,
    ]);
    this.assertOk(result, `Deleting site ${siteName}`);
    return result;
  }

  async dropSiteIfExists(siteName: string): Promise<void> {
    this.assertSafeSiteName(siteName);
    try {
      const metadata = await lstat(join(this.config.benchPath, 'sites', siteName));
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
        throw new Error(`Frappe site path is not a regular directory: ${siteName}`);
      }
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return;
      throw err;
    }
    await this.dropSite(siteName);
  }

  async backupSite(siteName: string): Promise<SiteBackupPart[]> {
    this.assertSafeSiteName(siteName);
    const sourceDir = join(this.config.benchPath, 'sites', siteName, 'private', 'backups');
    const backupRoot = this.config.backupPath ?? join(this.config.benchPath, 'archived-backups');
    const startedAt = Date.now();
    const result = await this.bench(['--site', siteName, 'backup', '--with-files']);
    this.assertOk(result, `Backing up site ${siteName}`);

    const candidates = await Promise.all(
      (await readdir(sourceDir, { withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const metadata = await stat(join(sourceDir, entry.name));
          const kind = this.backupPartKind(entry.name);
          return {
            name: entry.name,
            kind,
            modifiedAt: metadata.mtimeMs,
            sizeBytes: metadata.size,
          };
        }),
    );

    const created = candidates.filter((file) => file.modifiedAt >= startedAt - 5_000);
    const selected = (['database', 'public-files', 'private-files', 'site-config'] as const)
      .map((kind) =>
        created
          .filter((file) => file.kind === kind)
          .sort((a, b) => b.modifiedAt - a.modifiedAt)[0],
      )
      .filter((file): file is NonNullable<typeof file> => file !== undefined);

    const requiredKinds = ['database', 'public-files', 'private-files', 'site-config'] as const;
    const missingKinds = requiredKinds.filter(
      (kind) => !selected.some((file) => file.kind === kind),
    );
    if (missingKinds.length > 0) {
      throw new Error(
        `Bench backup for ${siteName} is missing required archives: ${missingKinds.join(', ')}`,
      );
    }

    const destinationDir = join(backupRoot, siteName, `${Date.now()}-${randomUUID()}`);
    const stagingDir = `${destinationDir}.partial`;
    await mkdir(dirname(destinationDir), { recursive: true });
    await mkdir(stagingDir);
    try {
      const parts = await Promise.all(
        selected.map(async (file) => {
          const destination = join(stagingDir, file.name);
          await copyFile(join(sourceDir, file.name), destination);
          await chmod(destination, 0o600);
          const copied = await stat(destination);
          return {
            kind: file.kind!,
            relativePath: relative(backupRoot, join(destinationDir, file.name)),
            sizeBytes: copied.size,
          };
        }),
      );
      await rename(stagingDir, destinationDir);
      return parts;
    } catch (err) {
      await rm(stagingDir, { recursive: true, force: true });
      throw err;
    }
  }

  private backupPartKind(name: string): SiteBackupPart['kind'] | null {
    if (/-private-files(?:-enc)?\.tar(?:\.gz)?$/.test(name)) return 'private-files';
    if (/-files(?:-enc)?\.tar(?:\.gz)?$/.test(name)) return 'public-files';
    if (/-database(?:-enc)?\.sql\.gz$/.test(name)) return 'database';
    if (/-site_config_backup(?:-enc)?\.json$/.test(name)) return 'site-config';
    return null;
  }

  async uploadBackup(
    siteName: string,
    backupId: string,
    parts: SiteBackupPart[],
    target: Pick<SiteBackupSettings, 's3Endpoint' | 's3Bucket' | 's3Region'>,
    credentials: { accessKeyId: string; secretAccessKey: string },
  ): Promise<SiteBackupPart[]> {
    const endpoint = target.s3Endpoint;
    const bucket = target.s3Bucket;
    const region = target.s3Region;
    if (!endpoint || !bucket || !region) {
      throw new Error('S3 backup target is incomplete');
    }
    const backupRoot = this.config.backupPath ?? join(this.config.benchPath, 'archived-backups');
    const client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials,
    });
    try {
      return await Promise.all(
        parts.map(async (part) => {
          const artifactPath = resolve(backupRoot, part.relativePath);
          const relativePath = relative(backupRoot, artifactPath);
          if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
            throw new Error('Invalid local backup artifact path');
          }
          const key = `erpnext-backups/${siteName}/${backupId}/${basename(artifactPath)}`;
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: createReadStream(artifactPath),
              ContentLength: part.sizeBytes,
              ServerSideEncryption: 'AES256',
            }),
          );
          return { ...part, s3ObjectKey: key };
        }),
      );
    } finally {
      client.destroy();
    }
  }

  async restoreSite(
    siteName: string,
    backupId: string,
    parts: SiteBackupPart[],
    adminPassword: string,
    target: Pick<SiteBackupSettings, 's3Endpoint' | 's3Bucket' | 's3Region'> | null,
    credentials: { accessKeyId: string; secretAccessKey: string } | null,
  ): Promise<void> {
    this.assertSafeSiteName(siteName);
    if (!/^[A-Za-z0-9_-]+$/.test(backupId)) throw new Error('Invalid backup ID for restore');
    const requiredKinds = ['database', 'public-files', 'private-files'] as const;
    const files = new Map<SiteBackupPart['kind'], string>();
    for (const kind of requiredKinds) {
      const part = parts.find((candidate) => candidate.kind === kind);
      if (!part) throw new Error(`Backup is missing the required ${kind} archive`);
      files.set(kind, await this.ensureRestoreFile(siteName, backupId, part, target, credentials));
    }
    const result = await this.bench(
      [
        '--site',
        siteName,
        'restore',
        files.get('database')!,
        '--with-public-files',
        files.get('public-files')!,
        '--with-private-files',
        files.get('private-files')!,
        '--db-root-username',
        'root',
        '--db-root-password',
        this.config.mariadbRootPassword,
        '--admin-password',
        adminPassword,
      ],
      [adminPassword],
    );
    this.assertOk(result, `Restoring site ${siteName}`);
  }

  private async ensureRestoreFile(
    siteName: string,
    backupId: string,
    part: SiteBackupPart,
    target: Pick<SiteBackupSettings, 's3Endpoint' | 's3Bucket' | 's3Region'> | null,
    credentials: { accessKeyId: string; secretAccessKey: string } | null,
  ): Promise<string> {
    const backupRoot = resolve(this.config.backupPath ?? join(this.config.benchPath, 'archived-backups'));
    const artifactPath = resolve(backupRoot, part.relativePath);
    const fromRoot = relative(backupRoot, artifactPath);
    if (!fromRoot || fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      throw new Error('Invalid backup file path');
    }
    try {
      const metadata = await lstat(artifactPath);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('Backup artifact is not a regular file');
      }
      if (metadata.size !== part.sizeBytes) {
        throw new Error('Backup artifact size does not match its recorded size');
      }
      return artifactPath;
    } catch (err) {
      if (!(err instanceof Error) || !('code' in err) || err.code !== 'ENOENT') throw err;
    }
    if (
      !part.s3ObjectKey ||
      !target?.s3Endpoint ||
      !target.s3Bucket ||
      !target.s3Region ||
      !credentials
    ) {
      throw new Error(`Local ${part.kind} backup is missing and no usable S3 copy is configured`);
    }
    const expectedKey = `erpnext-backups/${siteName}/${backupId}/${basename(artifactPath)}`;
    if (part.s3ObjectKey !== expectedKey) {
      throw new Error('S3 backup object key does not match the expected site and backup');
    }
    const client = new S3Client({
      endpoint: target.s3Endpoint,
      region: target.s3Region,
      forcePathStyle: true,
      credentials,
    });
    const temporaryPath = `${artifactPath}.${randomUUID()}.partial`;
    try {
      await mkdir(dirname(artifactPath), { recursive: true, mode: 0o700 });
      const response = await client.send(
        new GetObjectCommand({ Bucket: target.s3Bucket, Key: part.s3ObjectKey }),
      );
      if (!(response.Body instanceof Readable)) {
        throw new Error('S3 returned a non-streaming backup artifact');
      }
      await pipeline(response.Body, createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 }));
      const metadata = await stat(temporaryPath);
      if (metadata.size !== part.sizeBytes) {
        throw new Error('Downloaded S3 backup size does not match its recorded size');
      }
      await rename(temporaryPath, artifactPath);
      return artifactPath;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not download ${part.kind} backup from S3: ${redact(message, [
          credentials.accessKeyId,
          credentials.secretAccessKey,
        ])}`,
      );
    } finally {
      await rm(temporaryPath, { force: true });
      client.destroy();
    }
  }

  async writeSiteFile(
    siteName: string,
    visibility: 'public' | 'private',
    rawFilename: string,
    content: Buffer,
  ): Promise<{ filename: string; siteUrl: string; sizeBytes: number }> {
    this.assertSafeSiteName(siteName);
    const sitePath = join(this.config.benchPath, 'sites', siteName);
    const siteMeta = await lstat(sitePath);
    if (!siteMeta.isDirectory() || siteMeta.isSymbolicLink()) {
      throw new Error(`Frappe site directory does not exist for ${siteName}`);
    }

    const base = basename(rawFilename)
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^\.+/, '')
      .slice(0, 140);
    const filename = base || `asset-${randomUUID().slice(0, 8)}`;
    const subDir = visibility === 'public' ? join('public', 'files') : join('private', 'files');
    const filesDir = resolve(sitePath, subDir);
    await mkdir(filesDir, { recursive: true, mode: 0o755 });
    await chown(filesDir, 1000, 0).catch(() => undefined);

    const targetPath = resolve(filesDir, filename);
    const rel = relative(filesDir, targetPath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || rel.includes('\\')) {
      throw new Error('Unsafe Frappe site file destination path');
    }

    const tempPath = `${targetPath}.${randomUUID()}.tmp`;
    const fileMode = visibility === 'public' ? 0o644 : 0o640;
    try {
      await writeFile(tempPath, content, { mode: fileMode, flag: 'wx' });
      await rename(tempPath, targetPath);
      await chown(targetPath, 1000, 0).catch(() => undefined);
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }

    const siteUrl = visibility === 'public' ? `/files/${filename}` : `/private/files/${filename}`;
    // Best-effort register in Frappe File DocType so it appears inside ERPNext Desk File Manager
    await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.client.insert',
      '--args',
      JSON.stringify([
        {
          doctype: 'File',
          file_name: filename,
          file_url: siteUrl,
          is_private: visibility === 'private' ? 1 : 0,
        },
      ]),
    ]).catch(() => undefined);

    return {
      filename,
      siteUrl,
      sizeBytes: content.byteLength,
    };
  }

  async listSiteFiles(
    siteName: string,
  ): Promise<
    Array<{
      name: string;
      visibility: 'public' | 'private';
      sizeBytes: number;
      updatedAt: string;
      siteUrl: string;
    }>
  > {
    this.assertSafeSiteName(siteName);
    const results: Array<{
      name: string;
      visibility: 'public' | 'private';
      sizeBytes: number;
      updatedAt: string;
      siteUrl: string;
    }> = [];

    for (const visibility of ['public', 'private'] as const) {
      const filesDir = join(this.config.benchPath, 'sites', siteName, visibility, 'files');
      try {
        const entries = await readdir(filesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || entry.name.startsWith('.')) continue;
          const fileStat = await lstat(join(filesDir, entry.name)).catch(() => null);
          if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink()) continue;
          results.push({
            name: entry.name,
            visibility,
            sizeBytes: fileStat.size,
            updatedAt: new Date(fileStat.mtimeMs).toISOString(),
            siteUrl:
              visibility === 'public'
                ? `/files/${encodeURIComponent(entry.name)}`
                : `/private/files/${encodeURIComponent(entry.name)}`,
          });
        }
      } catch {
        // Directory may not exist yet for new sites
      }
    }

    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createLead(
    siteName: string,
    inquiry: { name: string; email: string; company?: string; message?: string },
  ): Promise<{ name: string | null }> {
    this.assertSafeSiteName(siteName);
    const doc = {
      doctype: 'Lead',
      lead_name: inquiry.name.slice(0, 140),
      email_id: inquiry.email.slice(0, 140),
      ...(inquiry.company ? { company_name: inquiry.company.slice(0, 140) } : {}),
      status: 'Lead',
    };
    const result = await this.bench([
      '--site',
      siteName,
      'execute',
      'frappe.client.insert',
      '--kwargs',
      JSON.stringify({ doc }),
    ]);
    this.assertOk(result, `Creating CRM Lead on ${siteName}`);

    let leadName: string | null = null;
    try {
      const lines = result.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (lines[i]!.startsWith('{')) {
          const parsed = JSON.parse(lines[i]!) as { name?: unknown };
          if (typeof parsed.name === 'string' && parsed.name.trim()) {
            leadName = parsed.name.trim();
          }
          break;
        }
      }
    } catch {
      // Ignore parse differences across bench output formatting
    }

    if (leadName && inquiry.message) {
      await this.bench([
        '--site',
        siteName,
        'execute',
        'frappe.client.insert',
        '--kwargs',
        JSON.stringify({
          doc: {
            doctype: 'Comment',
            comment_type: 'Comment',
            reference_doctype: 'Lead',
            reference_name: leadName,
            content: inquiry.message.slice(0, 2000),
          },
        }),
      ]).catch(() => undefined);
    }

    return { name: leadName };
  }
}
