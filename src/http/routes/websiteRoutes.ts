import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { WebsiteService } from '../../websites/websiteService.js';
import { renderWebsitePage } from '../../websites/renderer.js';
import {
  WEBSITE_BLOCK_TYPES,
  createWebsiteBody,
  pageSettingsBody,
  websiteBlockSchema,
  websiteDomainBody,
  websiteSettingsBody,
  switchWebsiteTemplateBody,
  type WebsitePage,
} from '../../websites/types.js';
import { getAuth, requireAuth, requirePageAuth } from '../../auth/middleware.js';
import { NotFoundError } from '../../domain/errors.js';
import type { Website, WebsiteDomainAlias, User } from '../../domain/types.js';

const expectedVersionSchema = z.object({ expectedVersion: z.number().int().min(1) });
const createPageBody = expectedVersionSchema.extend({
  title: z.string().trim().min(1).max(120),
});
const savePageBody = expectedVersionSchema.extend({
  settings: pageSettingsBody,
  blocks: z.array(websiteBlockSchema).min(1).max(32),
});
const switchTemplateBody = expectedVersionSchema.extend(switchWebsiteTemplateBody.shape);
const addBlockBody = expectedVersionSchema.extend({
  type: z.enum(WEBSITE_BLOCK_TYPES),
});
const moveBlockBody = expectedVersionSchema.extend({
  direction: z.enum(['up', 'down']),
});
const websiteIdParams = z.object({ id: z.string().min(1) });
const pageParams = z.object({ id: z.string().min(1), pageId: z.string().min(1) });
const blockParams = pageParams.extend({ blockId: z.string().min(1) });
const versionBody = expectedVersionSchema;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pageLink(page: WebsitePage, currentId: string): string {
  const active = page.id === currentId ? ' aria-current="page"' : '';
  return `<a class="manage-link" href="?page=${encodeURIComponent(page.id)}"${active}>${escapeHtml(page.title)}${page.status === 'published' ? ' <span class="muted">Live</span>' : ''}</a>`;
}

function blockEditor(website: Website, page: WebsitePage, busy: boolean): string {
  return page.draftBlocks.map((block, index) => {
    const items = block.items.map((item) => `<div class="website-item" data-website-item>
      <label>Item title<input name="itemTitle" maxlength="180" value="${escapeHtml(item.title)}"></label>
      <label>Supporting text<textarea name="itemBody" maxlength="1200" rows="2">${escapeHtml(item.body)}</textarea></label>
      <label>Label or attribution<input name="itemMeta" maxlength="180" value="${escapeHtml(item.meta)}"></label>
      <button class="action secondary" type="button" data-website-item-remove ${busy ? 'disabled' : ''}>Remove item</button>
    </div>`).join('');
    return `<fieldset class="card website-block" data-website-block data-block-id="${escapeHtml(block.id)}">
      <div class="website-block-heading">
        <div><p class="muted">Section ${index + 1}</p><h3>${escapeHtml(block.type.replaceAll('-', ' '))}</h3></div>
        <div class="website-block-actions">
          <button class="action secondary" type="button" data-website-action="move-block" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(page.id)}/blocks/${encodeURIComponent(block.id)}/move" data-direction="up" data-version="${website.version}" ${busy || index === 0 ? 'disabled' : ''} aria-label="Move section up">↑</button>
          <button class="action secondary" type="button" data-website-action="move-block" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(page.id)}/blocks/${encodeURIComponent(block.id)}/move" data-direction="down" data-version="${website.version}" ${busy || index === page.draftBlocks.length - 1 ? 'disabled' : ''} aria-label="Move section down">↓</button>
          <button class="action danger" type="button" data-website-action="remove-block" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(page.id)}/blocks/${encodeURIComponent(block.id)}" data-version="${website.version}" ${busy ? 'disabled' : ''}>Remove section</button>
        </div>
      </div>
      <input type="hidden" name="type" value="${escapeHtml(block.type)}">
      <div class="row">
        <label>Eyebrow<input name="eyebrow" maxlength="100" value="${escapeHtml(block.eyebrow)}"></label>
        <label>Heading<input name="heading" maxlength="180" value="${escapeHtml(block.heading)}"></label>
      </div>
      <label>Section copy<textarea name="body" maxlength="3000" rows="4">${escapeHtml(block.body)}</textarea></label>
      <div class="row">
        <label>Button label<input name="ctaLabel" maxlength="80" value="${escapeHtml(block.ctaLabel)}"></label>
        <label>Button link<input name="ctaHref" maxlength="2048" value="${escapeHtml(block.ctaHref)}" placeholder="/contact or https://…"></label>
      </div>
      <label>Image URL (HTTPS)<input name="imageUrl" type="url" maxlength="2048" value="${escapeHtml(block.imageUrl)}" placeholder="https://…"></label>
      <label>Image description<input name="imageAlt" maxlength="240" value="${escapeHtml(block.imageAlt)}" placeholder="Describe the image for visitors using assistive technology"></label>
      ${block.type === 'custom-content' ? `<label>Safe HTML<textarea name="customHtml" maxlength="8000" rows="10" spellcheck="false">${escapeHtml(block.customHtml)}</textarea><span class="muted">Scripts, forms, embeds, event handlers, and unsafe links are removed.</span></label>
      <label>Scoped CSS<textarea name="customCss" maxlength="4000" rows="8" spellcheck="false">${escapeHtml(block.customCss)}</textarea><span class="muted">CSS must target content under .custom-content. External resources and at-rules are not supported.</span></label>` : ''}
      <div data-website-items>${items}</div>
      <button class="action secondary" type="button" data-website-item-add ${busy ? 'disabled' : ''}>Add content item</button>
    </fieldset>`;
  }).join('');
}

