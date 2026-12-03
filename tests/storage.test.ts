import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import express from 'express';
import { DomainEventBus } from '../src/server/core/eventBus.js';
import { createApiRouter } from '../src/server/http/apiRouter.js';
import { ProvisioningWorker } from '../src/server/provisioning/worker.js';
import { MemoryUnitOfWork } from '../src/server/repositories/memoryUnitOfWork.js';
import { AdminService } from '../src/server/services/adminService.js';
import { BackupService } from '../src/server/services/backupService.js';
import { InstanceService } from '../src/server/services/instanceService.js';
import {
  isInlinePreviewableExtension,
  sanitizeStorageFilename,
  StorageService,
} from '../src/server/services/storageService.js';
import { WebhookService } from '../src/server/services/webhookService.js';
import { WebsiteService } from '../src/server/services/websiteService.js';
import { isSafeMediaUrlOrEmpty, websiteBlockSchema } from '../src/shared/validation.js';

describe('Enterprise Storage & Media URL validation', () => {
  it('accepts safe /media/*, /files/*, and https:// URLs while rejecting unsafe schemes or traversal', () => {
    assert.equal(isSafeMediaUrlOrEmpty(''), true);
    assert.equal(isSafeMediaUrlOrEmpty('/media/obj_123/hero-banner.webp'), true);
    assert.equal(isSafeMediaUrlOrEmpty('/files/company-logo.png'), true);
    assert.equal(isSafeMediaUrlOrEmpty('https://cdn.example.com/logo.png'), true);

    assert.equal(isSafeMediaUrlOrEmpty('http://insecure.example.com/a.png'), false);
    assert.equal(isSafeMediaUrlOrEmpty('//evil.example.com/payload.png'), false);
    assert.equal(isSafeMediaUrlOrEmpty('/media/../../etc/passwd'), false);
    assert.equal(isSafeMediaUrlOrEmpty('javascript:alert(1)'), false);
    assert.equal(isSafeMediaUrlOrEmpty('/media/obj_1/"onload=alert(1)'), false);

    const parsedBlock = websiteBlockSchema.parse({
      id: 'blk_1',
      type: 'hero',
      eyebrow: 'Platform',
      heading: 'Hero',
      body: 'Body',
      ctaLabel: 'Start',
      ctaHref: '/contact',
      imageUrl: '/media/obj_abc123/banner.png',
      imageAlt: 'Hero banner',
      customHtml: '',
      customCss: '',
      items: [],
    });
    assert.equal(parsedBlock.imageUrl, '/media/obj_abc123/banner.png');
  });

  it('sanitizes filenames and blocks active HTML/script uploads', () => {
    const clean = sanitizeStorageFilename('../../../My Hero Image (Final).PNG');
    assert.equal(clean.filename, 'my-hero-image-final.PNG'.toLowerCase());
    assert.equal(clean.mimeType, 'image/png');
    assert.equal(clean.defaultFolder, 'media');

    assert.throws(() => sanitizeStorageFilename('payload.html'), /Unsupported file extension/);
    assert.throws(() => sanitizeStorageFilename('xss.js'), /Unsupported file extension/);
    assert.throws(() => sanitizeStorageFilename('shell.php'), /Unsupported file extension/);
    assert.throws(() => sanitizeStorageFilename('noext'), /Unsupported file extension/);
  });

  it('enforces inline previewable whitelist cleanly', () => {
    assert.equal(isInlinePreviewableExtension('photo.webp'), true);
    assert.equal(isInlinePreviewableExtension('demo.mp4'), true);
    assert.equal(isInlinePreviewableExtension('spec.pdf'), false);
    assert.equal(isInlinePreviewableExtension('archive.zip'), false);
  });
});

