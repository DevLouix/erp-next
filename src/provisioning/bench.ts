import { createReadStream } from 'node:fs';
import { createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { CommandRunner, CommandResult } from './commands.js';
import { BenchCommandError, redact } from './commands.js';
import type { SiteBackupPart, SiteBackupSettings } from '../domain/types.js';
import type { FrappeWebsitePage } from '../websites/renderer.js';

export interface BenchConfig {
  benchBin: string;
  benchPath: string;
  mariadbRootPassword: string;
  erpnextAdminPassword: string;
  mariadbHost?: string;
  erpnextApp: string;
  backupPath?: string;
}

function parseWebsiteManifest(value: unknown): { files: string[]; pendingDelete: string[]; pages: string[] } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Website publish manifest is invalid');
  }
  const manifest = value as { files?: unknown; pendingDelete?: unknown; pages?: unknown };
  const pendingDelete = manifest.pendingDelete ?? [];
  const validFiles = (files: unknown): files is string[] =>
    Array.isArray(files) &&
    files.every((file) => typeof file === 'string' && /^(?:index|[a-z0-9]+(?:-[a-z0-9]+)*)\.html$/.test(file));
  const pages = manifest.pages ?? [];
  const validPages = Array.isArray(pages) &&
    pages.every((page) => typeof page === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page));
  if (!validFiles(manifest.files) || !validFiles(pendingDelete) || !validPages) {
    throw new Error('Website publish manifest contains invalid file names');
  }
  return { files: manifest.files, pendingDelete, pages };
}

/**
 * Thin wrapper around the supported `bench` CLI.
 *
 * Every method maps to a documented Frappe Bench command. No method accepts a
 * caller-provided flag or free-form argument; site names, hostnames, and
 * passwords are passed only through dedicated array-form arguments.
 */