function websiteLayout(title: string, body: string, user: User): string {
  const theme = `(function(){var s;try{s=localStorage.getItem('erpnext-hosting-theme')}catch(_){}document.documentElement.setAttribute('data-theme',s==='dark'||s==='light'?s:'light')})();`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)} · ERPNext Hosting</title>
    <link rel="stylesheet" href="/assets/platform.css">
    <script>${theme}</script>
  </head><body>
    <header><a class="brand" href="/dashboard"><span class="brand-name">ERPNext Hosting</span></a>
      <nav><a href="/dashboard">Dashboard</a><span class="who">${escapeHtml(user.email)}</span></nav>
    </header>
    <main class="website-builder-main">${body}</main>
    <script src="/assets/website-builder.js" defer></script>
  </body></html>`;
}

function builderPage(
  website: Website,
  domainAliases: WebsiteDomainAlias[],
  selectedPage: WebsitePage | null,
  templates: ReturnType<WebsiteService['templates']>,
  user: User,
  message = '',
): string {
  const busy = website.siteStatus === 'queued' || website.siteStatus === 'provisioning' ||
    website.siteStatus === 'publishing' || ['configuring', 'removing'].includes(website.customDomainStatus ?? '') ||
    domainAliases.some((alias) => ['configuring', 'removing'].includes(alias.status));
  const statusText: Record<Website['siteStatus'], string> = {
    queued: 'Waiting for website provisioning',
    provisioning: 'Creating a separate Frappe website site',
    ready: 'Website site ready',
    publishing: 'Publishing content to Frappe',
    failed: 'Website site needs attention',
  };
  const statusPanel = `<section class="card operation-progress ${website.siteStatus === 'failed' ? 'failed' : ''}" role="status">
    <div class="workspace-status-heading"><div><h2>Public website</h2><p class="muted">${escapeHtml(statusText[website.siteStatus])}</p></div>
      <span class="badge ${website.siteStatus === 'ready' ? 'ready' : website.siteStatus === 'failed' ? 'failed' : 'pending'}">${escapeHtml(website.siteStatus)}</span>
    </div>
    ${website.siteError ? `<p class="err-text">${escapeHtml(website.siteError)}</p>` : ''}
    ${website.siteStatus === 'failed' ? `<button class="action" type="button" data-website-action="retry-provision" data-url="/api/websites/${encodeURIComponent(website.id)}/retry">Retry site setup</button>` : ''}
    ${website.siteStatus === 'ready'
      ? `<p><a class="primary" href="https://${escapeHtml(website.customDomainStatus === 'active' ? website.customDomain! : website.hostname)}" target="_blank" rel="noopener noreferrer">Open website</a></p>`
      : ''}
  </section>`;
  const settings = `<section class="card">
    <h2>Brand and identity</h2>
    <form data-website-settings action="/api/websites/${encodeURIComponent(website.id)}/settings">
      <input type="hidden" name="expectedVersion" value="${website.version}">
      <div class="row">
        <label>Website name<input name="title" maxlength="120" required value="${escapeHtml(website.title)}"></label>
        <label>Tagline<input name="tagline" maxlength="240" value="${escapeHtml(website.tagline)}"></label>
      </div>
      <div class="row">
        <label>Brand accent<input name="accentColor" type="color" value="${escapeHtml(website.accentColor)}"></label>
        <label>Logo URL (HTTPS)<input name="logoUrl" type="url" maxlength="2048" value="${escapeHtml(website.logoUrl)}" placeholder="https://…"></label>
      </div>
      <button class="action secondary" type="submit" ${busy ? 'disabled' : ''}>Save identity</button>
    </form>
  </section>`;
  const templateChooser = `<section class="card website-template-chooser">
    <div class="workspace-section-heading"><div><h2>Website templates</h2><p class="muted">Switch the page layout while keeping your brand settings and domains.</p></div></div>
    <p class="website-template-notice"><strong>Replacing a template replaces all current pages.</strong> If your site is live, the new template pages will be published after the update completes. Review starter copy before sharing it.</p>
    <div class="website-template-grid">${templates.map((template) => `<article class="card website-template-card">
      <div class="website-template-copy"><p class="eyebrow">${template.pages.length} starter pages${template.id === website.templateId ? ' · Current' : ''}</p>
        <h3>${escapeHtml(template.name)}</h3><p>${escapeHtml(template.description)}</p></div>
      <div class="website-template-pages" role="group" aria-label="Included pages">${template.pages.map((page) => `<span>${escapeHtml(page.title)}</span>`).join('')}</div>
      <button class="action secondary" type="button" data-website-action="switch-template"
        data-url="/api/websites/${encodeURIComponent(website.id)}/template"
        data-template-id="${escapeHtml(template.id)}" data-version="${website.version}"
        ${busy || website.siteStatus !== 'ready' ? 'disabled' : ''}>
        ${template.id === website.templateId ? 'Reset to this template' : 'Use this template'}
      </button>
    </article>`).join('')}</div>
  </section>`;
  const pages = `<section class="card website-pages-panel">
    <div class="workspace-section-heading"><div><h2>Pages</h2><p class="muted">Edit drafts, preview privately, and publish when ready.</p></div></div>
    <nav class="website-page-list" aria-label="Website pages">${website.pages.map((page) => pageLink(page, selectedPage?.id ?? '')).join('')}</nav>
    <form data-website-create-page action="/api/websites/${encodeURIComponent(website.id)}/pages" class="row">
      <input type="hidden" name="expectedVersion" value="${website.version}">
      <label>Add a page<input name="title" maxlength="120" placeholder="e.g. Our team" required ${website.pages.length >= 40 || busy ? 'disabled' : ''}></label>
      <button class="action secondary" type="submit" ${website.pages.length >= 40 || busy ? 'disabled' : ''}>Add page</button>
    </form>
  </section>`;
  const editor = selectedPage
    ? `<section class="card">
        <div class="workspace-section-heading"><div><p class="muted">Page editor</p><h2>${escapeHtml(selectedPage.title)}</h2></div>
          <div class="website-block-actions">
            <a class="action secondary" href="/dashboard/instances/${encodeURIComponent(website.instanceId)}/website/preview/${encodeURIComponent(selectedPage.id)}" target="_blank" rel="noopener">Preview draft</a>
            ${selectedPage.slug === 'home' ? '' : `<button class="action danger" type="button" data-website-action="delete-page" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}" data-version="${website.version}" ${busy ? 'disabled' : ''}>Delete page</button>`}
          </div>
        </div>
        <form data-website-page-form action="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}">
          <input type="hidden" name="expectedVersion" value="${website.version}">
          <div class="row">
            <label>Page title<input name="title" maxlength="120" required value="${escapeHtml(selectedPage.title)}"></label>
            <label>URL slug<input name="slug" maxlength="80" pattern="[a-z0-9]+(-[a-z0-9]+)*" required value="${escapeHtml(selectedPage.slug)}"></label>
          </div>
          <label>Search title<input name="metaTitle" maxlength="160" value="${escapeHtml(selectedPage.metaTitle)}"></label>
          <label>Search description<textarea name="metaDescription" maxlength="320" rows="2">${escapeHtml(selectedPage.metaDescription)}</textarea></label>
          ${blockEditor(website, selectedPage, busy)}
          <button class="action" type="submit" ${busy ? 'disabled' : ''}>${selectedPage.status === 'published' ? 'Save and publish changes' : 'Save page draft'}</button>
        </form>
        <div class="website-add-block">
          <label for="newBlockType">Add a section</label>
          <select id="newBlockType">${WEBSITE_BLOCK_TYPES.map((type) => `<option value="${type}">${escapeHtml(type.replaceAll('-', ' '))}</option>`).join('')}</select>
          <button class="action secondary" type="button" data-website-action="add-block" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}/blocks" data-version="${website.version}" ${selectedPage.draftBlocks.length >= 32 || busy ? 'disabled' : ''}>Add section</button>
        </div>
        <div class="website-publish-actions">
          <span class="muted">${selectedPage.status === 'published' ? `Live since ${escapeHtml(selectedPage.publishedAt?.toLocaleDateString() ?? 'recently')}` : 'Draft changes stay private until published.'}</span>
          ${selectedPage.status === 'published'
            ? `<div class="website-block-actions">${JSON.stringify(selectedPage.draftBlocks) !== JSON.stringify(selectedPage.publishedBlocks)
              ? `<button class="action" type="button" data-website-action="publish" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}/publish" data-version="${website.version}" ${busy ? 'disabled' : ''}>Publish section changes</button>`
              : '<span class="badge ready">Published</span>'}
              <button class="action danger" type="button" data-website-action="unpublish" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}/unpublish" data-version="${website.version}" ${busy || (selectedPage.slug === 'home' && Boolean(website.customDomain)) ? 'disabled' : ''}>Unpublish page</button></div>
              ${selectedPage.slug === 'home' && website.customDomain ? '<p class="muted">Remove the primary domain and all aliases before unpublishing the homepage.</p>' : ''}`
            : `<button class="action" type="button" data-website-action="publish" data-url="/api/websites/${encodeURIComponent(website.id)}/pages/${encodeURIComponent(selectedPage.id)}/publish" data-version="${website.version}" ${busy || website.siteStatus !== 'ready' ? 'disabled' : ''}>Publish page</button>`}
        </div>
      </section>`
    : '';
  const primaryDomain = website.customDomain
    ? `<article class="domain-primary">
        <div class="domain-status"><div><span class="eyebrow">Primary domain</span><strong>${escapeHtml(website.customDomain)}</strong></div><span class="badge ${website.customDomainStatus === 'active' ? 'ready' : website.customDomainStatus === 'failed' ? 'failed' : 'pending'}">${escapeHtml(website.customDomainStatus ?? 'pending')}</span></div>
        ${website.customDomainError ? `<p class="err-text">${escapeHtml(website.customDomainError)}</p>` : ''}
        ${['pending', 'failed'].includes(website.customDomainStatus ?? '') && website.customDomainVerificationToken
          ? `<dl class="dns-instructions"><dt>TXT record name</dt><dd><code>_erpnext-website-verification.${escapeHtml(website.customDomain)}</code></dd><dt>TXT record value</dt><dd><code>erpnext-website-verification=${escapeHtml(website.customDomainVerificationToken)}</code></dd><dt>Website CNAME target</dt><dd><code>${escapeHtml(website.hostname)}</code></dd></dl>
            <button class="action" type="button" data-website-action="verify-domain" data-url="/api/websites/${encodeURIComponent(website.id)}/domains/verify" ${busy ? 'disabled' : ''}>${website.customDomainStatus === 'failed' ? 'Retry domain verification' : 'Verify DNS and connect'}</button>`
          : ''}
        ${website.customDomainStatus !== 'removing'
          ? `<button class="action danger" type="button" data-website-action="remove-domain" data-url="/api/websites/${encodeURIComponent(website.id)}/domains" ${domainAliases.length > 0 || busy ? 'disabled' : ''}>Remove primary domain</button>`
          : '<p class="muted" role="status">Removing domain routing…</p>'}
        ${domainAliases.length > 0 ? '<p class="muted">Remove all aliases before removing the primary domain.</p>' : ''}
      </article>`
    : '';
  const aliasList = domainAliases.length
    ? `<div class="domain-alias-list">
        ${domainAliases.map((alias) => `<article class="domain-alias">
          <div class="domain-status"><div><span class="eyebrow">Redirect alias</span><strong>${escapeHtml(alias.domain)}</strong></div><span class="badge ${alias.status === 'active' ? 'ready' : alias.status === 'failed' ? 'failed' : 'pending'}">${escapeHtml(alias.status)}</span></div>
          <p class="muted">Redirects visitors to <strong>${escapeHtml(website.customDomain ?? '')}</strong>.</p>
          ${alias.error ? `<p class="err-text">${escapeHtml(alias.error)}</p>` : ''}
          ${['pending', 'failed'].includes(alias.status) ? `<dl class="dns-instructions"><dt>TXT record name</dt><dd><code>_erpnext-website-verification.${escapeHtml(alias.domain)}</code></dd><dt>TXT record value</dt><dd><code>erpnext-website-verification=${escapeHtml(alias.verificationToken)}</code></dd><dt>Website CNAME target</dt><dd><code>${escapeHtml(website.hostname)}</code></dd></dl>
            <button class="action secondary" type="button" data-website-action="verify-alias" data-url="/api/websites/${encodeURIComponent(website.id)}/domains/${encodeURIComponent(alias.id)}/verify" ${busy ? 'disabled' : ''}>${alias.status === 'failed' ? 'Retry verification' : 'Verify alias DNS'}</button>` : ''}
          ${alias.status !== 'removing'
            ? `<button class="action danger" type="button" data-website-action="remove-alias" data-url="/api/websites/${encodeURIComponent(website.id)}/domains/${encodeURIComponent(alias.id)}" ${busy ? 'disabled' : ''}>Remove alias</button>`
            : '<p class="muted" role="status">Removing alias routing…</p>'}
        </article>`).join('')}
      </div>`
    : '';
  const addDomainForm = website.customDomain
    ? website.customDomainStatus === 'active'
      ? `<form data-website-domain-form action="/api/websites/${encodeURIComponent(website.id)}/domains" class="row domain-alias-form">
          <label>Add a redirect alias<input name="domain" maxlength="253" placeholder="www.example.com" required ${busy || domainAliases.length >= 20 ? 'disabled' : ''}></label>
          <button class="action secondary" type="submit" ${busy || domainAliases.length >= 20 ? 'disabled' : ''}>Add alias</button>
        </form>`
      : ''
    : `<form data-website-domain-form action="/api/websites/${encodeURIComponent(website.id)}/domains" class="row">
        <label>Connect a domain<input name="domain" maxlength="253" placeholder="www.example.com" required ${website.siteStatus !== 'ready' || !website.pages.some((page) => page.slug === 'home' && page.status === 'published') ? 'disabled' : ''}></label>
        <button class="action secondary" type="submit" ${website.siteStatus !== 'ready' || !website.pages.some((page) => page.slug === 'home' && page.status === 'published') ? 'disabled' : ''}>Add domain</button>
      </form>
      ${website.siteStatus !== 'ready' ? '<p class="muted">Domain setup becomes available when the website site is ready and its homepage is published.</p>' : ''}`;
  const domain = `<section class="card">
    <div class="workspace-section-heading"><div><h2>Website domains</h2><p class="muted">One primary domain and verified aliases that redirect to it. Your ERPNext workspace keeps its own address.</p></div></div>
    ${primaryDomain}${aliasList}${addDomainForm}
  </section>`;
  const refresh = busy ? '<meta http-equiv="refresh" content="5">' : '';
  const body = `<div data-website-message class="card error" role="alert" ${message ? '' : 'hidden'}>${escapeHtml(message)}</div>
    <div class="workspace-page-heading"><a class="workspace-back-link" href="/dashboard/instances/${encodeURIComponent(website.instanceId)}">← ERP workspace</a>
      <div class="page-heading"><div><p class="muted">Website builder</p><h1>${escapeHtml(website.title)}</h1></div></div>
    </div>
    ${statusPanel}
    ${templateChooser}
    <div class="website-builder-grid">${settings}<div>${pages}${editor}</div>${domain}</div>
    <template id="websiteItemTemplate"><div class="website-item" data-website-item>
      <label>Item title<input name="itemTitle" maxlength="180"></label>
      <label>Supporting text<textarea name="itemBody" maxlength="1200" rows="2"></textarea></label>
      <label>Label or attribution<input name="itemMeta" maxlength="180"></label>
      <button class="action secondary" type="button" data-website-item-remove>Remove item</button>
    </div></template>`;
  return websiteLayout(`${website.title} website`, `${refresh}${body}`, user);
}