describe('StorageService + HTTP storage routes + Frappe site bridge', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'erp-storage-test-'));
  const storageRoot = join(tempRoot, 'vault');
  const benchPath = join(tempRoot, 'frappe-bench');
  const encryptionKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const uow = new MemoryUnitOfWork('erpsite.devlouix.com', encryptionKey);
  const eventBus = new DomainEventBus();
  const instanceService = new InstanceService(uow, eventBus, {
    baseDomain: 'erpsite.devlouix.com',
    encryptionKey,
    maxAttempts: 3,
    verifyDns: false,
  });
  const websiteService = new WebsiteService(uow, instanceService, eventBus, {
    baseDomain: 'erpsite.devlouix.com',
    maxAttempts: 3,
    verifyDns: false,
  });
  const backupService = new BackupService(uow, instanceService, eventBus, {
    encryptionKey,
    baseDomain: 'erpsite.devlouix.com',
    maxAttempts: 3,
  });
  const adminService = new AdminService(uow, instanceService, eventBus);
  const webhookService = new WebhookService(uow, eventBus);
  const storageService = new StorageService(uow, instanceService, eventBus, {
    encryptionKey,
    storageRoot,
    benchPath,
    maxFileBytes: 5 * 1024 * 1024,
    publicBaseUrl: 'http://127.0.0.1',
    provisioningMode: 'simulated',
  });
  const worker = new ProvisioningWorker({
    uow,
    eventBus,
    encryptionKey,
    lockTimeoutMs: 60_000,
    pollIntervalMs: 60_000,
  });

  const admin = (await uow.users.findById('usr_admin_1'))!;
  const { user: otherUser } = await uow.users.upsertFromImport({
    id: 'usr_other_99',
    oauthSubject: 'other-sub-99',
    email: 'other@example.com',
    name: 'Other Tenant',
    role: 'user',
    disabled: false,
  });
  const ownInstances = await instanceService.listFor(admin);
  const sampleInstance = ownInstances.find((i) => i.status === 'ready') ?? ownInstances[0]!;
  // Create fake mounted Frappe site directory for sync verification
  const siteDir = join(benchPath, 'sites', sampleInstance.siteName);
  await mkdir(join(siteDir, 'public', 'files'), { recursive: true });
  await mkdir(join(siteDir, 'private', 'files'), { recursive: true });

  const app = express();
  app.use(
    '/api',
    createApiRouter({
      uow,
      eventBus,
      worker,
      instanceService,
      websiteService,
      backupService,
      adminService,
      webhookService,
      storageService,
      maxUploadBytes: 5 * 1024 * 1024,
      baseDomain: 'erpsite.devlouix.com',
      publicBaseUrl: 'http://127.0.0.1',
      encryptionKey,
    }),
  );
  app.get(['/media/:id', '/media/:id/:filename'], (req, res) => {
    void (async () => {
      const item = await storageService.findById(String(req.params.id ?? ''));
      if (!item || item.visibility !== 'public') {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      const { stream, cleanup } = await storageService.openFileStream(item.id);
      res.setHeader('Content-Type', item.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Content-Disposition', `inline; filename="${item.filename}"`);
      stream.on('end', cleanup);
      res.on('close', cleanup);
      stream.pipe(res);
    })();
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('uploads, enforces private/public visibility, mirrors to Frappe Bench site files, isolates tenants, and deletes cleanly', async () => {
    const pngBytes = Buffer.from('fake-png-binary-content-12345');

    // 1. Upload workspace private file via raw HTTP route
    const upRes = await fetch(`${baseUrl}/api/storage/upload`, {
      method: 'POST',
      headers: {
        'x-file-name': encodeURIComponent('Invoice Template.png'),
        'x-storage-scope': 'workspace',
        'x-storage-visibility': 'private',
        'x-storage-folder': 'documents',
        'x-instance-id': sampleInstance.id,
        'x-operator-user-id': admin.id,
      },
      body: pngBytes,
    });
    assert.equal(upRes.status, 201);
    const { file } = (await upRes.json()) as { file: any };
    assert.equal(file.filename, 'invoice-template.png');
    assert.equal(file.visibility, 'private');
    assert.equal(file.publicUrl, null);
    assert.equal(file.sizeBytes, pngBytes.byteLength);

    // 2. Private file MUST 404 on unauthenticated /media/:id CDN endpoint
    const blockedMedia = await fetch(`${baseUrl}/media/${file.id}/${file.filename}`);
    assert.equal(blockedMedia.status, 404);

    // 3. Another tenant user cannot inspect or download another user's private workspace file
    const crossTenant = await fetch(`${baseUrl}/api/storage/files/${file.id}`, {
      headers: { 'x-operator-user-id': otherUser.id },
    });
    assert.ok(crossTenant.status === 403 || crossTenant.status === 404, `Unexpected status ${crossTenant.status}: ${await crossTenant.text()}`);

    // 4. Owner can download with sandbox CSP + nosniff
    const contentRes = await fetch(`${baseUrl}/api/storage/files/${file.id}/content?inline=1`, {
      headers: { 'x-operator-user-id': admin.id },
    });
    assert.equal(contentRes.status, 200);
    assert.equal(contentRes.headers.get('content-security-policy'), "sandbox; default-src 'none'");
    assert.equal(contentRes.headers.get('x-content-type-options'), 'nosniff');
    const downloaded = Buffer.from(await contentRes.arrayBuffer());
    assert.deepEqual(downloaded, pngBytes);

    // 5. Switch to public and verify /media/:id works
    const patchRes = await fetch(`${baseUrl}/api/storage/files/${file.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-operator-user-id': admin.id,
      },
      body: JSON.stringify({ visibility: 'public', folder: 'brand' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { file: any };
    assert.ok(patched.file.publicUrl.startsWith(`/media/${file.id}/`));

    const publicMedia = await fetch(`${baseUrl}${patched.file.publicUrl}`);
    assert.equal(publicMedia.status, 200);
    assert.equal(publicMedia.headers.get('content-security-policy'), "sandbox; default-src 'none'");

    // 6. Mirror file directly into Frappe Bench site public/files and verify listing
    const syncRes = await fetch(`${baseUrl}/api/storage/files/${file.id}/sync-frappe`, {
      method: 'POST',
      headers: { 'x-operator-user-id': admin.id },
    });
    assert.equal(syncRes.status, 200);
    const synced = (await syncRes.json()) as { file: any };
    assert.ok(synced.file.frappeFileUrl.startsWith('/files/'));

    const mirroredDiskName = synced.file.frappeFileUrl.replace('/files/', '');
    const diskBytes = await readFile(join(siteDir, 'public', 'files', mirroredDiskName));
    assert.deepEqual(diskBytes, pngBytes);

    const frappeListRes = await fetch(`${baseUrl}/api/instances/${sampleInstance.id}/frappe-files`, {
      headers: { 'x-operator-user-id': admin.id },
    });
    assert.equal(frappeListRes.status, 200);
    const frappeList = (await frappeListRes.json()) as { mounted: boolean; files: Array<{ name: string }> };
    assert.equal(frappeList.mounted, true);
    assert.ok(frappeList.files.some((f) => f.name === mirroredDiskName));

    // 7. Delete file and confirm metadata/blob cleanup
    const delRes = await fetch(`${baseUrl}/api/storage/files/${file.id}`, {
      method: 'DELETE',
      headers: { 'x-operator-user-id': admin.id },
    });
    assert.equal(delRes.status, 204);
    const afterDelMedia = await fetch(`${baseUrl}${patched.file.publicUrl}`);
    assert.equal(afterDelMedia.status, 404);
    const blobExists = await stat(join(storageRoot, 'objects', `${file.id}-${file.filename}`)).catch(() => null);
    assert.equal(blobExists, null);
  });
});
