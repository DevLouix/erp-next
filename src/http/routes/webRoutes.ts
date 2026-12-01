import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import type { InstanceService } from '../../instances/instanceService.js';
import type { AdminService } from '../../admin/adminService.js';
import type { BackupService } from '../../admin/backupService.js';
import type { SiteBackupService } from '../../admin/siteBackupService.js';
import type { Store } from '../../domain/store.js';
import type { Instance, User } from '../../domain/types.js';
import { NotFoundError } from '../../domain/errors.js';
import { getAuth, requireAdmin, requirePageAuth } from '../../auth/middleware.js';
import { safeReturnTo } from '../../auth/returnTo.js';
import { statusBadge } from '../view.js';

const createFormBody = z.object({
  name: z.string().optional(),
  adminPassword: z.string().min(12).max(128),
  confirmAdminPassword: z.string(),
}).refine((body) => body.adminPassword === body.confirmAdminPassword, {
  message: 'Administrator passwords do not match',
  path: ['confirmAdminPassword'],
});
const credentialsFormBody = z.object({
  adminPassword: z.string().min(12).max(128),
  confirmAdminPassword: z.string(),
}).refine((body) => body.adminPassword === body.confirmAdminPassword, {
  message: 'Administrator passwords do not match',
  path: ['confirmAdminPassword'],
});
const customDomainFormBody = z.object({
  domain: z.string().trim().min(1).max(253),
});
const updateFormBody = z.object({ name: z.string().trim().min(1).max(100) });
const deleteFormBody = z.object({ confirmSiteName: z.string().min(1) });
const restoreFormBody = z.object({
  backupId: z.string().min(1),
  confirmSiteName: z.string().min(1),
});
const siteBackupSettingsForm = z.object({
  automaticEnabled: z.enum(['on']).optional(),
  intervalHours: z.enum(['24', '168']),
  s3Endpoint: z.string().optional(),
  s3Bucket: z.string().optional(),
  s3Region: z.string().optional(),
  s3AccessKeyId: z.string().optional(),
  s3SecretAccessKey: z.string().optional(),
  clearS3Credentials: z.enum(['on']).optional(),
});
const roleFormBody = z.object({ role: z.enum(['admin', 'user']) });
const disabledFormBody = z.object({ disabled: z.enum(['true', 'false']) });

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timestamp(date: Date): string {
  const iso = date.toISOString();
  const label = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date);
  return `<time datetime="${iso}" data-local-time>${escapeHtml(label)} UTC</time>`;
}

function timestampLabel(date: Date): string {
  return `${new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} UTC`;
}

function passwordFields(
  passwordId: string,
  confirmId: string,
  passwordLabel: string,
  confirmLabel: string,
  disabled = false,
): string {
  const disabledAttribute = disabled ? 'disabled' : '';
  return `
    <div class="password-group">
      <label for="${passwordId}">${passwordLabel}</label>
      <div class="password-control">
        <input id="${passwordId}" class="password-input" type="password" name="adminPassword" autocomplete="new-password" minlength="12" maxlength="128" required data-password-value ${disabledAttribute}>
        <button class="action secondary password-control-button" type="button" data-password-toggle aria-controls="${passwordId}" aria-label="Show password" ${disabledAttribute}>Show</button>
      </div>
      <div class="password-feedback">
        <progress class="password-meter" max="5" value="0" aria-label="Password strength" data-password-meter></progress>
        <span class="muted" aria-live="polite" data-password-strength>Use at least 12 characters.</span>
      </div>
      <button class="action secondary password-generate" type="button" data-password-generate ${disabledAttribute}>Generate a strong password</button>
    </div>
    <div class="password-group">
      <label for="${confirmId}">${confirmLabel}</label>
      <div class="password-control">
        <input id="${confirmId}" class="password-input" type="password" name="confirmAdminPassword" autocomplete="new-password" minlength="12" maxlength="128" required data-password-confirm ${disabledAttribute}>
        <button class="action secondary password-control-button" type="button" data-password-toggle aria-controls="${confirmId}" aria-label="Show confirmation password" ${disabledAttribute}>Show</button>
      </div>
      <span class="muted" aria-live="polite" data-password-match></span>
    </div>`;
}

function layout(title: string, body: string, user?: User | null): string {
  const nav = user
    ? `<nav>
        <a href="/dashboard">Dashboard</a>
        ${user.role === 'admin' ? '<a href="/admin">Admin</a>' : ''}
      <button type="button" class="theme-toggle" data-theme-toggle aria-label="Toggle color theme" title="Toggle color theme">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.64 5.64l1.42 1.42m9.88 9.88 1.42 1.42m0-12.72-1.42 1.42m-9.88 9.88-1.42 1.42M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>
        <span>Theme</span>
      </button>
      <form method="post" action="/auth/logout" class="inline">
          <button type="submit" class="link">Sign out</button>
        </form>
        <span class="who">${escapeHtml(user.email)}</span>
      </nav>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · ERPNext Hosting</title>
  <link rel="stylesheet" href="/assets/platform.css">
  <script>
    (function () {
      var stored;
      try { stored = localStorage.getItem('erpnext-hosting-theme'); } catch (_) {}
      var theme = stored === 'light' || stored === 'dark'
        ? stored
        : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.setAttribute('data-theme', theme);
    })();
  </script>
</head>
<body>
  <header>
    <a class="brand" href="${user ? '/dashboard' : '/'}" aria-label="ERPNext Hosting home">
      <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 18.5V5.5h5.2c3 0 4.8 1.6 4.8 4.1 0 2.4-1.8 4-4.8 4H5"/><path d="m13.5 13.5 5.5 5M15 5.5h4v4"/></svg></span>
      <span class="brand-name">ERPNext Hosting</span>
    </a>
    ${nav}
  </header>
  <main>${body}</main>
  <dialog class="confirm-dialog" data-confirm-dialog aria-labelledby="confirmDialogTitle">
    <div class="confirm-content">
      <h2 id="confirmDialogTitle">Confirm action</h2>
      <p data-confirm-message class="muted"></p>
      <div class="confirm-actions">
        <button type="button" class="action secondary" data-confirm-cancel>Cancel</button>
        <button type="button" class="action danger" data-confirm-submit>Confirm</button>
      </div>
    </div>
  </dialog>


  <script src="/assets/platform.js" defer></script>
</body>
</html>`;
}

function hostnameLink(hostname: string): string {
  const safeHostname = escapeHtml(hostname);
  return `<a class="hostname-link" href="https://${safeHostname}" target="_blank" rel="noopener noreferrer">
    ${safeHostname}
    <svg class="external-link-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6m-11 3L20 4"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></svg>
    <span class="sr-only">opens in a new tab</span>
  </a>`;
}

function instanceRow(instance: Instance): string {
  return `<tr>
    <td>${escapeHtml(instance.companyName)}</td>
    <td>${hostnameLink(instance.hostname)}</td>
    <td>${statusBadge(instance.status)}</td>
    <td class="muted">${timestamp(instance.createdAt)}</td>
    <td><a class="manage-link" href="/dashboard/instances/${encodeURIComponent(instance.id)}">Manage</a></td>
  </tr>`;
}