export function registerWebsiteRoutes(
  app: FastifyInstance,
  websiteService: WebsiteService,
): void {
  app.get('/assets/website-builder.js', async (_request, reply) => {
    const script = await readFile(new URL('../assets/website-builder.js', import.meta.url), 'utf8');
    reply.type('application/javascript; charset=utf-8').header('cache-control', 'public, max-age=3600').send(script);
  });

  app.get('/api/website-templates', { preHandler: requireAuth }, async (_request, reply) => {
    reply.send({ templates: websiteService.templates() });
  });

  app.get('/api/instances/:id/website', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const { website } = await websiteService.getForInstance(user, id);
    reply.send({ website });
  });

  app.post('/api/instances/:id/website', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = createWebsiteBody.parse(request.body ?? {});
    const website = await websiteService.create(user, id, body.templateId);
    reply.code(201).send({ website });
  });

  app.patch('/api/websites/:id/settings', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = expectedVersionSchema.extend({ settings: websiteSettingsBody }).parse(request.body ?? {});
    const website = await websiteService.updateSettings(user, id, body.settings, body.expectedVersion);
    reply.send({ website });
  });

  app.post('/api/websites/:id/template', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = switchTemplateBody.parse(request.body ?? {});
    const website = await websiteService.switchTemplate(
      user,
      id,
      body.templateId,
      body.expectedVersion,
    );
    reply.code(website.siteStatus === 'publishing' ? 202 : 200).send({ website });
  });

  app.post('/api/websites/:id/pages', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = createPageBody.parse(request.body ?? {});
    const website = await websiteService.addPage(user, id, body.title, body.expectedVersion);
    reply.code(201).send({ website });
  });

  app.delete('/api/websites/:id/pages/:pageId', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const body = versionBody.parse(request.body ?? {});
    const website = await websiteService.deletePage(user, id, pageId, body.expectedVersion);
    reply.send({ website });
  });

  app.patch('/api/websites/:id/pages/:pageId', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const body = savePageBody.parse(request.body ?? {});
    const website = await websiteService.savePage(
      user,
      id,
      pageId,
      body.settings,
      body.blocks,
      body.expectedVersion,
    );
    reply.send({ website });
  });

  app.post('/api/websites/:id/pages/:pageId/blocks', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const body = addBlockBody.parse(request.body ?? {});
    const website = await websiteService.addBlock(user, id, pageId, body.type, body.expectedVersion);
    reply.send({ website });
  });

  app.post('/api/websites/:id/pages/:pageId/blocks/:blockId/move', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId, blockId } = blockParams.parse(request.params);
    const body = moveBlockBody.parse(request.body ?? {});
    const website = await websiteService.moveBlock(
      user,
      id,
      pageId,
      blockId,
      body.direction,
      body.expectedVersion,
    );
    reply.send({ website });
  });

  app.delete('/api/websites/:id/pages/:pageId/blocks/:blockId', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId, blockId } = blockParams.parse(request.params);
    const body = versionBody.parse(request.body ?? {});
    const website = await websiteService.removeBlock(user, id, pageId, blockId, body.expectedVersion);
    reply.send({ website });
  });

  app.post('/api/websites/:id/pages/:pageId/publish', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const body = versionBody.parse(request.body ?? {});
    const website = await websiteService.publishPage(user, id, pageId, body.expectedVersion);
    reply.code(202).send({ website });
  });

  app.post('/api/websites/:id/pages/:pageId/unpublish', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const body = versionBody.parse(request.body ?? {});
    const website = await websiteService.unpublishPage(user, id, pageId, body.expectedVersion);
    reply.code(202).send({ website });
  });

  app.post('/api/websites/:id/domains', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = websiteDomainBody.parse(request.body ?? {});
    const { website: currentWebsite } = await websiteService.getFor(user, id);
    if (currentWebsite.customDomain) {
      const domainAlias = await websiteService.addDomainAlias(user, id, body.domain);
      reply.code(201).send({
        domainAlias,
        dnsVerification: {
          txtName: `_erpnext-website-verification.${domainAlias.domain}`,
          txtValue: `erpnext-website-verification=${domainAlias.verificationToken}`,
        },
        dnsRouting: { cnameTarget: currentWebsite.hostname },
        primaryDomain: currentWebsite.customDomain,
      });
      return;
    }
    const website = await websiteService.addCustomDomain(user, id, body.domain);
    reply.code(201).send({
      website,
      dnsVerification: {
        txtName: `_erpnext-website-verification.${website.customDomain}`,
        txtValue: `erpnext-website-verification=${website.customDomainVerificationToken}`,
      },
      dnsRouting: { cnameTarget: website.hostname },
    });
  });

  app.post('/api/websites/:id/domains/:domainId/verify', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(request.params);
    await websiteService.verifyDomainAlias(user, id, domainId);
    reply.code(202).send({ status: 'configuring' });
  });

  app.delete('/api/websites/:id/domains/:domainId', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const { domainId } = z.object({ domainId: z.string().min(1) }).parse(request.params);
    await websiteService.removeDomainAlias(user, id, domainId);
    reply.code(202).send({ status: 'removing' });
  });

  app.post('/api/websites/:id/domains/verify', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    await websiteService.verifyCustomDomain(user, id);
    reply.code(202).send({ status: 'configuring' });
  });

  app.delete('/api/websites/:id/domains', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    await websiteService.removeCustomDomain(user, id);
    reply.code(202).send({ status: 'removing' });
  });

  app.post('/api/websites/:id/retry', { preHandler: requireAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    await websiteService.retryProvisioning(user, id);
    reply.code(202).send({ status: 'queued' });
  });

  app.get('/dashboard/instances/:id/website', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const { website } = await websiteService.getForInstance(user, id);
    if (!website) {
      const templates = websiteService.templates();
      const body = `<div class="workspace-page-heading"><a class="workspace-back-link" href="/dashboard/instances/${encodeURIComponent(id)}">← ERP workspace</a><div class="page-heading"><div><p class="muted">Public presence</p><h1>Create a website</h1></div></div></div>
        <p class="muted">Choose a starting point for your public website. Your ERPNext workspace stays separate, and every page and section can be customized.</p>
        <p class="website-template-notice"><strong>Before publishing:</strong> starter copy is sample content. Replace placeholder contact details, customer proof, and pricing with verified information.</p>
        <div class="website-template-grid">${templates.map((template) => `<article class="card">
          <div class="website-template-copy"><p class="eyebrow">${template.pages.length} starter pages</p><h2>${escapeHtml(template.name)}</h2><p>${escapeHtml(template.description)}</p></div>
          <div class="website-template-preview" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
          <div class="website-template-pages" role="group" aria-label="Included pages">${template.pages.map((page) => `<span>${escapeHtml(page.title)}</span>`).join('')}</div>
          <form method="post" action="/dashboard/instances/${encodeURIComponent(id)}/website">
            <input type="hidden" name="templateId" value="${template.id}">
            <button class="action" type="submit">Start with ${escapeHtml(template.name)}</button>
          </form>
        </article>`).join('')}</div>`;
      reply.type('text/html').send(websiteLayout('Create a website', body, user));
      return;
    }
    const query = request.query as { page?: string; error?: string };
    const domainAliases = await websiteService.listDomainAliases(user, website.id);
    const selectedPage = website.pages.find((page) => page.id === query.page) ??
      website.pages.find((page) => page.slug === 'home') ??
      website.pages[0] ??
      null;
    reply.type('text/html').send(
      builderPage(website, domainAliases, selectedPage, websiteService.templates(), user, query.error ?? ''),
    );
  });

  app.post('/dashboard/instances/:id/website', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id } = websiteIdParams.parse(request.params);
    const body = createWebsiteBody.parse(request.body ?? {});
    const website = await websiteService.create(user, id, body.templateId);
    await reply.redirect(`/dashboard/instances/${encodeURIComponent(id)}/website`, 303);
    return website;
  });

  app.get('/dashboard/instances/:id/website/preview/:pageId', { preHandler: requirePageAuth }, async (request, reply) => {
    const { user } = getAuth(request);
    const { id, pageId } = pageParams.parse(request.params);
    const { website } = await websiteService.getForInstance(user, id);
    if (!website) throw new NotFoundError('Website not found');
    const page = website.pages.find((candidate) => candidate.id === pageId);
    if (!page) throw new NotFoundError('Website page not found');
    reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store, private')
      .send(renderWebsitePage(website, page, website.hostname, true));
  });
}
