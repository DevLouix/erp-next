import type { UserInfo } from '@truemoi/sdk';
import type {
  BeginLoginResult,
  ExchangedTokens,
  IdentityProvider,
} from '../../src/auth/identityProvider.js';
import type { ProvisioningBench } from '../../src/provisioning/worker.js';
import type { HealthWaiter } from '../../src/provisioning/worker.js';
import type { SiteBackupPart } from '../../src/domain/types.js';
import type { SiteBackupSettings } from '../../src/domain/types.js';
import type { DomainIngress } from '../../src/provisioning/domainIngress.js';
import type { FrappeWebsitePage } from '../../src/websites/renderer.js';

/** A scriptable stand-in for Truemoi that never touches the network. */
export class FakeIdentityProvider implements IdentityProvider {
  /** Populated on each beginLogin; keyed by state. */
  private issued = new Map<string, { codeVerifier: string; redirectUri: string; user: UserInfo }>();
  private counter = 0;
  private stateToAccessToken = new Map<string, string>();

  /** The profile returned for the next completed login. */
  currentUser: UserInfo = {
    sub: 'user-1',
    email: 'user1@example.test',
    name: 'User One',
    role: 'user',
  };

  beginLoginCalls = 0;

  async beginLogin(redirectUri: string): Promise<BeginLoginResult> {
    this.counter += 1;
    const state = `state-${this.counter}`;
    const codeVerifier = `verifier-${this.counter}`;
    this.issued.set(state, { codeVerifier, redirectUri, user: { ...this.currentUser } });
    return {
      url: `https://idp.example.test/auth?state=${state}`,
      state,
      nonce: `nonce-${this.counter}`,
      codeVerifier,
      redirectUri,
    };
  }

  async exchangeCode(params: {
    code: string;
    redirectUri: string;
    codeVerifier: string;
    state: string;
  }): Promise<ExchangedTokens> {
    const issued = this.issued.get(params.state);
    if (!issued) throw new Error('unknown state');
    if (issued.codeVerifier !== params.codeVerifier) throw new Error('PKCE verification failed');
    if (!params.code) throw new Error('missing code');
    const accessToken = `access:${params.state}`;
    this.stateToAccessToken.set(accessToken, params.state);
    return {
      accessToken,
      refreshToken: `refresh:${params.state}`,
      idToken: `id:${params.state}`,
      expiresAt: new Date(Date.now() + 300_000),
    };
  }

  async getUserInfo(accessToken: string): Promise<UserInfo> {
    const state = this.stateToAccessToken.get(accessToken);
    if (!state) throw new Error('invalid token');
    const issued = this.issued.get(state);
    if (!issued) throw new Error('invalid token');
    return issued.user;
  }

  getLogoutUrl(postLogoutRedirectUri: string): string {
    return `https://idp.example.test/logout?post_logout_redirect_uri=${encodeURIComponent(postLogoutRedirectUri)}`;
  }
}

export interface BenchCall {
  op: string;
  args: unknown[];
}

/** Records bench operations and can be told to fail specific steps. */
export class FakeBench implements ProvisioningBench {
  calls: BenchCall[] = [];
  publishedWebsites: Array<{ siteName: string; pages: FrappeWebsitePage[] }> = [];
  installedApps = new Set<string>();
  failOn: Set<string> = new Set();
  failNext = new Map<string, number>();
  failMessage: string | null = null;
  siteExists = false;

  private maybeFail(op: string): void {
    const remaining = this.failNext.get(op) ?? 0;
    if (remaining > 0) {
      this.failNext.set(op, remaining - 1);
      throw new Error(this.failMessage ?? `bench ${op} failed`);
    }
    if (this.failOn.has(op)) throw new Error(this.failMessage ?? `bench ${op} failed`);
  }

  async newSite(siteName: string, adminPassword?: string): Promise<void> {
    this.calls.push({ op: 'new-site', args: [siteName, adminPassword] });
    this.maybeFail('newSite');
    this.siteExists = true;
  }

  async ensureWebsiteSite(siteName: string, hostname: string, adminPassword: string): Promise<void> {
    this.calls.push({ op: 'ensure-website-site', args: [siteName, hostname, adminPassword] });
    this.maybeFail('ensureWebsiteSite');
  }

  async publishWebsite(siteName: string, pages: FrappeWebsitePage[]): Promise<void> {
    this.calls.push({ op: 'publish-website', args: [siteName, pages.map((page) => page.slug)] });
    this.publishedWebsites.push({ siteName, pages });
    this.maybeFail('publishWebsite');
  }

  async setAdminPassword(siteName: string, password: string): Promise<void> {
    this.calls.push({ op: 'set-admin-password', args: [siteName, password] });
    this.maybeFail('setAdminPassword');
  }

