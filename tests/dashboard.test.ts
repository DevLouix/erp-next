import { afterEach, describe, expect, it } from 'vitest';
import { makeTestApp, loginAs, type TestApp } from './helpers/app.js';

let ctx: TestApp;
const createPayload = (name: string) => ({
  name,
  adminPassword: 'secure-test-password',
  confirmAdminPassword: 'secure-test-password',
});

afterEach(async () => {
  await ctx?.app.close();
});

describe('dashboard presentation', () => {
  it('links hostnames externally and presents focused setup feedback while provisioning', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;

    const dashboard = await ctx.app.inject({
      method: 'GET',
      url: '/dashboard',
      headers: { cookie },
    });
    expect(dashboard.statusCode).toBe(200);
    expect(dashboard.body).toContain(`href="https://${instance.hostname}"`);
    expect(dashboard.body).toContain('class="external-link-icon"');
    expect(dashboard.body).toContain('class="manage-link"');
    expect(dashboard.body).toContain('href="/assets/platform.css"');
    expect(dashboard.body).toContain('src="/assets/platform.js" defer');
    expect(dashboard.body).toMatch(/<time datetime="[^"]+" data-local-time>/);
    expect(dashboard.body).toContain('data-theme-toggle');
    expect(dashboard.body).toContain('class="brand"');
    expect(dashboard.body).toContain('name="adminPassword"');
    expect(dashboard.body).toContain('name="confirmAdminPassword"');
    expect(dashboard.body).toContain('data-password-generate');
    expect(dashboard.body).toContain('data-password-meter');
    expect(dashboard.body).toContain('aria-controls="adminPassword"');

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}`,
      headers: { cookie },
    });

    expect(detail.body).toContain('data-workspace-tabs role="tablist"');
    expect(detail.body).toContain('Preparing your workspace');
    expect(detail.body).toContain('aria-live="polite"');
    expect(detail.body).toContain('>Overview</a>');
    expect(detail.body).not.toContain('disabled>Retry provisioning</button>');
    expect(detail.body).toContain('<a class="workspace-back-link" href="/dashboard">← All workspaces</a>');

    const stylesheet = await ctx.app.inject({ method: 'GET', url: '/assets/platform.css' });
    expect(stylesheet.statusCode).toBe(200);
    expect(stylesheet.headers['content-type']).toContain('text/css');
    expect(stylesheet.body).toContain('--bg: #f7f6f2');
    expect(stylesheet.body).toContain('backdrop-filter: blur(16px)');
    expect(stylesheet.body).toContain('@media (max-width: 700px)');

    const script = await ctx.app.inject({ method: 'GET', url: '/assets/platform.js' });
    expect(script.statusCode).toBe(200);
    expect(script.headers['content-type']).toContain('javascript');
    expect(script.body).toContain("localStorage.setItem('erpnext-hosting-theme'");
    expect(script.body).toContain("|| tabs[0]");
    expect(script.body).toContain('Passwords do not match yet.');
    expect(script.body).toContain('reportValidity()');
  });

  it('returns a helpful dashboard message for mismatched creation passwords', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/dashboard/instances',
      headers: { cookie },
      payload: {
        name: 'Acme Manufacturing',
        adminPassword: 'secure-test-password',
        confirmAdminPassword: 'different-test-password',
      },
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toContain(encodeURIComponent('Administrator passwords do not match'));
    expect(response.headers.location).not.toContain('secure-test-password');
  });

  it('shows recovery and password management for a ready instance without rendering the secret', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });

    const instance = created.json().instance;
    await ctx.store.updateInstance(instance.id, { status: 'ready' });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}?tab=access`,
      headers: { cookie },
    });
    expect(detail.body).toContain('id="tab-access" href="?tab=access" role="tab" aria-controls="panel-access" aria-selected="true" tabindex="0"');
    expect(detail.body).toContain('id="panel-access" role="tabpanel" aria-labelledby="tab-access" tabindex="0" data-workspace-tab-panel="access"');
    expect(detail.body).toContain('id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" tabindex="0" data-workspace-tab-panel="overview" hidden');
    expect(detail.body).toContain('ERPNext login');
    expect(detail.body).toContain('Administrator');
    expect(detail.body).toContain('change the password below');
    expect(detail.body).not.toContain('Show saved password');
    expect(detail.body).toContain('Change password');
    expect(detail.body).not.toContain('secure-test-password');

    const changed = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/credentials`,
      headers: { cookie },
      payload: {
        adminPassword: 'another-secure-password',
        confirmAdminPassword: 'another-secure-password',
      },
    });
    expect(changed.statusCode).toBe(303);
    expect((await ctx.store.findLatestJobForInstance(instance.id))?.type).toBe('credentials');
  });

  it('explains that a workspace is temporarily unavailable during restore', async () => {
    ctx = await makeTestApp();
    const { cookie, userId } = await loginAs(ctx, { sub: 'restore-owner', email: 'restore@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Restore Workspace'),
    });
    const instance = created.json().instance;
    await ctx.store.updateInstance(instance.id, { status: 'ready' });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);
    const backup = await ctx.store.createSiteBackupRecord(instance.siteName, instance.hostname, userId);
    await ctx.store.updateSiteBackup(backup.id, {
      status: 'completed',
      parts: [
        { kind: 'database', relativePath: 'backup/db.sql.gz', sizeBytes: 10 },
        { kind: 'public-files', relativePath: 'backup/files.tar', sizeBytes: 10 },
        { kind: 'private-files', relativePath: 'backup/private-files.tar', sizeBytes: 10 },
        { kind: 'site-config', relativePath: 'backup/config.json', sizeBytes: 10 },
      ],
      completedAt: new Date(),
    });

    const restore = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/backups/restore`,
      headers: { cookie },
      payload: { backupId: backup.id, confirmSiteName: instance.hostname },
    });
    expect(restore.statusCode).toBe(303);
    expect(restore.headers.location).toContain('tab=overview');

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}`,
      headers: { cookie },
    });
    expect(detail.body).toContain('Restoring workspace data');
    expect(detail.body).toContain('ERPNext is temporarily unavailable');
    expect(detail.body).toContain('aria-live="polite"');
  });

  it('shows a helpful inline-page error when changed passwords do not match', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;
    await ctx.store.updateInstance(instance.id, { status: 'ready' });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);

    const changed = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/credentials`,
      headers: { cookie },
      payload: {
        adminPassword: 'another-secure-password',
        confirmAdminPassword: 'different-secure-password',
      },
    });
    expect(changed.statusCode).toBe(303);
    const redirect = new URL(changed.headers.location as string, 'http://localhost');
    expect(redirect.searchParams.get('error')).toBe('Administrator passwords do not match');
    expect(redirect.searchParams.get('tab')).toBe('access');
    expect((await ctx.store.findLatestJobForInstance(instance.id))?.type).toBe('provision');
  });

  it('guides the owner through custom-domain DNS verification and queues Frappe setup', async () => {
    let dnsReady = false;
    ctx = await makeTestApp({}, {
      resolveTxt: async () => {
        if (!dnsReady) return [];
        const instance = await ctx.store.findInstanceByCustomDomain('erp.acme.com');
        return [[`erpnext-domain-verification=${instance?.customDomainVerificationToken}`]];
      },
      resolve4: async () => ['203.0.113.25'],
      resolve6: async () => [],
    });
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;
    await ctx.store.updateInstance(instance.id, { status: 'ready' });
    await ctx.store.completeJob((await ctx.store.findLatestJobForInstance(instance.id))!.id);

    const emptyDomainScreen = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}?tab=domains`,
      headers: { cookie },
    });
    expect(emptyDomainScreen.body).toContain('Connect a domain you control');
    expect(emptyDomainScreen.body).toContain('placeholder="erp.example.com"');
    expect(emptyDomainScreen.body).toContain('no https:// or page path');

    const added = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/domains`,
      headers: { cookie },
      payload: { domain: 'ERP.Acme.com.' },
    });
    expect(added.statusCode).toBe(303);
    const saved = await ctx.store.findInstanceById(instance.id);
    expect(saved?.customDomain).toBe('erp.acme.com');
    expect(saved?.customDomainStatus).toBe('pending');

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}?tab=domains`,
      headers: { cookie },
    });
    expect(detail.body).toContain(`_erpnext-verification.erp.acme.com`);
    expect(detail.body).toContain('2. DNS records');
    expect(detail.body).toContain('TXT · ownership');
    expect(detail.body).toContain('CNAME · traffic');
    expect(detail.body).toContain('data-copy-value="erpnext-domain-verification=');
    expect(detail.body).toContain('Check DNS and continue');
    expect(detail.body).toContain('Using a root domain or a DNS proxy?');

    const notReady = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/domains/verify`,
      headers: { cookie },
    });
    expect(notReady.statusCode).toBe(303);
    const dnsErrorPage = await ctx.app.inject({
      method: 'GET',
      url: notReady.headers.location,
      headers: { cookie },
    });
    expect(dnsErrorPage.body).toContain('class="error domain-error" role="alert"');
    expect(dnsErrorPage.body).toContain('does not match the verification value');

    dnsReady = true;

    const verified = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/domains/verify`,
      headers: { cookie },
    });
    expect(verified.statusCode).toBe(303);
    expect((await ctx.store.findInstanceById(instance.id))?.customDomainStatus).toBe('configuring');
    expect((await ctx.store.findLatestJobForInstance(instance.id))?.type).toBe('domain');

    const configuring = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}?tab=domains`,
      headers: { cookie },
    });
    expect(configuring.body).toContain('Setting up');
    expect(configuring.body).toContain('DNS is verified. We’re configuring ERPNext and requesting HTTPS.');

    await ctx.store.updateInstance(instance.id, { customDomainStatus: 'active' });
    const connected = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}?tab=domains`,
      headers: { cookie },
    });
    expect(connected.body).toContain('Connected');
    expect(connected.body).toContain(`href="https://erp.acme.com"`);
    expect(connected.body).toContain('Disconnect domain');
  });

  it('enables Retry after the provisioning job fails', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;
    const job = await ctx.store.findLatestJobForInstance(instance.id);
    if (!job) throw new Error('Expected instance provisioning job');
    await ctx.store.failJob(job.id, 'Provisioning failed');
    await ctx.store.updateInstance(instance.id, {
      status: 'failed',
      errorMessage: 'Provisioning failed',
    });

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain('Retry provisioning</button>');
    expect(detail.body).not.toContain('disabled>Retry provisioning</button>');
  });

  it('keeps the admin Retry action disabled until a provisioning job fails', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, {
      sub: 'admin',
      email: 'admin@example.test',
      role: 'platform-admin',
    });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;
    const adminPage = () => ctx.app.inject({
      method: 'GET',
      url: '/admin',
      headers: { cookie },
    });

    const inProgress = await adminPage();
    expect(inProgress.statusCode).toBe(200);
    expect(inProgress.body).toContain('disabled>Retry</button>');
    expect(inProgress.body).toContain('aria-label="Administration sections"');
    expect(inProgress.body).toContain('data-table-filter="adminInstancesTable"');
    expect(inProgress.body).toContain('data-table-filter="adminUsersTable"');
    expect(inProgress.body).toContain('data-table-filter="adminSiteBackupsTable"');
    expect(inProgress.body).toContain('data-table-filter="adminActivityTable"');
    expect(inProgress.body).toContain('admin@example.test');
    expect(inProgress.body).toContain('data-confirm="Stop provisioning for');

    const job = await ctx.store.findLatestJobForInstance(instance.id);
    if (!job) throw new Error('Expected instance provisioning job');
    await ctx.store.failJob(job.id, 'Provisioning failed');
    await ctx.store.updateInstance(instance.id, {
      status: 'failed',
      errorMessage: 'Provisioning failed',
    });

    const failed = await adminPage();
    expect(failed.body).toContain('>Retry</button>');
    expect(failed.body).not.toContain('disabled>Retry</button>');
  });

  it('lets an owner stop an active provisioning job', async () => {
    ctx = await makeTestApp();
    const { cookie } = await loginAs(ctx, { sub: 'owner', email: 'owner@example.test' });
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/instances',
      headers: { cookie },
      payload: createPayload('Acme Manufacturing'),
    });
    const instance = created.json().instance;
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}`,
      headers: { cookie },
    });
    expect(detail.body).toContain('Stop provisioning');

    const stopped = await ctx.app.inject({
      method: 'POST',
      url: `/dashboard/instances/${encodeURIComponent(instance.id)}/stop`,
      headers: { cookie },
    });

    expect(stopped.statusCode).toBe(303);
    expect((await ctx.store.findInstanceById(instance.id))?.status).toBe('failed');
    expect((await ctx.store.findLatestJobForInstance(instance.id))?.status).toBe('failed');
  });
});