function instanceCard(instance: Instance): string {
  return `<article class="card instance-card">
    <div class="instance-card-top">
      <div>
        <div class="instance-card-name">${escapeHtml(instance.companyName)}</div>
        ${hostnameLink(instance.hostname)}
      </div>
      ${statusBadge(instance.status)}
    </div>
    <p class="muted">Created ${timestamp(instance.createdAt)}</p>
    <a class="manage-link" href="/dashboard/instances/${encodeURIComponent(instance.id)}">Manage workspace</a>
  </article>`;
}

function domainCopyField(value: string): string {
  const safeValue = escapeHtml(value);
  return `<div class="domain-copy">
    <code class="domain-record-value">${safeValue}</code>
    <button type="button" class="action secondary domain-copy-button" data-copy-value="${safeValue}">Copy</button>
    <span class="domain-copy-feedback muted" data-copy-feedback aria-live="polite"></span>
  </div>`;
}

function customDomainPanel(instance: Instance, domainError?: string): string {
  if (instance.status !== 'ready') return '';

  const instancePath = `/dashboard/instances/${encodeURIComponent(instance.id)}`;
  if (!instance.customDomain) {
    return `<section class="card" aria-labelledby="customDomainHeading">
      <h3 id="customDomainHeading">Custom domain</h3>
      <p class="muted">Connect a domain you control to this workspace.</p>
      ${domainError ? `<p class="error domain-error" role="alert">${escapeHtml(domainError)}</p>` : ''}
      <form class="row" method="post" action="${instancePath}/domains?tab=domains">
        <div>
          <label for="customDomain">Hostname</label>
          <input id="customDomain" type="text" name="domain" placeholder="erp.example.com" inputmode="url" autocomplete="off" spellcheck="false" required>
          <p class="muted">Enter a hostname only — no https:// or page path.</p>
        </div>
        <button class="action" type="submit">Continue</button>
      </form>
    </section>`;
  }

  const domain = escapeHtml(instance.customDomain);
  const status = instance.customDomainStatus ?? 'pending';
  const statusLabel = {
    pending: 'DNS setup required',
    configuring: 'Setting up',
    active: 'Connected',
    failed: 'Setup needs attention',
    removing: 'Disconnecting',
  }[status];
  const badgeClass = status === 'active' ? 'ready' : status === 'failed' ? 'failed' : 'pending';
  const dnsStep = status === 'pending' ? 'current' : 'complete';
  const setupStep = status === 'active'
    ? 'complete'
    : status === 'failed'
      ? 'failed'
      : status === 'configuring'
        ? 'current'
        : '';
  const steps = status === 'removing'
    ? ''
    : `<ol class="domain-steps" aria-label="Custom domain setup progress">
        <li class="complete">1. Domain added</li>
        <li class="${dnsStep}" ${dnsStep === 'current' ? 'aria-current="step"' : ''}>2. DNS records</li>
        <li class="${setupStep}" ${setupStep === 'current' || setupStep === 'failed' ? 'aria-current="step"' : ''}>3. Site routing</li>
      </ol>`;
  const txtName = `_erpnext-verification.${instance.customDomain}`;
  const txtValue = `erpnext-domain-verification=${instance.customDomainVerificationToken ?? ''}`;
  const dnsRecords = `<div class="table-wrap">
    <table class="domain-records">
      <thead><tr><th>Type</th><th>Name</th><th>Value</th></tr></thead>
      <tbody>
        <tr>
          <td>TXT · ownership</td>
          <td>${domainCopyField(txtName)}</td>
          <td>${domainCopyField(txtValue)}</td>
        </tr>
        <tr>
          <td>CNAME · traffic</td>
          <td>${domainCopyField(instance.customDomain)}</td>
          <td>${domainCopyField(instance.hostname)}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <details class="domain-help">
    <summary>Using a root domain or a DNS proxy?</summary>
    <p class="muted">For a root domain such as <code>example.com</code>, use your DNS provider’s ALIAS, ANAME, or CNAME-flattening record to point to <code>${escapeHtml(instance.hostname)}</code>. If your provider does not support those, use the A/AAAA addresses that hostname resolves to. DNS must resolve directly to this workspace; disable proxy/CDN mode while connecting.</p>
  </details>`;
  const errorMessage = domainError
    ? `<p class="error domain-error" role="alert">${escapeHtml(domainError)}</p>`
    : '';
  const workerError = instance.customDomainError
    ? `<p class="error domain-error" role="alert">${escapeHtml(instance.customDomainError)}</p>`
    : '';

  let stateContent = '';
  if (status === 'pending') {
    stateContent = `<p>At your DNS provider, add the records below. Once saved, check them here to connect the domain.</p>
      ${dnsRecords}
      <p class="muted">DNS updates can take a little while to appear. You can check again after they propagate.</p>
      <div class="actions">
        <form method="post" action="${instancePath}/domains/verify?tab=domains">
          <button class="action" type="submit">Check DNS and continue</button>
        </form>
        <form method="post" action="${instancePath}/domains/remove?tab=domains" data-confirm="Cancel setup for ${domain}?" data-confirm-label="Cancel setup">
          <button class="action secondary" type="submit">Cancel setup</button>
        </form>
      </div>`;
  } else if (status === 'failed') {
    stateContent = `<p>DNS ownership was confirmed, but workspace setup did not finish. Review the error and retry; your DNS records are shown below.</p>
      ${workerError}
      <details class="domain-help"><summary>Review required DNS records</summary>${dnsRecords}</details>
      <div class="actions">
        <form method="post" action="${instancePath}/domains/verify?tab=domains">
          <button class="action" type="submit">Retry setup</button>
        </form>
        <form method="post" action="${instancePath}/domains/remove?tab=domains" data-confirm="Remove ${domain} from this workspace?" data-confirm-label="Remove domain">
          <button class="action secondary" type="submit">Remove domain</button>
        </form>
      </div>`;
  } else if (status === 'configuring') {
    stateContent = '<p role="status">DNS is verified. We’re configuring ERPNext and requesting HTTPS. This page will update automatically.</p>';
  } else if (status === 'removing') {
    stateContent = '<p role="status">The domain is being disconnected. Remove its DNS records after this finishes.</p>';
  } else {
    stateContent = `<p>Your workspace is connected. HTTPS certificates are managed automatically and may take a few minutes to become available.</p>
      <div class="actions">
        <a class="primary" href="https://${domain}" target="_blank" rel="noopener noreferrer">Open custom domain</a>
        <form method="post" action="${instancePath}/domains/remove?tab=domains" data-confirm="Disconnect ${domain} from this workspace? You will need to remove its DNS record separately." data-confirm-label="Disconnect domain">
          <button class="action secondary" type="submit">Disconnect domain</button>
        </form>
      </div>`;
  }

  return `<section class="card" aria-labelledby="customDomainHeading">
    <div class="domain-flow-heading">
      <div><h3 id="customDomainHeading">Custom domain</h3><p class="muted">${domain}</p></div>
      <span class="badge ${badgeClass}">${statusLabel}</span>
    </div>
    ${steps}
    ${errorMessage}
    ${status === 'failed' ? '' : workerError}
    ${stateContent}
  </section>`;
}

interface WorkspaceTab {
  id: string;
  label: string;
  content: string;
}