export class BenchClient {
  constructor(
    private readonly runner: CommandRunner,
    private readonly config: BenchConfig,
  ) {}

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
      throw new BenchCommandError(
        `${description} failed${detail ? `: ${detail}` : ''}`,
        result,
      );
    }
  }

  /** `bench new-site` — creates the site directory and its MariaDB database. */
  async newSite(siteName: string, adminPassword = this.config.erpnextAdminPassword): Promise<CommandResult> {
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

  /** `bench --site <site> set-admin-password <password>` */
  async setAdminPassword(siteName: string, password: string): Promise<void> {
    const result = await this.bench(
      ['--site', siteName, 'set-admin-password', password],
      [password],
    );
    this.assertOk(result, `Changing Administrator password for ${siteName}`);
  }

  /** `bench --site <site> list-apps` — returns installed app names. */
  async listApps(siteName: string): Promise<string[]> {
    const result = await this.bench(['--site', siteName, 'list-apps']);
    this.assertOk(result, `Listing apps for ${siteName}`);
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[0] ?? line);
  }

  /** `bench --site <site> install-app <app>` */
  async installApp(siteName: string, app: string): Promise<CommandResult> {
    const result = await this.bench(['--site', siteName, 'install-app', app]);
    this.assertOk(result, `Installing ${app} on ${siteName}`);
    return result;
  }

  /** Ensure the ERPNext app is present on the site exactly once. */
  async ensureAppInstalled(siteName: string, app: string): Promise<void> {
    const apps = await this.listApps(siteName);
    if (apps.includes(app)) return;
    await this.installApp(siteName, app);
  }

  /** Persist the canonical hostname in the site config. */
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

  async publishWebsite(
    siteName: string,
    pages: FrappeWebsitePage[],
  ): Promise<void> {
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
    const sitePath = join(this.config.benchPath, 'sites', siteName);
    const siteDirectory = await lstat(sitePath);
    if (!siteDirectory.isDirectory() || siteDirectory.isSymbolicLink()) {
      throw new Error(`Website site path is not a regular directory: ${siteName}`);
    }
    const wwwPath = join(sitePath, 'www');
    await mkdir(wwwPath, { recursive: true, mode: 0o755 });
    const directory = await lstat(wwwPath);
    if (!directory.isDirectory() || directory.isSymbolicLink()) {
      throw new Error(`Website publish directory is not a regular directory: ${siteName}`);
    }
    const manifestPath = join(wwwPath, '.platform-pages.json');
    const previous = await this.readWebsiteManifest(manifestPath);
    const previousSlugs = new Set([
      ...previous.pages,
      ...[...previous.files, ...previous.pendingDelete].map((filename) =>
        filename === 'index.html' ? 'home' : filename.slice(0, -'.html'.length)),
    ]);
    const documents = [
      {
        doctype: 'Website Settings',
        name: 'Website Settings',
        home_page: 'home',
        hide_login: 1,
      },
      ...pages.map((page) => ({
        doctype: 'Web Page',
        name: `platform-website-${page.slug}`,
        title: page.title,
        route: page.slug,
        published: 1,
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
      ...(!unique.has('home')
        ? [{
            doctype: 'Web Page',
            name: 'platform-website-home',
            title: 'Website not published',
            route: 'home',
            published: 1,
            content_type: 'HTML',
            main_section_html: '<main data-website-page="home"><section class="section"><div class="section-inner"><h1>This website is not published yet</h1><p>The owner has not published the homepage.</p></div></section></main>',
            show_title: 0,
            full_width: 1,
            insert_style: 1,
            css: 'body { margin: 0; color: #17231f; font: 16px/1.65 system-ui, sans-serif; } .section { padding: 4rem 1.5rem; } .section-inner { width: min(100%, 720px); margin: 0 auto; }',
            javascript: '',
            meta_title: 'Website not published',
            meta_description: 'This website is not published yet.',
            set_meta_tags: 0,
          }]
        : []),
      ...[...previousSlugs]
        .filter((slug) => slug !== 'home' && !unique.has(slug))
        .map((slug) => ({
          doctype: 'Web Page',
          name: `platform-website-${slug}`,
          title: slug,
          route: slug,
          published: 0,
          content_type: 'HTML',
          main_section_html: '',
          javascript: '',
        })),
    ];
    const privatePath = join(sitePath, 'private');
    const privateStats = await lstat(privatePath);
    if (!privateStats.isDirectory() || privateStats.isSymbolicLink()) {
      throw new Error(`Website private directory is not a regular directory: ${siteName}`);
    }
    const filesPath = join(privatePath, 'files');
    await mkdir(filesPath, { recursive: true, mode: 0o750 });
    const filesStats = await lstat(filesPath);
    if (!filesStats.isDirectory() || filesStats.isSymbolicLink()) {
      throw new Error(`Website private files directory is not a regular directory: ${siteName}`);
    }
    const importPath = await mkdtemp(join(filesPath, '.platform-website-import-'));
    try {
      await writeFile(join(importPath, 'website-documents.json'), JSON.stringify(documents), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      const imported = await this.bench(['--site', siteName, 'import-doc', importPath]);
      this.assertOk(imported, `Publishing native Frappe pages for ${siteName}`);
    } finally {
      await rm(importPath, { recursive: true, force: true });
    }

    for (const filename of [...new Set([...previous.files, ...previous.pendingDelete])]) {
      await rm(join(wwwPath, filename), { force: true });
    }
    await this.atomicWrite(manifestPath, JSON.stringify({
      files: [],
      pendingDelete: [],
      pages: [...unique],
    }));
  }

  private assertSafeSiteName(siteName: string): void {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(siteName) || siteName.includes('..')) {
      throw new Error('Invalid Frappe site name');
    }
  }

  private async readWebsiteManifest(
    path: string,
  ): Promise<{ files: string[]; pendingDelete: string[]; pages: string[] }> {
    try {
      const metadata = await lstat(path);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('Website publish manifest is not a regular file');
      }
      const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown;
      return parseWebsiteManifest(parsed);
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
        return { files: [], pendingDelete: [], pages: [] };
      }
      throw err;
    }
  }

  private async atomicWrite(path: string, contents: string): Promise<void> {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, contents, { encoding: 'utf8', mode: 0o644, flag: 'wx' });
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  /** Add a verified custom hostname using Bench's supported alias command. */
  async addDomain(siteName: string, domain: string): Promise<void> {
    const result = await this.bench(['setup', 'add-domain', domain, '--site', siteName]);
    this.assertOk(result, `Adding custom domain ${domain} to ${siteName}`);
  }

  /** Remove a custom hostname using Bench's supported alias command. */
  async removeDomain(siteName: string, domain: string): Promise<void> {
    const result = await this.bench(['setup', 'remove-domain', domain, '--site', siteName]);
    this.assertOk(result, `Removing custom domain ${domain} from ${siteName}`);
  }

  /** Regenerate nginx configuration; the deployment's ingress owns reloads. */
  async configureRouting(): Promise<void> {
    const setup = await this.bench(['setup', 'nginx']);
    this.assertOk(setup, 'Regenerating nginx configuration');
  }

  /** Best-effort teardown of a partially provisioned site. */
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

  /** Create a complete Bench backup and copy it outside the tenant site directory. */
  async backupSite(siteName: string): Promise<SiteBackupPart[]> {
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(siteName) || siteName.includes('..')) {
      throw new Error('Invalid site name for backup');
    }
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
    const emptyArchives = selected.filter((file) => file.sizeBytes === 0);
    if (emptyArchives.length > 0) {
      throw new Error(
        `Bench backup for ${siteName} produced empty archives: ${emptyArchives.map((file) => file.kind).join(', ')}`,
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
          if (copied.size !== file.sizeBytes) {
            throw new Error(`Backup archive copy was incomplete: ${file.name}`);
          }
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
          const path = resolve(backupRoot, part.relativePath);
          const relativePath = relative(backupRoot, path);
          if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
            throw new Error('Invalid local backup artifact path');
          }
          const key = `erpnext-backups/${siteName}/${backupId}/${basename(path)}`;
          await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: createReadStream(path),
            ContentLength: part.sizeBytes,
            ServerSideEncryption: 'AES256',
          }));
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
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(siteName) || siteName.includes('..')) {
      throw new Error('Invalid site name for restore');
    }
    if (!/^[A-Za-z0-9_-]+$/.test(backupId)) throw new Error('Invalid backup ID for restore');

    const requiredKinds = ['database', 'public-files', 'private-files'] as const;
    const files = new Map<SiteBackupPart['kind'], string>();
    for (const kind of requiredKinds) {
      const part = parts.find((candidate) => candidate.kind === kind);
      if (!part) throw new Error(`Backup is missing the required ${kind} archive`);
      files.set(kind, await this.ensureRestoreFile(siteName, backupId, part, target, credentials));
    }

    const result = await this.bench([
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
    ], [adminPassword]);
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
    const path = resolve(backupRoot, part.relativePath);
    const fromRoot = relative(backupRoot, path);
    if (!fromRoot || fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      throw new Error('Invalid backup file path');
    }

    try {
      const metadata = await lstat(path);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('Backup artifact is not a regular file');
      }
      if (metadata.size !== part.sizeBytes) {
        throw new Error('Backup artifact size does not match its recorded size');
      }
      return path;
    } catch (err) {
      if (!(err instanceof Error) || !('code' in err) || err.code !== 'ENOENT') throw err;
    }

    if (!part.s3ObjectKey || !target?.s3Endpoint || !target.s3Bucket || !target.s3Region || !credentials) {
      throw new Error(`Local ${part.kind} backup is missing and no usable S3 copy is configured`);
    }
    const expectedKey = `erpnext-backups/${siteName}/${backupId}/${basename(path)}`;
    if (part.s3ObjectKey !== expectedKey) {
      throw new Error('S3 backup object key does not match the expected site and backup');
    }

    const client = new S3Client({
      endpoint: target.s3Endpoint,
      region: target.s3Region,
      forcePathStyle: true,
      credentials,
    });
    const temporaryPath = `${path}.${randomUUID()}.partial`;
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const response = await client.send(new GetObjectCommand({
        Bucket: target.s3Bucket,
        Key: part.s3ObjectKey,
      }));
      if (!(response.Body instanceof Readable)) {
        throw new Error('S3 returned a non-streaming backup artifact');
      }
      await pipeline(response.Body, createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 }));
      const metadata = await stat(temporaryPath);
      if (metadata.size !== part.sizeBytes) {
        throw new Error('Downloaded S3 backup size does not match its recorded size');
      }
      await rename(temporaryPath, path);
      return path;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not download ${part.kind} backup from S3: ${redact(message, [
        credentials.accessKeyId,
        credentials.secretAccessKey,
      ])}`);
    } finally {
      await rm(temporaryPath, { force: true });
      client.destroy();
    }
  }
}