  async ensureAppInstalled(siteName: string, app: string): Promise<void> {
    this.calls.push({ op: 'ensure-app', args: [siteName, app] });
    this.maybeFail('ensureAppInstalled');
    this.installedApps.add(app);
  }

  async setHostname(siteName: string, hostname: string): Promise<void> {
    this.calls.push({ op: 'set-hostname', args: [siteName, hostname] });
    this.maybeFail('setHostname');
  }

  async addDomain(siteName: string, domain: string): Promise<void> {
    this.calls.push({ op: 'add-domain', args: [siteName, domain] });
    this.maybeFail('addDomain');
  }

  async removeDomain(siteName: string, domain: string): Promise<void> {
    this.calls.push({ op: 'remove-domain', args: [siteName, domain] });
    this.maybeFail('removeDomain');
  }

  async configureRouting(): Promise<void> {
    this.calls.push({ op: 'configure-routing', args: [] });
    this.maybeFail('configureRouting');
  }

  async dropSite(siteName: string): Promise<void> {
    this.calls.push({ op: 'drop-site', args: [siteName] });
    this.maybeFail('dropSite');
    this.siteExists = false;
  }

  async dropSiteIfExists(siteName: string): Promise<void> {
    await this.dropSite(siteName);
  }

  async backupSite(siteName: string): Promise<SiteBackupPart[]> {
    this.calls.push({ op: 'backup-site', args: [siteName] });
    this.maybeFail('backupSite');
    return [
      { kind: 'database', relativePath: `${siteName}/backup.sql.gz`, sizeBytes: 1024 },
      { kind: 'public-files', relativePath: `${siteName}/files.tar`, sizeBytes: 512 },
      { kind: 'private-files', relativePath: `${siteName}/private-files.tar`, sizeBytes: 512 },
      { kind: 'site-config', relativePath: `${siteName}/site_config_backup.json`, sizeBytes: 128 },
    ];
  }

  async uploadBackup(
    siteName: string,
    backupId: string,
    parts: SiteBackupPart[],
    _target: Pick<SiteBackupSettings, 's3Endpoint' | 's3Bucket' | 's3Region'>,
    _credentials: { accessKeyId: string; secretAccessKey: string },
  ): Promise<SiteBackupPart[]> {
    this.calls.push({ op: 'upload-backup', args: [siteName, backupId] });
    this.maybeFail('uploadBackup');
    return parts.map((part) => ({
      ...part,
      s3ObjectKey: `erpnext-backups/${siteName}/${backupId}/${part.kind}`,
    }));
  }

  async restoreSite(
    siteName: string,
    backupId: string,
    parts: SiteBackupPart[],
    adminPassword: string,
    _settings: SiteBackupSettings,
    _credentials: { accessKeyId: string; secretAccessKey: string } | null,
  ): Promise<void> {
    this.calls.push({ op: 'restore-site', args: [siteName, backupId, parts, adminPassword] });
    this.maybeFail('restoreSite');
  }
}

/** Health checker that succeeds after `failTimes` attempts. */
export class FakeHealth implements HealthWaiter {
  attempts = 0;
  hosts: string[] = [];
  websitePages: Array<{ hostname: string; slug: string }> = [];
  constructor(private readonly failTimes = 0) {}

  async waitForHealthy(hostname: string): Promise<void> {
    this.attempts += 1;
    this.hosts.push(hostname);
    if (this.attempts <= this.failTimes) throw new Error(`site ${hostname} not healthy yet`);
  }

  async waitForWebsitePage(hostname: string, slug: string): Promise<void> {
    this.websitePages.push({ hostname, slug });
  }
}

export class FakeDomainIngress implements DomainIngress {
  calls: Array<{ op: 'configure' | 'alias' | 'remove'; domain: string; target?: string }> = [];
  surfaces: Array<'erp' | 'website'> = [];
  failOn: Set<'configure' | 'remove'> = new Set();

  async configure(domain: string, surface: 'erp' | 'website' = 'erp'): Promise<void> {
    this.calls.push({ op: 'configure', domain });
    this.surfaces.push(surface);
    if (this.failOn.has('configure')) throw new Error('Traefik route configure failed');
  }

  async configureWebsiteAlias(domain: string, primaryDomain: string): Promise<void> {
    this.calls.push({ op: 'alias', domain, target: primaryDomain });
    if (this.failOn.has('configure')) throw new Error('Traefik route configure failed');
  }

  async remove(domain: string): Promise<void> {
    this.calls.push({ op: 'remove', domain });
    if (this.failOn.has('remove')) throw new Error('Traefik route remove failed');
  }
}