function renderWorkspaceTabs(
  tabs: WorkspaceTab[],
  activeTab: string,
  ariaLabel = 'Workspace sections',
): string {
  const tabList = `<div class="workspace-tabs" data-workspace-tabs role="tablist" aria-label="${escapeHtml(ariaLabel)}">
    ${tabs.map((tab) => `<a class="workspace-tab" id="tab-${tab.id}" href="?tab=${tab.id}" role="tab" aria-controls="panel-${tab.id}" aria-selected="${tab.id === activeTab}" tabindex="${tab.id === activeTab ? '0' : '-1'}" data-tab="${tab.id}">${tab.label}</a>`).join('')}
  </div>`;
  const panels = tabs
    .map((tab) => `<section class="workspace-tab-panel" id="panel-${tab.id}" role="tabpanel" aria-labelledby="tab-${tab.id}" tabindex="0" data-workspace-tab-panel="${tab.id}" ${tab.id === activeTab ? '' : 'hidden'}>${tab.content}</section>`)
    .join('');
  return `${tabList}<div class="workspace-tab-panels">${panels}</div>`;
}

function refreshActiveWorkspaceTab(tab: string, delayMs: number): string {
  return `<script>window.setTimeout(function () {
    var activeTab = new URLSearchParams(window.location.search).get('tab') || 'overview';
    if (activeTab === ${JSON.stringify(tab)}) window.location.reload();
  }, ${delayMs});</script>`;
}

function registerUiAssetRoutes(app: FastifyInstance): void {
  app.get('/assets/platform.css', async (_request, reply) => {
    const css = await readFile(new URL('../assets/platform.css', import.meta.url), 'utf8');
    reply.header('cache-control', 'public, max-age=300').type('text/css; charset=utf-8').send(css);
  });
  app.get('/assets/platform.js', async (_request, reply) => {
    const script = await readFile(new URL('../assets/platform.js', import.meta.url), 'utf8');
    reply.header('cache-control', 'public, max-age=300').type('application/javascript; charset=utf-8').send(script);
  });
}

function instanceTabUrl(
  instanceId: string,
  tab: string,
  params: Record<string, string> = {},
): string {
  const query = new URLSearchParams({ ...params, tab });
  return `/dashboard/instances/${encodeURIComponent(instanceId)}?${query}`;
}

