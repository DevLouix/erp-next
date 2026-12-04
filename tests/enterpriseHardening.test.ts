import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createLocalPasscodeAuth } from '../src/server/auth/localAdminAuth.js';
import { loadRuntimeConfig } from '../src/server/config/runtimeConfig.js';
import { ForbiddenError, ValidationError } from '../src/server/core/errors.js';
import { DomainEventBus } from '../src/server/core/eventBus.js';
import { BackupSiteHandler } from '../src/server/provisioning/handlers.js';
import { runSelfHealingPass } from '../src/server/provisioning/selfHeal.js';
import { MemoryUnitOfWork } from '../src/server/repositories/memoryUnitOfWork.js';
import { BackupService } from '../src/server/services/backupService.js';
import { InstanceService } from '../src/server/services/instanceService.js';
import { StorageService } from '../src/server/services/storageService.js';
import { WebhookService } from '../src/server/services/webhookService.js';
import { WebsiteService, type WebsiteCRMClient } from '../src/server/services/websiteService.js';
import { defaultWebsiteSiteSettings } from '../src/shared/templates.js';
import { BACKUP_SCHEMA_VERSION, type PlatformSnapshot, type User } from '../src/shared/types.js';

const TEMP_DIRS: string[] = [];
const TEST_ENC_KEY = '0123456789abcdef0123456789abcdef';

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

after(async () => {
  await Promise.all(TEMP_DIRS.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => undefined)));
});