export function registerWebRoutes(
  app: FastifyInstance,
  deps: {
    config: AppConfig;
    store: Store;
    instanceService: InstanceService;
    adminService: AdminService;
    backupService: BackupService;
    siteBackupService: SiteBackupService;
  },
): void {
  const { config, store, instanceService, adminService, backupService, siteBackupService } = deps;

  registerUiAssetRoutes(app);

  app.get('/', async (request, reply) => {
    await reply.redirect(request.auth ? '/dashboard' : '/login', 302);
  });

  app.get('/login', async (request, reply) => {
    const query = request.query as { error?: string; returnTo?: string };
    const returnTo = safeReturnTo(query.returnTo);
    const errorBox = query.error
      ? `<div class="card error">Sign-in failed: ${escapeHtml(query.error)}</div>`
      : '';
    const gateMessage = returnTo
      ? '<div class="card" role="status"><p>Sign in to continue to the page you requested.</p></div>'
      : '';
    const loginHref = returnTo
      ? `/auth/login?returnTo=${encodeURIComponent(returnTo)}`
      : '/auth/login';
    const body = `
      ${gateMessage}
      ${errorBox}
      <div class="card">
        <h2>Sign in</h2>
        <p class="muted">Use your Truemoi account to manage your ERPNext sites.</p>
        <a class="primary" href="${loginHref}">Continue with Truemoi</a>
      </div>`;
    reply.type('text/html').send(layout('Sign in', body));
  });

  app.get('/dashboard', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const instances = await instanceService.listFor(user);
    const userBackups = await siteBackupService.listVisible(user);
    const query = request.query as { error?: string };
    const errorBox = query.error
      ? `<div class="card error" role="alert">${escapeHtml(query.error)}</div>`
      : '';
    const backupRows = (backups: typeof userBackups) => backups.map((backup) => {
          const links = backup.parts
            .map((part) => `<a href="/api/site-backups/${encodeURIComponent(backup.id)}/files/${part.kind}">${escapeHtml(part.kind)}</a>`)
            .join(' · ');
          const details = [
            links,
            backup.errorMessage ? `<span class="err-text">${escapeHtml(backup.errorMessage)}</span>` : '',
            !links && !backup.errorMessage ? 'Waiting for worker' : '',
          ].filter(Boolean).join('<br>');
          return `<tr><td>${escapeHtml(backup.hostname)}</td><td>${timestamp(backup.createdAt)}</td><td>${escapeHtml(backup.status)}</td><td>${details}</td></tr>`;
        }).join('');
    const recentBackupRows = backupRows(userBackups.slice(0, 5));
    const olderBackupRows = backupRows(userBackups.slice(5));
    const provisioningForm = `<form class="row provisioning-form" method="post" action="/dashboard/instances" data-password-form>
        <div>
          <label for="name">Company / site name</label>
          <input id="name" type="text" name="name" placeholder="Acme Manufacturing" required maxlength="100">
        </div>
        ${passwordFields('adminPassword', 'confirmAdminPassword', 'ERPNext Administrator password', 'Confirm Administrator password')}
        <button type="submit">Create instance</button>
      </form>
      <p class="muted">Use at least 12 characters; longer passphrases are stronger. Your login is <strong>Administrator</strong>; the password is encrypted for recovery and can be changed later.</p>`;
    const provisioningPanel = instances.length
      ? `<details class="card provision-collapsed">
          <summary>Create another workspace</summary>
          ${provisioningForm}
        </details>`
      : `<section class="card">
          <h2>Create your first workspace</h2>
          ${provisioningForm}
        </section>`;
    const instancesPanel = instances.length
      ? `<section class="card">
          <div class="workspace-section-heading">
            <div><h2>Your workspaces</h2><p class="muted">${instances.length} ${instances.length === 1 ? 'workspace' : 'workspaces'}</p></div>
          </div>
          <div class="table-wrap instances-table"><table>
            <thead><tr><th>Workspace</th><th>Hostname</th><th>Status</th><th>Created</th><th></th></tr></thead>
            <tbody>${instances.map(instanceRow).join('')}</tbody>
          </table></div>
          <div class="instance-cards">${instances.map(instanceCard).join('')}</div>
        </section>`
      : `<section class="card dashboard-empty">
          <h2>No workspaces yet</h2>
          <p class="muted">Create a workspace to get started. It will appear here with its setup status and management controls.</p>
        </section>`;
    const body = `
      ${errorBox}
      <div class="page-heading">
        <div><p class="muted">ERPNext Hosting Console</p><h2>Workspace</h2></div>
        <span class="metric">${instances.length} ${instances.length === 1 ? 'instance' : 'instances'}</span>
      </div>
      ${instancesPanel}
      ${provisioningPanel}`;
    const backupCard = `
      <div class="card">
        <h2>Recent tenant backups</h2>
        <p class="muted">These archives remain available after an instance is removed.</p>
        ${userBackups.length
          ? `<div class="table-wrap"><table><thead><tr><th>Site</th><th>Created</th><th>Status</th><th>Files</th></tr></thead><tbody>${recentBackupRows}</tbody></table></div>
            ${olderBackupRows ? `<details class="domain-help"><summary>Show ${userBackups.length - 5} older backups</summary><div class="table-wrap"><table><thead><tr><th>Site</th><th>Created</th><th>Status</th><th>Files</th></tr></thead><tbody>${olderBackupRows}</tbody></table></div></details>` : ''}`
          : '<p class="muted">No tenant backups are available yet.</p>'}
      </div>`;
    reply.type('text/html').send(layout('Dashboard', `${body}${backupCard}`, user));
  });

  app.post('/dashboard/instances', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const parsed = createFormBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Please check the form fields';
      await reply.redirect(`/dashboard?error=${encodeURIComponent(message)}`, 303);
      return;
    }
    const body = parsed.data;
    try {
      const instance = await instanceService.create(user, {
        companyName: body.name ?? '',
        adminPassword: body.adminPassword,
        idempotencyKey: null,
      });
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(instance.id)}`, 302);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create instance';
      await reply.redirect(`/dashboard?error=${encodeURIComponent(message)}`, 302);
    }
  });

  app.get('/dashboard/instances/:id', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    let instance: Instance;
    try {
      instance = await instanceService.getFor(user, id);
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
      reply.code(404).type('text/html').send(layout('Not found', '<div class="card">Instance not found.</div>', user));
      return;
    }
    const latestJob = await store.findLatestJobForInstance(instance.id);
    const siteBackups = await siteBackupService.listFor(user, instance.id);
    const hasLoginCredentials = await instanceService.hasLoginCredentials(instance.id);
    const ready = instance.status === 'ready';
    const website = ready ? await store.findWebsiteByInstanceId(instance.id) : null;
    const failed = instance.status === 'failed';
    const retryAvailable =
      failed && latestJob?.type === 'provision' && latestJob.status === 'failed';
    const canStopProvisioning =
      ['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status) &&
      latestJob?.type === 'provision' &&
      ['queued', 'running'].includes(latestJob.status);
    const canDelete = ready || failed;
    const pageQuery = request.query as { error?: string; domainError?: string; tab?: string };
    const errorBox = pageQuery.error
      ? `<div class="card error" role="alert">${escapeHtml(pageQuery.error)}</div>`
      : '';
    const availableTabIds = ready
      ? ['overview', 'domains', 'website', 'access', 'backups', 'settings']
      : ['overview', 'settings'];
    const requestedTab = pageQuery.tab ?? 'overview';
    const activeTab = availableTabIds.includes(requestedTab) ? requestedTab : 'overview';
    const urlLine = ready
      ? `<p><a class="primary" href="https://${escapeHtml(instance.hostname)}" target="_blank" rel="noopener">Open ERPNext</a></p>`
      : '';
    const errorLine = instance.errorMessage
      ? `<p class="err-text">Last error: ${escapeHtml(instance.errorMessage)}</p>`
      : '';
    const backupRows = siteBackups.length
      ? siteBackups.map((backup) => {
          const fileLinks = backup.parts
            .map((part) => `<a href="/api/site-backups/${encodeURIComponent(backup.id)}/files/${part.kind}">${escapeHtml(part.kind)} (${Math.ceil(part.sizeBytes / 1024)} KB)</a>`)
            .join(' · ');
          const details = [
            fileLinks,
            backup.errorMessage ? `<span class="err-text">${escapeHtml(backup.errorMessage)}</span>` : '',
            !fileLinks && !backup.errorMessage ? 'Waiting for worker' : '',
          ].filter(Boolean).join('<br>');
          return `<tr><td>${timestamp(backup.createdAt)}</td><td>${statusBadge(backup.status === 'completed' ? 'ready' : backup.status === 'failed' ? 'failed' : 'provisioning')}</td><td>${details}</td></tr>`;
        }).join('')
      : '<tr><td colspan="3" class="muted">No full-site backups yet.</td></tr>';
    const backupPending = siteBackups.some((backup) => backup.status === 'queued' || backup.status === 'running');
    const restorePending = latestJob?.type === 'restore' && ['queued', 'running'].includes(latestJob.status);
    const restoreFailed = latestJob?.type === 'restore' && latestJob.status === 'failed';
    const restoreSucceeded = latestJob?.type === 'restore' && latestJob.status === 'succeeded';
    const credentialChangePending =
      latestJob?.type === 'credentials' && ['queued', 'running'].includes(latestJob.status);
    const credentialChangeFailed =
      latestJob?.type === 'credentials' && latestJob.status === 'failed';
    const credentialChangeSucceeded =
      latestJob?.type === 'credentials' && latestJob.status === 'succeeded';
    const customDomain = customDomainPanel(instance, pageQuery.domainError);
    const credentialsPanel = ready
      ? `<div class="card">
        <h3>ERPNext login</h3>
        <p>Sign in at your workspace using username <strong>Administrator</strong>.</p>
        ${
          hasLoginCredentials
            ? '<p class="muted">A recoverable copy is stored securely. You can change the password below if the current one is unavailable.</p>'
            : '<p class="muted">No recoverable password is stored for this site yet. Set a new password below to establish managed recovery.</p>'
        }
        ${
          credentialChangePending
            ? '<p class="muted" role="status">Password change is being applied. Keep using your current password until the operation completes.</p>'
            : ''
        }
        ${
          credentialChangeSucceeded
            ? '<p class="muted" role="status">Administrator password updated successfully.</p>'
            : ''
        }
        ${
          credentialChangeFailed
            ? `<p class="err-text">Password change failed: ${escapeHtml(latestJob?.lastError ?? 'unknown error')}. The saved current password is unchanged; submit a new password to retry.</p>`
            : ''
        }
        <form class="row" method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/credentials?tab=access" data-password-form>
          ${passwordFields('newAdminPassword', 'confirmNewAdminPassword', 'New Administrator password', 'Confirm new password', credentialChangePending)}
          <button class="action" type="submit" ${credentialChangePending ? 'disabled' : ''}>${hasLoginCredentials ? 'Change password' : 'Set password'}</button>
        </form>
        <p class="muted">Passwords are encrypted in platform storage. A password change is applied by the worker and remains pending until successful. If you change the password directly in ERPNext, its one-way hash cannot be recovered here; update it through this panel to keep recovery in sync.</p>
      </div>`
      : '';
    const restoreStatusMessage = restoreFailed
      ? failed
        ? '<p class="err-text" role="alert">Restore and safety rollback could not be verified. The workspace is unavailable; contact an administrator before using it.</p>'
        : '<p class="muted" role="status">The restore was not applied. Your existing workspace data is intact; see Backups for details.</p>'
      : restoreSucceeded && ready
        ? '<p class="muted" role="status">Restore completed successfully. Your workspace is available.</p>'
        : '';
    const operationPanel = instance.status === 'restoring'
      ? `<section class="card operation-progress" role="status" aria-live="polite" aria-atomic="true">
          <h3>Restoring workspace data</h3>
          <p>ERPNext is temporarily unavailable while we restore the selected backup and verify the site. This can take several minutes.</p>
          <p class="muted">Restore attempt ${latestJob?.attempts ?? 0} of ${latestJob?.maxAttempts ?? 0}</p>
        </section>`
      : retryAvailable
        ? `<section class="card warning">
            <h3>Workspace setup needs attention</h3>
            <p>The last provisioning attempt failed. Retry keeps your workspace URL and removes incomplete setup before trying again.</p>
            <form method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/retry">
              <button class="action" type="submit">Retry provisioning</button>
            </form>
          </section>`
        : instance.status === 'failed' && latestJob?.type === 'restore'
          ? `<section class="card warning" role="alert">
              <h3>Restore needs administrator attention</h3>
              <p>The restore and rollback did not complete successfully. Do not use this workspace until an administrator checks it.</p>
            </section>`
          : ['queued', 'provisioning', 'installing', 'configuring'].includes(instance.status)
            ? `<section class="card operation-progress" role="status" aria-live="polite" aria-atomic="true">
                <h3>Preparing your workspace</h3>
                <p>We’re creating your ERPNext site and checking that it is ready. This page updates automatically.</p>
                <p class="muted">Setup attempt ${latestJob?.attempts ?? 0} of ${latestJob?.maxAttempts ?? 0}</p>
              </section>`
            : '';
    const overviewPanel = `<section class="card operation-progress ${failed ? 'failed' : ''}">
      <div class="workspace-status-heading">
        <div><h3>Workspace status</h3><p class="muted">${hostnameLink(instance.hostname)} · ${escapeHtml(instance.siteName)}</p></div>
        ${statusBadge(instance.status)}
      </div>
      ${errorLine}
      ${restoreStatusMessage}
    </section>
    ${operationPanel}
    ${
      canStopProvisioning
        ? `<section class="card warning">
      <h3>Provisioning is taking too long?</h3>
      <p>Stop this provisioning job if it appears stuck. The incomplete setup remains in place until you retry; retrying removes that partial setup before provisioning again.</p>
      <form method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/stop" data-confirm="Stop provisioning for ${escapeHtml(instance.hostname)}?" data-confirm-label="Stop provisioning">
        <button class="action danger" type="submit">Stop provisioning</button>
      </form>
    </section>`
        : ''
    }`;
    const backupPanel = `<section class="card">
      <div class="workspace-section-heading">
        <div><h3>Full-site backups</h3><p class="muted">Database and uploaded files, stored on the persistent backup volume.</p></div>
        <form method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/backups?tab=backups">
          <button class="action secondary" type="submit">Create backup</button>
        </form>
      </div>
      ${restorePending
        ? `<p class="muted" role="status">Restore is in progress. Your workspace will be available when verification completes.</p>`
        : restoreFailed
          ? `<p class="err-text">The last restore failed: ${escapeHtml(latestJob.lastError ?? 'unknown error')}. Check workspace status before trying again.</p>`
          : ''}
      <div class="table-wrap"><table><thead><tr><th>Created</th><th>Status</th><th>Files / details</th></tr></thead><tbody>${backupRows}</tbody></table></div>
      ${siteBackups.some((backup) => backup.status === 'completed')
        ? `<details class="restore-details">
          <summary>Restore this workspace from a backup</summary>
          <p class="muted">Restoring replaces the current database and uploaded files. A safety backup is created automatically before any changes.</p>
          <form class="row" method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/backups/restore?tab=backups" data-confirm="This replaces current ERPNext data for ${escapeHtml(instance.hostname)}. Continue?" data-confirm-label="Restore workspace">
            <div>
              <label for="restoreBackupId">Backup</label>
              <select id="restoreBackupId" name="backupId" required>
                ${siteBackups.filter((backup) => backup.status === 'completed').map((backup) =>
                  `<option value="${escapeHtml(backup.id)}">${escapeHtml(timestampLabel(backup.createdAt))} · ${Math.ceil(backup.parts.reduce((sum, part) => sum + part.sizeBytes, 0) / 1024)} KB</option>`,
                ).join('')}
              </select>
            </div>
            <div>
              <label for="restoreConfirmSiteName">Type ${escapeHtml(instance.hostname)} to confirm</label>
              <input id="restoreConfirmSiteName" type="text" name="confirmSiteName" autocomplete="off" required>
            </div>
            <button class="action danger" type="submit" ${restorePending ? 'disabled' : ''}>Restore backup</button>
          </form>
        </details>`
        : ''}
    </section>`;
    const settingsPanel = `<section class="card">
      <h3>Workspace settings</h3>
      <form class="row" method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/update?tab=settings">
        <div>
          <label for="companyName">Display name</label>
          <input id="companyName" type="text" name="name" value="${escapeHtml(instance.companyName)}" maxlength="100" required ${instance.status === 'deleting' ? 'disabled' : ''}>
        </div>
        <button class="action secondary" type="submit" ${instance.status === 'deleting' ? 'disabled' : ''}>Save changes</button>
      </form>
      <p class="muted">Changing this label does not rename your ERPNext site or change its URL.</p>
    </section>
    ${
      canDelete
        ? `<section class="card danger-zone">
      <h3>Delete workspace</h3>
      <p class="err-text">This permanently removes the ERPNext site, database, uploaded files, and linked public website with its separate Frappe site and website domain. Download full-site backups first.</p>
      <form class="row" method="post" action="/dashboard/instances/${encodeURIComponent(instance.id)}/delete?tab=settings" data-confirm="This permanently deletes all ERPNext data and the linked public website for ${escapeHtml(instance.hostname)}, including its website domain. Continue?" data-confirm-label="Delete permanently">
        <div>
          <label for="confirmSiteName">Type ${escapeHtml(instance.hostname)} to confirm</label>
          <input id="confirmSiteName" type="text" name="confirmSiteName" autocomplete="off" required>
        </div>
        <button class="action danger" type="submit">Permanently delete site</button>
      </form>
    </section>`
        : ''
    }`;
    const websitePanel = website
      ? `<section class="card">
          <div class="workspace-section-heading">
            <div><h3>Public website</h3><p class="muted">A separate Frappe site for your public pages and website domain.</p></div>
            <span class="badge ${website.siteStatus === 'ready' ? 'ready' : website.siteStatus === 'failed' ? 'failed' : 'pending'}">${escapeHtml(website.siteStatus)}</span>
          </div>
          ${website.siteError ? `<p class="err-text">${escapeHtml(website.siteError)}</p>` : ''}
          ${website.siteStatus === 'ready' && website.status === 'published'
            ? `<p><a class="primary" href="https://${escapeHtml(website.customDomainStatus === 'active' ? website.customDomain! : website.hostname)}" target="_blank" rel="noopener noreferrer">Open public website</a></p>`
            : '<p class="muted">Choose a template, edit pages, and publish independently from your ERP workspace.</p>'}
          <a class="manage-link" href="/dashboard/instances/${encodeURIComponent(instance.id)}/website">${website.siteStatus === 'failed' ? 'Manage or retry website' : 'Manage website'}</a>
        </section>`
      : `<section class="card">
          <h3>Build a public website</h3>
          <p class="muted">Create a polished, separately hosted public presence with editable templates, pages, and a dedicated domain. It does not expose your ERP workspace.</p>
          <a class="action" href="/dashboard/instances/${encodeURIComponent(instance.id)}/website">Choose a website template</a>
        </section>`;
    const tabs: WorkspaceTab[] = [
      { id: 'overview', label: 'Overview', content: overviewPanel },
      ...(ready
        ? [
            { id: 'domains', label: 'Domains', content: customDomain },
            { id: 'website', label: 'Website', content: websitePanel },
            { id: 'access', label: 'Access', content: credentialsPanel },
            { id: 'backups', label: 'Backups', content: backupPanel },
          ]
        : []),
      { id: 'settings', label: 'Settings', content: settingsPanel },
    ];
    const tabPoll = activeTab === 'overview' && !ready && !failed
      ? refreshActiveWorkspaceTab('overview', 5000)
      : activeTab === 'domains' && ['configuring', 'removing'].includes(instance.customDomainStatus ?? '')
        ? refreshActiveWorkspaceTab('domains', 4000)
        : activeTab === 'website' && website && ['queued', 'provisioning', 'publishing'].includes(website.siteStatus)
          ? refreshActiveWorkspaceTab('website', 4000)
        : activeTab === 'access' && credentialChangePending
          ? refreshActiveWorkspaceTab('access', 3000)
          : activeTab === 'backups' && backupPending
            ? refreshActiveWorkspaceTab('backups', 5000)
            : '';
    const body = `
      ${errorBox}
      <div class="workspace-page-heading">
        <a class="workspace-back-link" href="/dashboard">← All workspaces</a>
        <div class="page-heading">
          <div><p class="muted">Workspace</p><h2>${escapeHtml(instance.companyName)}</h2></div>
          ${urlLine}
        </div>
      </div>
      ${renderWorkspaceTabs(tabs, activeTab)}
      ${tabPoll}`;
    reply.type('text/html').send(layout(instance.hostname, body, user));
  });

  app.post('/dashboard/instances/:id/update', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    const body = updateFormBody.parse(request.body ?? {});
    try {
      await instanceService.updateFor(user, id, body.name);
      await reply.redirect(instanceTabUrl(id, 'settings'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update instance';
      await reply.redirect(instanceTabUrl(id, 'settings', { error: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/domains', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    const parsed = customDomainFormBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Enter a valid custom hostname';
      await reply.redirect(instanceTabUrl(id, 'domains', { domainError: message }), 303);
      return;
    }
    try {
      await instanceService.addCustomDomain(user, id, parsed.data.domain);
      await reply.redirect(instanceTabUrl(id, 'domains'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add custom domain';
      await reply.redirect(instanceTabUrl(id, 'domains', { domainError: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/domains/verify', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await instanceService.verifyCustomDomain(user, id);
      await reply.redirect(instanceTabUrl(id, 'domains'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not verify custom domain';
      await reply.redirect(instanceTabUrl(id, 'domains', { domainError: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/domains/remove', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await instanceService.removeCustomDomain(user, id);
      await reply.redirect(instanceTabUrl(id, 'domains'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not remove custom domain';
      await reply.redirect(instanceTabUrl(id, 'domains', { domainError: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/credentials', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    const parsed = credentialsFormBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Please check the password fields';
      await reply.redirect(instanceTabUrl(id, 'access', { error: message }), 303);
      return;
    }
    const body = parsed.data;
    try {
      await instanceService.changeLoginPassword(user, id, body.adminPassword);
      await reply.redirect(instanceTabUrl(id, 'access'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not change login password';
      await reply.redirect(instanceTabUrl(id, 'access', { error: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/delete', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    const body = deleteFormBody.parse(request.body ?? {});
    try {
      await instanceService.deleteFor(user, id, body.confirmSiteName);
      await reply.redirect('/dashboard', 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not delete instance';
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}?error=${encodeURIComponent(message)}`, 303);
    }
  });

  app.post('/dashboard/instances/:id/backups', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await siteBackupService.request(user, id);
      await reply.redirect(instanceTabUrl(id, 'backups'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not start site backup';
      await reply.redirect(instanceTabUrl(id, 'backups', { error: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/backups/restore', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    const parsed = restoreFormBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Select a backup and confirm the workspace hostname';
      await reply.redirect(instanceTabUrl(id, 'backups', { error: message }), 303);
      return;
    }
    try {
      await siteBackupService.requestRestore(
        user,
        id,
        parsed.data.backupId,
        parsed.data.confirmSiteName,
      );
      await reply.redirect(instanceTabUrl(id, 'overview'), 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not start workspace restore';
      await reply.redirect(instanceTabUrl(id, 'backups', { error: message }), 303);
    }
  });

  app.post('/dashboard/instances/:id/retry', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await instanceService.retry(user, id);
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}`, 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not retry provisioning';
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}?error=${encodeURIComponent(message)}`, 303);
    }
  });

  app.post('/dashboard/instances/:id/stop', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await instanceService.stopProvisioning(user, id);
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}`, 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not stop provisioning';
      await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}?error=${encodeURIComponent(message)}`, 303);
    }
  });

  app.get('/admin', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const users = await adminService.listUsers(user);
    const instances = await adminService.listInstances(user);
    const audit = await adminService.listAudit(user, 50);
    const backups = await backupService.listBackups(user);
    const siteBackups = await siteBackupService.listAllForAdmin(user);
    const siteBackupSettings = await siteBackupService.getSettings(user);
    const adminQuery = request.query as { error?: string; tab?: string };
    const adminError = adminQuery.error
      ? `<div class="card error" role="alert">${escapeHtml(adminQuery.error)}</div>`
      : '';
    const adminTabIds = ['workspaces', 'users', 'backups', 'activity'];
    const activeAdminTab = adminTabIds.includes(adminQuery.tab ?? '')
      ? adminQuery.tab!
      : 'workspaces';
    const userEmails = new Map(users.map((listedUser) => [listedUser.id, listedUser.email]));

    const userRows = users
      .map(
        (u) => `<tr>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.role)}</td>
        <td>${u.disabled ? 'disabled' : 'active'}</td>
        <td>
          <form method="post" action="/admin/users/${encodeURIComponent(u.id)}/role" class="inline" data-confirm="${escapeHtml(u.role === 'admin' ? `Remove administrator access from ${u.email}?` : `Grant administrator access to ${u.email}?`)}" data-confirm-label="${u.role === 'admin' ? 'Demote user' : 'Promote user'}">
            <input type="hidden" name="role" value="${u.role === 'admin' ? 'user' : 'admin'}">
            <button class="action secondary" type="submit">${u.role === 'admin' ? 'Demote' : 'Promote'}</button>
          </form>
          <form method="post" action="/admin/users/${encodeURIComponent(u.id)}/disabled" class="inline" data-confirm="${escapeHtml(u.disabled ? `Re-enable ${u.email}'s account?` : `Disable ${u.email}'s account?`)}" data-confirm-label="${u.disabled ? 'Enable account' : 'Disable account'}">
            <input type="hidden" name="disabled" value="${u.disabled ? 'false' : 'true'}">
            <button class="action ${u.disabled ? '' : 'danger'}" type="submit">${u.disabled ? 'Enable' : 'Disable'}</button>
          </form>
        </td>
      </tr>`,
      )
      .join('');

    const instanceRows = (await Promise.all(instances.map(async (i) => {
      const latestJob = await store.findLatestJobForInstance(i.id);
      const retryAvailable =
        i.status === 'failed' && latestJob?.type === 'provision' && latestJob.status === 'failed';
      const stopAvailable =
        ['queued', 'provisioning', 'installing', 'configuring'].includes(i.status) &&
        latestJob?.type === 'provision' &&
        ['queued', 'running'].includes(latestJob.status);
      return `<tr>
        <td>${escapeHtml(i.companyName)}</td>
        <td>${hostnameLink(i.hostname)}</td>
        <td>${statusBadge(i.status)}</td>
        <td class="muted">${escapeHtml(userEmails.get(i.ownerUserId) ?? i.ownerUserId)}</td>
        <td>
          <a class="manage-link" href="/dashboard/instances/${encodeURIComponent(i.id)}">Manage</a>
          <form method="post" action="/admin/instances/${encodeURIComponent(i.id)}/retry" class="inline">
            <button class="action secondary" type="submit" ${retryAvailable ? '' : 'disabled'}>Retry</button>
          </form>
          ${stopAvailable ? `<form method="post" action="/admin/instances/${encodeURIComponent(i.id)}/stop" class="inline" data-confirm="Stop provisioning for ${escapeHtml(i.hostname)}?" data-confirm-label="Stop provisioning">
            <button class="action danger" type="submit">Stop</button>
          </form>` : ''}
        </td>
      </tr>`;
    }))).join('');

    const auditRows = audit
      .map(
        (a) => `<tr>
        <td class="muted">${timestamp(a.createdAt)}</td>
        <td>${escapeHtml(a.action)}</td>
        <td class="muted">${escapeHtml(a.targetType ?? '')} ${escapeHtml(a.targetId ?? '')}</td>
      </tr>`,
      )
      .join('');

    const backupRows = backups
      .map(
        (b) => `<tr>
        <td>${escapeHtml(b.label ?? '(unlabeled)')}</td>
        <td class="muted">${escapeHtml(JSON.stringify(b.counts))}</td>
        <td class="muted">${timestamp(b.createdAt)}</td>
        <td>
          <a href="/api/admin/backup/${encodeURIComponent(b.id)}/download">Download</a>
          <form method="post" action="/admin/backup/${encodeURIComponent(b.id)}/restore" class="inline" data-confirm="Restore platform data from ${escapeHtml(b.label ?? 'this backup')}? This may replace current platform records." data-confirm-label="Restore platform backup">
            <button class="action secondary" type="submit">Restore</button>
          </form>
          <form method="post" action="/admin/backup/${encodeURIComponent(b.id)}/delete" class="inline" data-confirm="Permanently delete platform backup ${escapeHtml(b.label ?? b.id)}?" data-confirm-label="Delete backup">
            <button class="action danger" type="submit">Delete</button>
          </form>
        </td>
      </tr>`,
      )
      .join('');

    const backupTable =
      backups.length > 0
        ? `<table id="adminPlatformBackupsTable"><thead><tr><th>Label</th><th>Counts</th><th>Created</th><th></th></tr></thead><tbody>${backupRows}</tbody></table>`
        : '<p class="muted">No stored backups yet.</p>';
    const siteBackupRows = siteBackups.length
      ? siteBackups.map((backup) => {
          const files = backup.parts
            .map((part) => `<a href="/api/site-backups/${encodeURIComponent(backup.id)}/files/${part.kind}">${escapeHtml(part.kind)}</a>`)
            .join(' · ');
        const details = [
          files,
          backup.errorMessage ? `<span class="err-text">${escapeHtml(backup.errorMessage)}</span>` : '',
          !files && !backup.errorMessage ? 'Queued' : '',
        ].filter(Boolean).join('<br>');
        return `<tr><td>${escapeHtml(backup.hostname)}</td><td>${timestamp(backup.createdAt)}</td><td>${escapeHtml(backup.status)}</td><td>${details}</td></tr>`;
        }).join('')
      : '<tr><td colspan="4" class="muted">No tenant backups yet.</td></tr>';

    const workspacePanel = `<section class="card">
      <h2>All instances</h2>
      <label class="table-filter">Search workspaces<input type="search" data-table-filter="adminInstancesTable" placeholder="Search name, hostname, owner, or status"></label>
      <div class="table-wrap"><table id="adminInstancesTable"><thead><tr><th>Workspace</th><th>Hostname</th><th>Status</th><th>Owner</th><th>Actions</th></tr></thead><tbody>${instanceRows}</tbody></table></div>
    </section>`;
    const usersPanel = `<section class="card">
      <h2>Users</h2>
      <label class="table-filter">Search users<input type="search" data-table-filter="adminUsersTable" placeholder="Search email, role, or status"></label>
      <div class="table-wrap"><table id="adminUsersTable"><thead><tr><th>Email</th><th>Role</th><th>State</th><th>Actions</th></tr></thead><tbody>${userRows}</tbody></table></div>
    </section>`;
    const backupsPanel = `<section class="card">
        <h2>Tenant data backups</h2>
        <p class="muted">Full Bench archives include tenant database and files. Backups are retained on persistent storage; no automatic retention deletion is configured.</p>
        <label class="table-filter">Search tenant backups<input type="search" data-table-filter="adminSiteBackupsTable" placeholder="Search site, date, or status"></label>
        <div class="table-wrap"><table id="adminSiteBackupsTable"><thead><tr><th>Site</th><th>Created</th><th>Status</th><th>Download</th></tr></thead><tbody>${siteBackupRows}</tbody></table></div>
      </section>
      <section class="card">
        <h2>Tenant backup policy</h2>
        <form method="post" action="/admin/site-backup-settings" class="row">
          <div>
            <label><input type="checkbox" name="automaticEnabled" value="on" ${siteBackupSettings.automaticEnabled ? 'checked' : ''}> Enable automatic full-site backups</label>
            <label for="backupInterval">Schedule</label>
            <select id="backupInterval" name="intervalHours">
              <option value="24" ${siteBackupSettings.intervalHours === 24 ? 'selected' : ''}>Daily</option>
              <option value="168" ${siteBackupSettings.intervalHours === 168 ? 'selected' : ''}>Weekly</option>
            </select>
          </div>
          <div><label for="s3Endpoint">S3-compatible endpoint (optional)</label><input id="s3Endpoint" type="text" name="s3Endpoint" value="${escapeHtml(siteBackupSettings.s3Endpoint ?? '')}" placeholder="https://s3.example.com"></div>
          <div><label for="s3Bucket">Bucket</label><input id="s3Bucket" type="text" name="s3Bucket" value="${escapeHtml(siteBackupSettings.s3Bucket ?? '')}" placeholder="erpnext-backups"></div>
          <div><label for="s3Region">Region</label><input id="s3Region" type="text" name="s3Region" value="${escapeHtml(siteBackupSettings.s3Region ?? '')}" placeholder="us-east-1"></div>
          <div><label for="s3AccessKeyId">S3 access key ID</label><input id="s3AccessKeyId" type="password" name="s3AccessKeyId" autocomplete="new-password" placeholder="${siteBackupSettings.s3CredentialsConfigured ? 'Saved; leave blank to keep' : 'Enter access key ID'}"></div>
          <div><label for="s3SecretAccessKey">S3 secret access key</label><input id="s3SecretAccessKey" type="password" name="s3SecretAccessKey" autocomplete="new-password" placeholder="${siteBackupSettings.s3CredentialsConfigured ? 'Saved; leave blank to keep' : 'Enter secret access key'}"></div>
          ${
            siteBackupSettings.s3CredentialsConfigured
              ? '<label><input type="checkbox" name="clearS3Credentials" value="on"> Clear saved S3 credentials</label>'
              : ''
          }
          <button class="action" type="submit">Save backup policy</button>
        </form>
        <p class="muted">S3 credentials and per-instance Administrator passwords are encrypted before storage. Configure the same persistent BACKUP_CREDENTIALS_ENCRYPTION_KEY in API and worker deployments. Local full backups remain available if remote upload fails. Next run: ${siteBackupSettings.nextRunAt ? timestamp(siteBackupSettings.nextRunAt) : 'not scheduled'}.</p>
      </section>
      <section class="card">
        <h2>Backup &amp; restore</h2>
        <p class="muted">Platform snapshots contain accounts, ownership, instances and jobs — never sessions, tokens, or ERPNext business data. Instance login passwords are included only as encrypted ciphertext; retain the matching BACKUP_CREDENTIALS_ENCRYPTION_KEY to restore them.</p>
        <p class="row" style="align-items:center">
          <a class="primary" href="/api/admin/backup/export">Download current state</a>
          <form method="post" action="/admin/backup" class="inline row" style="align-items:center">
            <input type="text" name="label" placeholder="Label (optional)" maxlength="200">
            <button class="action" type="submit">Save backup</button>
          </form>
        </p>
        ${backups.length > 0 ? `<label class="table-filter">Search platform backups<input type="search" data-table-filter="adminPlatformBackupsTable" placeholder="Search label or date"></label>` : ''}
        ${backupTable}
        <h3>Restore from file</h3>
        <p class="row" style="align-items:center">
          <input type="file" id="backupFile" accept="application/json,.json">
          <label class="inline"><input type="checkbox" id="dryRun" checked> Dry run</label>
          <input type="text" id="baseDomain" placeholder="Base domain override (optional)">
          <button class="action" id="importBtn" type="button">Import</button>
        </p>
        <pre id="importResult" class="muted"></pre>
      </section>`;
    const activityPanel = `<section class="card">
        <h2>Recent activity</h2>
        <label class="table-filter">Search activity<input type="search" data-table-filter="adminActivityTable" placeholder="Search action or target"></label>
        <div class="table-wrap"><table id="adminActivityTable"><thead><tr><th>Time</th><th>Action</th><th>Target</th></tr></thead><tbody>${auditRows}</tbody></table></div>
      </section>`;
    const adminTabs: WorkspaceTab[] = [
      { id: 'workspaces', label: 'Workspaces', content: workspacePanel },
      { id: 'users', label: 'Users', content: usersPanel },
      { id: 'backups', label: 'Backups', content: backupsPanel },
      { id: 'activity', label: 'Activity', content: activityPanel },
    ];
    const body = `
      ${adminError}
      <div class="page-heading"><div><p class="muted">Operations &amp; governance</p><h2>Administration</h2></div></div>
      ${renderWorkspaceTabs(adminTabs, activeAdminTab, 'Administration sections')}
      <script>
      (function () {
        var btn = document.getElementById('importBtn');
        if (!btn) return;
        btn.addEventListener('click', function () {
          var fileInput = document.getElementById('backupFile');
          var out = document.getElementById('importResult');
          if (!fileInput.files || !fileInput.files[0]) { out.textContent = 'Choose a backup file first.'; return; }
          fileInput.files[0].text().then(function (text) {
            var snapshot;
            try { snapshot = JSON.parse(text); } catch (e) { out.textContent = 'Invalid JSON: ' + e.message; return; }
            var dryRun = document.getElementById('dryRun').checked;
            var override = document.getElementById('baseDomain').value;
            if (!dryRun && !window.confirm('Importing this snapshot will change platform records. Continue?')) return;
            var body = { snapshot: snapshot, dryRun: dryRun };
            if (override) body.baseDomainOverride = override;
            out.textContent = 'Importing…';
            return fetch('/api/admin/backup/import', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body)
            }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
              .then(function (res) {
                out.textContent = JSON.stringify(res.data, null, 2);
                if (res.ok && !dryRun) setTimeout(function () { location.reload(); }, 1500);
              });
          }).catch(function (e) { out.textContent = 'Import failed: ' + e.message; });
        });
      })();
      </script>`;
    reply.type('text/html').send(layout('Admin', body, user));
  });

  // HTML form handlers for admin actions.
  app.post('/admin/instances/:id/retry', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await adminService.retryInstance(user, id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not retry instance';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=workspaces`, 303);
      return;
    }
    await reply.redirect('/admin?tab=workspaces', 303);
  });

  app.post('/admin/instances/:id/stop', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      await instanceService.stopProvisioning(user, id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not stop provisioning';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=workspaces`, 303);
      return;
    }
    await reply.redirect('/admin?tab=workspaces', 303);
  });

  app.post('/admin/users/:id/role', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      const body = roleFormBody.parse(request.body ?? {});
      await adminService.setUserRole(user, id, body.role);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update user role';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=users`, 303);
      return;
    }
    await reply.redirect('/admin?tab=users', 303);
  });

  app.post('/admin/users/:id/disabled', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = request.params as { id: string };
    try {
      const body = disabledFormBody.parse(request.body ?? {});
      const disabled = body.disabled === 'true';
      await adminService.setUserDisabled(user, id, disabled);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update user status';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=users`, 303);
      return;
    }
    await reply.redirect('/admin?tab=users', 303);
  });

  app.post('/admin/backup', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const body = request.body as { label?: string } | undefined;
    try {
      await backupService.createBackup(user, body?.label ?? null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create platform snapshot';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=backups`, 303);
      return;
    }
    await reply.redirect('/admin?tab=backups', 303);
  });

  app.post('/admin/site-backup-settings', { preHandler: [requirePageAuth, requireAdmin] }, async (request, reply) => {
    const { user } = getAuth(request);
    const body = siteBackupSettingsForm.parse(request.body ?? {});
    try {
      await siteBackupService.updateSettings(user, {
        automaticEnabled: body.automaticEnabled === 'on',
        intervalHours: Number(body.intervalHours),
        s3Endpoint: body.s3Endpoint?.trim() || null,
        s3Bucket: body.s3Bucket?.trim() || null,
        s3Region: body.s3Region?.trim() || null,
        s3AccessKeyId: body.s3AccessKeyId,
        s3SecretAccessKey: body.s3SecretAccessKey,
        clearS3Credentials: body.clearS3Credentials === 'on',
      });
      await reply.redirect('/admin?tab=backups', 303);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update backup policy';
      await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=backups`, 303);
    }
  });

  app.post(
    '/admin/backup/:id/restore',
    { preHandler: [requirePageAuth, requireAdmin] },
    async (request, reply) => {
      const { user } = getAuth(request);
      const { id } = request.params as { id: string };
      try {
        const backup = await backupService.getBackup(user, id);
        await backupService.importState(user, backup.payload, { dryRun: false });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not restore platform snapshot';
        await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=backups`, 303);
        return;
      }
      await reply.redirect('/admin?tab=backups', 303);
    },
  );

  app.post(
    '/admin/backup/:id/delete',
    { preHandler: [requirePageAuth, requireAdmin] },
    async (request, reply) => {
      const { user } = getAuth(request);
      const { id } = request.params as { id: string };
      try {
        await backupService.deleteBackup(user, id);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not delete platform snapshot';
        await reply.redirect(`/admin?error=${encodeURIComponent(message)}&tab=backups`, 303);
        return;
      }
      await reply.redirect('/admin?tab=backups', 303);
    },
  );
}