function makeUser(overrides: Partial<User> = {}): User {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? 'usr_admin_1',
    oauthSubject: overrides.oauthSubject ?? 'sub_admin_1',
    email: overrides.email ?? 'admin@erp-control.io',
    name: overrides.name ?? 'Platform Admin',
    role: overrides.role ?? 'admin',
    disabled: overrides.disabled ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

describe('Enterprise Hardening & Gap Remediation', () => {
  it('persists claimed operator admin passphrase across fresh process startups with 0o600 permissions', async () => {
    const dir = await makeTempDir('erp-auth-claim-');
    const claimPath = join(dir, '_state', 'admin-claim.json');
    const config = loadRuntimeConfig({
      NODE_ENV: 'test',
      PROVISIONING_BASE_DOMAIN: 'erpsite.test',
      SESSION_COOKIE_SECRET: '0123456789abcdef0123456789abcdef',
      BACKUP_CREDENTIALS_ENCRYPTION_KEY: TEST_ENC_KEY,
    });

    const uow1 = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const auth1 = createLocalPasscodeAuth(config, uow1, { stateFilePath: claimPath });
    assert.equal(auth1.isAdminClaimed(), false);

    const claim = await auth1.claimInitialPasscode('UltraSecure#99');
    assert.equal(claim.user.role, 'admin');
    assert.equal(auth1.isAdminClaimed(), true);

    const fileInfo = await stat(claimPath);
    assert.equal(fileInfo.mode & 0o777, 0o600);

    // Re-initialize auth handler against a fresh UoW and verify the claim persists
    const uow2 = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const auth2 = createLocalPasscodeAuth(config, uow2, { stateFilePath: claimPath });
    assert.equal(auth2.isAdminClaimed(), true);
    assert.equal(await auth2.loginWithPasscode('WrongPass123!'), null);
    const login = await auth2.loginWithPasscode('UltraSecure#99');
    assert.ok(login);
    assert.equal(login.user.role, 'admin');
  });

  it('delivers signed HTTP POST webhooks and blocks private/loopback/DNS-rebinding SSRF targets', async () => {
    const admin = makeUser();
    const uow = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const eventBus = new DomainEventBus();

    // 1. Strict SSRF policy rejects loopback, metadata, private CIDR, and DNS rebinding results
    const strictHooks = new WebhookService(uow, eventBus, {
      lookupFn: async (hostname) => {
        if (hostname === 'rebind.evil.example') {
          return [{ address: '10.42.0.15', family: 4 }];
        }
        return [{ address: '93.184.216.34', family: 4 }];
      },
    });

    for (const blockedUrl of [
      'https://127.0.0.1:9000/hook',
      'https://localhost/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/hook',
      'https://10.0.0.5/hook',
      'https://rebind.evil.example/hook',
    ]) {
      await assert.rejects(
        () =>
          strictHooks.create(admin, {
            name: 'Blocked Hook',
            url: blockedUrl,
            events: ['*'],
          }),
        (err) => err instanceof ValidationError,
        `Expected ${blockedUrl} to be rejected by SSRF guard`,
      );
    }

    // 2. Real signed HTTP POST delivery against local receiver
    const received: Array<{ eventHeader: string | string[] | undefined; sig: string | string[] | undefined; body: string }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        received.push({
          eventHeader: req.headers['x-webhook-event'],
          sig: req.headers['x-webhook-signature'],
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.statusCode = 202;
        res.end('accepted');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    try {
      const signingSecret = 'whsec_test_local_secret_123456';
      const createdHook = await uow.webhooks.create({
        name: 'Audit Sink',
        url: `http://127.0.0.1:${address.port}/webhook`,
        events: ['*'],
        signingSecret,
      });

      const testHooks = new WebhookService(uow, eventBus, { allowPrivateNetworksForTest: true });
      const dispatchResult = await testHooks.testDispatch(admin, createdHook.id);
      assert.equal(dispatchResult.ok, true);
      assert.equal(dispatchResult.statusCode, 202);
      assert.equal(received.length, 1);
      assert.equal(received[0]!.eventHeader, 'webhook.test');

      const expectedSig = `sha256=${createHmac('sha256', signingSecret).update(received[0]!.body).digest('hex')}`;
      assert.equal(received[0]!.sig, expectedSig);
      assert.equal(dispatchResult.signature, expectedSig);

      // Verify strict runtime testDispatch ALSO blocks loopback targets even if already stored
      const strictDispatch = await strictHooks.testDispatch(admin, createdHook.id);
      assert.equal(strictDispatch.ok, false);
      assert.equal(strictDispatch.statusCode, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('triggers due automatic scheduled backups and advances nextRunAt without wiping S3 settings', async () => {
    const admin = makeUser();
    const uow = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const eventBus = new DomainEventBus();
    const instances = new InstanceService(uow, eventBus, {
      baseDomain: 'erpsite.test',
      encryptionKey: TEST_ENC_KEY,
      maxAttempts: 3,
    });
    const backups = new BackupService(uow, instances, eventBus, {
      encryptionKey: TEST_ENC_KEY,
      baseDomain: 'erpsite.test',
      maxAttempts: 3,
    });

    const inst = await instances.create(admin, 'Scheduler Corp', 'StrongPass!123', null);
    await uow.instances.update(inst.id, { status: 'ready' });
    await uow.jobs.markCompleted((await uow.jobs.listByInstance(inst.id))[0]!.id);

    await uow.backups.updateSiteBackupSettings(
      {
        automaticEnabled: true,
        intervalHours: 24,
        s3Endpoint: 'https://s3.us-east-1.amazonaws.com',
        s3Bucket: 'erp-backups',
        s3Region: 'us-east-1',
      },
      new Date(),
      { accessKeyCiphertext: 'enc-ak', secretKeyCiphertext: 'enc-sk' },
    );
    // Force nextRunAt into the past
    await uow.backups.updateSiteBackupSettings(
      {
        automaticEnabled: true,
        intervalHours: 24,
        s3Endpoint: 'https://s3.us-east-1.amazonaws.com',
        s3Bucket: 'erp-backups',
        s3Region: 'us-east-1',
      },
      new Date(Date.now() - 25 * 3_600_000),
    );

    const emitted: string[] = [];
    eventBus.on('backup.queued', (evt) => {
      emitted.push(evt.summary);
    });

    const readyCount = (await uow.instances.listAll()).filter((i) => i.status === 'ready').length;
    const pass1 = await runSelfHealingPass({
      uow,
      backups,
      eventBus,
      logger: { log: () => undefined, error: () => undefined },
    });
    assert.ok(pass1.scheduledBackups >= 1 && pass1.scheduledBackups <= readyCount);
    assert.equal(emitted.length, pass1.scheduledBackups);

    const siteBackups = await uow.backups.listSiteBackupsBySiteName(inst.siteName);
    assert.equal(siteBackups.length, 1);
    assert.equal(siteBackups[0]!.status, 'queued');

    const settingsAfter = await uow.backups.getSiteBackupSettings();
    assert.equal(settingsAfter.s3Bucket, 'erp-backups');
    assert.equal(settingsAfter.s3CredentialsConfigured, true);
    assert.ok(new Date(settingsAfter.nextRunAt!).getTime() > Date.now() + 23 * 3_600_000);

    // Second pass immediately after must NOT double-queue
    const pass2 = await runSelfHealingPass({
      uow,
      backups,
      eventBus,
      logger: { log: () => undefined, error: () => undefined },
    });
    assert.equal(pass2.scheduledBackups, 0);
  });

  it('restores snapshot websites cleanly in dryRun and commit modes via BackupService.importSnapshot', async () => {
    const admin = makeUser();
    const uow = new MemoryUnitOfWork('target.test', TEST_ENC_KEY);
    const eventBus = new DomainEventBus();
    const instances = new InstanceService(uow, eventBus, {
      baseDomain: 'target.test',
      encryptionKey: TEST_ENC_KEY,
      maxAttempts: 3,
    });
    const backups = new BackupService(uow, instances, eventBus, {
      encryptionKey: TEST_ENC_KEY,
      baseDomain: 'target.test',
      maxAttempts: 3,
    });

    const snapshot: PlatformSnapshot = {
      app: 'erp-next-platform',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      users: [admin],
      instances: [
        {
          id: 'inst_src_1',
          ownerUserId: admin.id,
          companyName: 'Apex Logistics',
          siteName: 'apex-logistics.old.test',
          hostname: 'apex-logistics.old.test',
          customDomain: null,
          status: 'ready',
          errorMessage: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      jobs: [],
      websites: [
        {
          instanceSiteName: 'apex-logistics.old.test',
          templateId: 'saas-platform',
          title: 'Apex Global Freight',
          tagline: 'Cross-border freight control',
          accentColor: '#0F766E',
          logoUrl: '/media/fil_logo/logo.png',
          status: 'published',
          pages: [
            {
              id: 'pg_home',
              slug: 'home',
              title: 'Overview',
              metaTitle: 'Apex Overview',
              metaDescription: 'Freight automation',
              blocks: [],
            },
          ],
          siteSettings: {
            ...defaultWebsiteSiteSettings('Apex Global Freight', 'Cross-border freight control'),
            showHeader: true,
            showFooter: false,
          },
          redirects: [
            {
              id: 'red_1',
              sourcePath: '/old-pricing',
              targetUrl: '/pricing',
              statusCode: 301,
              enabled: true,
              preserveQuery: true,
            },
          ],
          customDomain: null,
          domainAliases: [],
        },
      ],
    };

    const countBefore = (await uow.websites.listAll()).length;
    const dry = await backups.importSnapshot(admin, snapshot, {
      dryRun: true,
      baseDomainOverride: 'target.test',
    });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.websitesSynced, 1);
    assert.equal((await uow.websites.listAll()).length, countBefore);

    const committed = await backups.importSnapshot(admin, snapshot, {
      dryRun: false,
      baseDomainOverride: 'target.test',
    });
    assert.equal(committed.dryRun, false);
    assert.equal(committed.websitesSynced, 1);

    const restoredInst = await uow.instances.findBySiteName('apex-logistics.target.test');
    assert.ok(restoredInst);
    const restoredWeb = await uow.websites.findByInstanceId(restoredInst.id);
    assert.ok(restoredWeb);
    assert.equal(restoredWeb.title, 'Apex Global Freight');
    assert.equal(restoredWeb.status, 'published');
    assert.equal(restoredWeb.siteSettings.showFooter, false);
    assert.equal(restoredWeb.redirects.length, 1);
  });

  it('persists leads on disk, enforces RBAC, syncs to Frappe CRM, and neutralizes CSV formula injection', async () => {
    const dir = await makeTempDir('erp-inquiries-');
    const stateDir = join(dir, '_state');
    const admin = makeUser({ id: 'usr_owner', email: 'owner@example.test', role: 'user' });
    const otherUser = makeUser({ id: 'usr_other', email: 'other@example.test', role: 'user' });
    const uow = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const eventBus = new DomainEventBus();
    await uow.users.upsertFromImport({ ...admin });
    await uow.users.upsertFromImport({ ...otherUser });

    const instances = new InstanceService(uow, eventBus, {
      baseDomain: 'erpsite.test',
      encryptionKey: TEST_ENC_KEY,
      maxAttempts: 3,
    });
    const inst = await instances.create(admin, 'CRM Corp', 'StrongPass!123', null);
    await uow.instances.update(inst.id, { status: 'ready' });
    const web = await uow.websites.create({
      instanceId: inst.id,
      siteName: 'crm-web.erpsite.test',
      hostname: 'crm-web.erpsite.test',
      slug: 'crm-site',
      templateId: 'saas-platform',
      title: 'CRM Corp',
      tagline: 'CRM Operations',
      accentColor: '#0D9488',
      pages: [
        { id: 'pg_1', slug: 'home', title: 'Home', metaTitle: 'Home', metaDescription: '', blocks: [] },
      ],
      siteSettings: defaultWebsiteSiteSettings('CRM Corp', 'CRM Operations'),
      redirects: [],
    });

    let benchOnline = false;
    const benchLeads: Array<{ siteName: string; email: string }> = [];
    const crmClient: WebsiteCRMClient = {
      hasSite: async () => true,
      createLead: async (siteName, inquiry) => {
        if (!benchOnline) throw new Error('ERP container restarting');
        benchLeads.push({ siteName, email: inquiry.email });
        return { name: `CRM-LEAD-00${benchLeads.length}` };
      },
    };

    const webSvc1 = new WebsiteService(uow, instances, eventBus, {
      baseDomain: 'erpsite.test',
      maxAttempts: 3,
      stateDir,
      bench: crmClient,
    });

    // Submit formula-injection inquiry while Frappe CRM is offline -> still persists locally!
    const submitted = await webSvc1.submitPublicInquiry(web.slug, {
      name: '=SUM(A1:B2)',
      email: 'lead@acme.test',
      company: '+cmd|calc',
      message: 'Please send enterprise quote',
      source: 'contact',
    });
    assert.equal(submitted.ok, true);
    assert.ok(submitted.inquiryId.startsWith('inq_'));

    // Re-instantiate WebsiteService against same stateDir (simulates restart)
    const webSvc2 = new WebsiteService(uow, instances, eventBus, {
      baseDomain: 'erpsite.test',
      maxAttempts: 3,
      stateDir,
      bench: crmClient,
    });
    const loaded = await webSvc2.listInquiries(admin, web.id);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]!.id, submitted.inquiryId);
    assert.equal(loaded[0]!.frappeSynced, false);
    assert.equal(loaded[0]!.status, 'new');

    // Other tenant user must be forbidden
    await assert.rejects(
      () => webSvc2.listInquiries(otherUser, web.id),
      (err) => err instanceof ForbiddenError,
    );

    // Formula neutralization in CSV export
    const csv = await webSvc2.exportInquiriesCsv(admin, web.id);
    assert.ok(csv.includes('"\'=SUM(A1:B2)"'));
    assert.ok(csv.includes('"\'+cmd|calc"'));

    // Recover CRM & retry sync
    benchOnline = true;
    const synced = await webSvc2.syncInquiryToFrappe(admin, web.id, submitted.inquiryId);
    assert.equal(synced.frappeSynced, true);
    assert.equal(synced.frappeLeadName, 'CRM-LEAD-001');

    const updated = await webSvc2.updateInquiryStatus(admin, web.id, submitted.inquiryId, { status: 'qualified' });
    assert.equal(updated.status, 'qualified');

    await webSvc2.deleteInquiry(admin, web.id, submitted.inquiryId);
    assert.equal((await webSvc2.listInquiries(admin, web.id)).length, 0);
  });

  it('recalculates workspace storageUsedGb across vault files, deletes, and completed backups, plus imports scoped workspace packages', async () => {
    const dir = await makeTempDir('erp-storage-import-');
    const storageRoot = join(dir, 'storage');
    const admin = makeUser();
    const uow = new MemoryUnitOfWork('erpsite.test', TEST_ENC_KEY);
    const eventBus = new DomainEventBus();

    const instances = new InstanceService(uow, eventBus, {
      baseDomain: 'erpsite.test',
      encryptionKey: TEST_ENC_KEY,
      maxAttempts: 3,
    });
    const storage = new StorageService(uow, instances, eventBus, {
      encryptionKey: TEST_ENC_KEY,
      storageRoot,
      maxFileBytes: 25 * 1024 * 1024,
      provisioningMode: 'simulated',
    });
    const backups = new BackupService(uow, instances, eventBus, {
      encryptionKey: TEST_ENC_KEY,
      baseDomain: 'erpsite.test',
      maxAttempts: 3,
    });
    const websites = new WebsiteService(uow, instances, eventBus, {
      baseDomain: 'erpsite.test',
      maxAttempts: 3,
      stateDir: join(storageRoot, '_state'),
    });

    const sourceInst = await instances.create(admin, 'Source Co', 'StrongPass!123', null);
    await uow.instances.update(sourceInst.id, { status: 'ready' });
    const targetInst = await instances.create(admin, 'Target Empty Co', 'StrongPass!123', null);
    await uow.instances.update(targetInst.id, { status: 'ready' });

    // Upload vault blob & verify storageUsedGb increases
    const uploaded = await storage.uploadFile(admin, {
      originalName: 'brand-guide.png',
      buffer: Buffer.alloc(1024 * 512, 7),
      scope: 'workspace',
      instanceId: sourceInst.id,
      visibility: 'private',
      folder: 'documents',
    });
    const afterUpload = await uow.instances.findById(sourceInst.id);
    assert.ok(afterUpload && afterUpload.resources.storageUsedGb >= 0.01);

    // Execute simulated BackupSiteHandler triggering live recalculation
    const siteBackup = await uow.backups.createSiteBackup({
      siteName: sourceInst.siteName,
      hostname: sourceInst.hostname,
      createdByUserId: admin.id,
    });
    const job = await uow.jobs.enqueue({
      instanceId: sourceInst.id,
      type: 'backup',
      siteBackupId: siteBackup.id,
      maxAttempts: 1,
    });
    const handler = new BackupSiteHandler();
    await handler.execute(job, (await uow.instances.findById(sourceInst.id))!, {
      uow,
      eventBus,
      encryptionKey: TEST_ENC_KEY,
      baseDomain: 'erpsite.test',
      bench: undefined,
      isCancelled: async () => false,
      sleep: async () => undefined,
      onWorkspaceStorageChanged: async (instanceId) => {
        await storage.recalculateInstanceStorage(instanceId);
      },
    });
    const recAfterBackup = await storage.recalculateWorkspaceUsage(admin, sourceInst.id);
    assert.ok(recAfterBackup.storageBytes > uploaded.sizeBytes);

    // Delete vault object + mark backup failed/deleted -> recalculation drops to 0
    await storage.deleteFile(admin, uploaded.id);
    await uow.backups.updateSiteBackup(siteBackup.id, { status: 'failed' });
    const recClean = await storage.recalculateWorkspaceUsage(admin, sourceInst.id);
    assert.equal(recClean.storageBytes, 0);
    assert.equal(recClean.storageUsedGb, 0);

    // Export scoped workspace package from sourceInst with website, and import onto brand-new targetInst
    const srcSite = await uow.websites.create({
      instanceId: sourceInst.id,
      siteName: 'src-web.erpsite.test',
      hostname: 'src-web.erpsite.test',
      slug: 'src-site',
      templateId: 'luxury-editorial',
      title: 'Maison Lumiere',
      tagline: 'Architectural interiors',
      accentColor: '#7C2D12',
      pages: [
        { id: 'pg_s1', slug: 'home', title: 'Atelier', metaTitle: 'Maison Atelier', metaDescription: '', blocks: [] },
      ],
      siteSettings: {
        ...defaultWebsiteSiteSettings('Maison Lumiere', 'Architectural interiors'),
        showBackToTop: true,
        footerText: 'Maison Lumiere Paris',
      },
      redirects: [],
    });
    assert.ok(srcSite.id);

    const exportedPkg = await backups.exportWorkspaceBundle(admin, sourceInst.id, storage);
    assert.equal(exportedPkg.scope, 'workspace');
    assert.ok(exportedPkg.website);

    const pkgResult = await websites.importWorkspacePackage(admin, targetInst.id, {
      bundle: exportedPkg,
      mode: 'replace-all',
      importCompanyName: true,
    });
    assert.equal(pkgResult.importedCompanyName, true);
    assert.equal(pkgResult.instance.companyName, 'Source Co');
    assert.ok(pkgResult.website);
    assert.equal(pkgResult.website.title, 'Maison Lumiere');
    assert.equal(pkgResult.website.templateId, 'luxury-editorial');
    assert.equal(pkgResult.website.siteSettings.footerText, 'Maison Lumiere Paris');

    // Confirm raw file write is gone when checked directly
    await assert.rejects(() => readFile(join(storageRoot, '_meta', `${uploaded.id}.json`), 'utf8'));
  });
});
