import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { ZodError, z } from 'zod';
import type { ArchitectureOverview, AuthStatusResponse, User } from '../../shared/types.js';
import {
  confirmSiteSchema,
  copyStorageFileSchema,
  createInstanceSchema,
  createWebsiteSchema,
  domainBodySchema,
  installAppSchema,
  restoreBackupSchema,
  rotateCredentialsSchema,
  STORAGE_FOLDERS,
  STORAGE_SCOPES,
  STORAGE_VISIBILITIES,
  updateInstanceSchema,
  updateScalingSchema,
  updateStorageFileSchema,
  WEBSITE_TEMPLATES,
} from '../../shared/validation.js';
import type { LocalPasscodeAuth } from '../auth/localAdminAuth.js';
import { isAllowedMutationOrigin } from '../auth/truemoiAuth.js';
import { decryptCredential } from '../core/crypto.js';
import { AppError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../core/errors.js';
import type { DomainEventBus } from '../core/eventBus.js';
import { collectModuleMetadata } from '../core/moduleRegistry.js';
import type { ProvisioningWorker } from '../provisioning/worker.js';
import type { UnitOfWork } from '../repositories/interfaces.js';
import type { AdminService } from '../services/adminService.js';
import type { BackupService } from '../services/backupService.js';
import type { InstanceService } from '../services/instanceService.js';
import {
  isInlinePreviewableExtension,
  type StorageService,
} from '../services/storageService.js';
import type { WebhookService } from '../services/webhookService.js';
import type { WebsiteService } from '../services/websiteService.js';
import { normalizeWebsitePages, resolveHomePageSlug } from '../../shared/templates.js';
import { renderWebsitePage } from '../websites/renderer.js';
import {
  type AdminProbeGuard,
  createAdminProbeGuard,
  createRateLimiter,
} from './rateLimit.js';

export interface RuntimeCapabilities {
  persistenceMode: 'prisma' | 'memory';
  provisioningMode: 'frappe-bench' | 'simulated';
  ingressMode: 'traefik-file' | 'disabled';
  authMode: 'truemoi-oauth' | 'operator-session';
}

export interface ApiRouterDeps {
  uow: UnitOfWork;
  eventBus: DomainEventBus;
  worker: ProvisioningWorker;
  instanceService: InstanceService;
  websiteService: WebsiteService;
  backupService: BackupService;
  adminService: AdminService;
  webhookService: WebhookService;
  storageService?: StorageService;
  maxUploadBytes?: number;
  baseDomain: string;
  publicBaseUrl?: string;
  backupRoot?: string;
  encryptionKey?: string;
  capabilities?: RuntimeCapabilities;
  resolveSessionUser?: (req: Request) => Promise<User | null>;
  requireSignedSession?: boolean;
  isProduction?: boolean;
  passcodeAuth?: LocalPasscodeAuth;
  adminProbeGuard?: AdminProbeGuard;
}

const roleBody = z.object({ role: z.enum(['user', 'admin']) });
const disabledBody = z.object({ disabled: z.boolean() });
const versionBody = z.object({ expectedVersion: z.number().int().min(1) });
const switchTemplateBody = z.object({
  templateId: z.enum(WEBSITE_TEMPLATES),
  expectedVersion: z.number().int().min(1),
});
const createSnapshotBody = z.object({ label: z.string().trim().max(200).nullable().optional() });
const importSnapshotBody = z.object({
  snapshot: z.unknown().optional(),
  dryRun: z.boolean().optional(),
  baseDomainOverride: z.string().nullable().optional(),
});

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

function wrap(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const probeGuard = deps.adminProbeGuard ?? createAdminProbeGuard();
  const requireSignedSession =
    deps.requireSignedSession ?? deps.capabilities?.authMode === 'truemoi-oauth';
  const maxUploadLimitBytes = deps.maxUploadBytes ?? 20 * 1024 * 1024;

  // Edge API headers: block proxy caching, search indexing, MIME sniffing, and iframe embedding
  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  // Anti-polling brute-force cooldown on admin, webhook, architecture, and credential endpoints
  router.use(
    ['/admin', '/admin/*', '/webhooks', '/webhooks/*', '/architecture', '/instances/*/credentials'],
    probeGuard.preCheck,
  );

  // Strict auth rate limiter for passcode/claim attempts
  const authAttemptLimiter = createRateLimiter({
    name: 'api-auth-attempts',
    windowMs: 15 * 60_000,
    max: 12,
    message: 'Too many sign-in attempts. Please wait 15 minutes before trying again.',
  });
  router.use(['/auth/passcode', '/auth/claim'], authAttemptLimiter);

  // Strict rate limit for sensitive admin, credential, webhook, and backup endpoints
  router.use(
    ['/admin', '/admin/*', '/webhooks', '/webhooks/*', '/instances/*/credentials', '/site-backups/*'],
    createRateLimiter({
      name: 'api-admin-sensitive',
      windowMs: 60_000,
      max: 60,
      message: 'Rate limit exceeded for sensitive administrative routes.',
    }),
  );

  // Anti-spam rate limit for unauthenticated public contact/lead inquiries
  router.post(
    '/public/websites/:id/inquiries',
    createRateLimiter({
      name: 'api-public-inquiries',
      windowMs: 10 * 60_000,
      max: 10,
      message: 'Too many inquiries submitted. Please wait a few minutes before sending another.',
    }),
  );

  // General API rate limit (excludes SSE event stream)
  router.use(
    createRateLimiter({
      name: 'api-general',
      windowMs: 60_000,
      max: 240,
      skip: (req) => req.path === '/events' || req.path === '/health',
    }),
  );

  // CSRF Origin/Referer validation for cookie/browser-initiated mutations (public website inquiries exempt so custom domains can submit)
  router.use((req: Request, _res: Response, next: NextFunction) => {
    const isPublicInquiry =
      req.method === 'POST' && /^\/public\/websites\/[^/]+\/inquiries$/.test(req.path);
    if (!isPublicInquiry && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!isAllowedMutationOrigin(req, deps.publicBaseUrl)) {
        next(new ForbiddenError('Cross-origin mutation request rejected'));
        return;
      }
    }
    next();
  });

  const resolveActor = async (req: Request): Promise<User> => {
    if (deps.resolveSessionUser) {
      const sessionUser = await deps.resolveSessionUser(req);
      if (sessionUser) {
        if (sessionUser.disabled) throw new ForbiddenError('This account is disabled');
        return sessionUser;
      }
      if (requireSignedSession) {
        throw new UnauthorizedError('Authentication required');
      }
    }
    if (requireSignedSession) {
      throw new UnauthorizedError('Authentication required');
    }
    const requestedId =
      (typeof req.headers['x-operator-user-id'] === 'string' && req.headers['x-operator-user-id']) ||
      'usr_admin_1';
    let user = await deps.uow.users.findById(requestedId);
    if (!user && requestedId === 'usr_admin_1') {
      const allUsers = await deps.uow.users.list();
      user = allUsers.find((u) => u.role === 'admin' && !u.disabled) ?? allUsers[0] ?? null;
    }
    if (!user) throw new UnauthorizedError('Active operator session not found');
    if (user.disabled) throw new ForbiddenError('This account is disabled');
    return user;
  };

  // Raw binary file upload route mounted BEFORE generic 2MB JSON parser
  router.post(
    '/storage/upload',
    express.raw({ type: () => true, limit: maxUploadLimitBytes + 1024 * 1024 }),
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      if (!Buffer.isBuffer(req.body)) {
        throw new ValidationError('Upload request must send binary file bytes in the request body');
      }

      const rawHeaderName = req.get('x-file-name');
      const queryName = typeof req.query.filename === 'string' ? req.query.filename : '';
      let originalName = queryName || 'upload.bin';
      if (rawHeaderName) {
        try {
          originalName = decodeURIComponent(rawHeaderName);
        } catch {
          originalName = rawHeaderName;
        }
      }

      const scopeRaw = String(req.get('x-storage-scope') || req.query.scope || 'workspace');
      const scope = z.enum(STORAGE_SCOPES).parse(scopeRaw);
      const visibilityRaw = req.get('x-storage-visibility') || (typeof req.query.visibility === 'string' ? req.query.visibility : undefined);
      const visibility = visibilityRaw ? z.enum(STORAGE_VISIBILITIES).parse(visibilityRaw) : undefined;
      const folderRaw = req.get('x-storage-folder') || (typeof req.query.folder === 'string' ? req.query.folder : undefined);
      const folder = folderRaw ? z.enum(STORAGE_FOLDERS).parse(folderRaw) : undefined;
      const instanceId =
        req.get('x-instance-id') ||
        (typeof req.query.instanceId === 'string' ? req.query.instanceId : undefined) ||
        null;
      const websiteId =
        req.get('x-website-id') ||
        (typeof req.query.websiteId === 'string' ? req.query.websiteId : undefined) ||
        null;
      const syncToFrappe =
        req.get('x-sync-frappe') === 'true' || req.query.syncToFrappe === 'true';

      const file = await deps.storageService.uploadFile(actor, {
        originalName,
        buffer: req.body,
        scope,
        instanceId,
        websiteId,
        visibility,
        folder,
        syncToFrappe,
      });
      res.status(201).json({ file });
    }),
  );

  router.use(express.json({ limit: '2mb' }));

  router.get(
    '/health',
    wrap(async (req, res) => {
      const actor = await resolveActor(req).catch(() => null);
      if (!actor) {
        res.json({
          status: 'ok',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      let workerRunning = false;
      let queueDepth = 0;
      let registeredHandlers: string[] = [];
      try {
        workerRunning = deps.worker.isRunning();
        if (actor.role === 'admin') {
          registeredHandlers = deps.worker.registry.listRegisteredTypes();
        }
        const jobs = await Promise.race([
          deps.uow.jobs.listAll(),
          new Promise<any[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
        ]).catch(() => []);
        queueDepth = jobs.filter((j: any) => j.status === 'queued').length;
      } catch {
        // Non-blocking fallback during DB startup
      }
      res.json({
        status: 'ok',
        workerRunning,
        ...(actor.role === 'admin' ? { registeredHandlers } : {}),
        queueDepth,
        capabilities: deps.capabilities ?? {
          persistenceMode: 'memory',
          provisioningMode: 'simulated',
          ingressMode: 'disabled',
          authMode: 'operator-session',
        },
        timestamp: new Date().toISOString(),
      });
    }),
  );

  router.get(
    '/auth/status',
    wrap(async (req, res) => {
      const authMode = deps.capabilities?.authMode ?? 'operator-session';
      if (authMode === 'truemoi-oauth' && deps.resolveSessionUser) {
        const sessionUser = await deps.resolveSessionUser(req);
        if (!sessionUser || sessionUser.disabled) {
          const payload: AuthStatusResponse = {
            authMode,
            authenticated: false,
            user: null,
            loginUrl: '/auth/login',
            baseDomain: deps.baseDomain,
          };
          res.json(payload);
          return;
        }
        const payload: AuthStatusResponse = {
          authMode,
          authenticated: true,
          user: sessionUser,
          loginUrl: '/auth/login',
          baseDomain: deps.baseDomain,
        };
        res.json(payload);
        return;
      }

      if (deps.passcodeAuth?.enabled) {
        const sessionUser = await deps.passcodeAuth.resolveSessionUser(req);
        const payload: AuthStatusResponse = {
          authMode,
          authenticated: Boolean(sessionUser && !sessionUser.disabled),
          user: sessionUser && !sessionUser.disabled ? sessionUser : null,
          loginUrl: null,
          baseDomain: deps.baseDomain,
          passcodeRequired: true,
          adminClaimed: deps.passcodeAuth.isAdminClaimed(),
        };
        res.json(payload);
        return;
      }

      const actor = await resolveActor(req).catch(() => null);
      const payload: AuthStatusResponse = {
        authMode,
        authenticated: Boolean(actor),
        user: actor,
        loginUrl: null,
        baseDomain: deps.baseDomain,
        passcodeRequired: false,
      };
      res.json(payload);
    }),
  );

  router.post(
    '/auth/claim',
    wrap(async (req, res) => {
      if (!deps.passcodeAuth?.enabled) {
        throw new NotFoundError('Passcode setup is not enabled in this environment');
      }
      const body = z
        .object({
          password: z.string().min(12, 'Use at least 12 characters').max(128),
          confirmPassword: z.string().min(1),
        })
        .refine((v) => v.password === v.confirmPassword, {
          message: 'Passphrases do not match',
          path: ['confirmPassword'],
        })
        .parse(req.body ?? {});

      try {
        const { token, user } = await deps.passcodeAuth.claimInitialPasscode(body.password);
        deps.passcodeAuth.issueSessionCookie(res, token);
        res.status(201).json({ token, user });
      } catch (err) {
        throw new ForbiddenError(err instanceof Error ? err.message : 'Unable to claim admin');
      }
    }),
  );

  router.post(
    '/auth/passcode',
    wrap(async (req, res) => {
      if (!deps.passcodeAuth?.enabled) {
        throw new NotFoundError('Passcode sign-in is not enabled in this environment');
      }
      const body = z
        .object({
          password: z.string().min(1, 'Enter the administrator passcode').max(128),
        })
        .parse(req.body ?? {});

      const result = await deps.passcodeAuth.loginWithPasscode(body.password);
      if (!result) {
        throw new UnauthorizedError('Invalid administrator passcode');
      }
      deps.passcodeAuth.issueSessionCookie(res, result.token);
      res.json({ token: result.token, user: result.user });
    }),
  );

  router.post(
    '/auth/logout',
    wrap(async (_req, res) => {
      deps.passcodeAuth?.clearSessionCookie(res);
      res.json({ ok: true });
    }),
  );

  router.get(
    '/session',
    wrap(async (req, res) => {
      const user = await resolveActor(req);
      const allUsers =
        user.role === 'admin' && deps.capabilities?.authMode !== 'truemoi-oauth'
          ? await deps.uow.users.list()
          : [user];
      res.json({
        user,
        availableOperators: allUsers,
        baseDomain: deps.baseDomain,
        capabilities: deps.capabilities,
      });
    }),
  );

  router.get(
    '/architecture',
    wrap(async (req, res) => {
      await resolveActor(req);
      const [modules, jobs] = await Promise.all([
        collectModuleMetadata(deps.uow),
        deps.uow.jobs.listAll(),
      ]);
      const overview: ArchitectureOverview = {
        platformVersion: '2.0.0-unified',
        baseDomain: deps.baseDomain,
        workerStatus: deps.worker.isRunning() ? 'running' : 'idle',
        queueDepth: jobs.filter((j) => j.status === 'queued').length,
        activeJobs: jobs.filter((j) => j.status === 'running').length,
        completedJobs: jobs.filter((j) => j.status === 'completed').length,
        failedJobs: jobs.filter((j) => j.status === 'failed').length,
        totalEventsEmitted: deps.eventBus.getTotalEmitted(),
        modules,
        recentEvents: deps.eventBus.getRecent(40),
      };
      res.json(overview);
    }),
  );

  // Server-Sent Events stream for live DomainEventBus observability (auth-guarded)
  router.get(
    '/events',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const unsubscribe = deps.eventBus.on('*', (event) => {
        if (actor.role !== 'admin' && event.actorUserId && event.actorUserId !== actor.id) {
          return;
        }
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      });

      const keepAlive = setInterval(() => {
        res.write(': keepalive\n\n');
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    }),
  );

  // ── Instances ───────────────────────────────────────────────────────────────
  router.get(
    '/instances',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instances = await deps.instanceService.listFor(actor);
      res.json({ instances });
    }),
  );

  router.post(
    '/instances',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = createInstanceSchema.parse(req.body ?? {});
      const idempotencyKey =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key']
          : null;
      const instance = await deps.instanceService.create(
        actor,
        body.companyName,
        body.adminPassword,
        idempotencyKey,
      );
      res.status(201).json({ instance });
    }),
  );

  router.get(
    '/instances/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.instanceService.getFor(actor, req.params.id);
      const [latestJob, jobs, website, backups] = await Promise.all([
        deps.uow.jobs.findLatestForInstance(instance.id),
        deps.uow.jobs.listByInstance(instance.id),
        deps.websiteService.getForInstance(actor, instance.id),
        deps.backupService.listSiteBackupsForInstance(actor, instance.id),
      ]);
      res.json({ instance, latestJob, jobs, website, backups });
    }),
  );

  router.patch(
    '/instances/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = updateInstanceSchema.parse(req.body ?? {});
      const instance = await deps.instanceService.rename(actor, req.params.id, body.companyName);
      res.json({ instance });
    }),
  );

  router.post(
    '/instances/:id/apps',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = installAppSchema.parse(req.body ?? {});
      const instance = await deps.instanceService.installApp(actor, req.params.id, body.appId);
      res.status(202).json({ instance });
    }),
  );

  router.patch(
    '/instances/:id/scaling',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = updateScalingSchema.parse(req.body ?? {});
      const instance = await deps.instanceService.updateScaling(actor, req.params.id, body.tier);
      res.json({ instance });
    }),
  );

  router.get(
    '/instances/:id/credentials',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const credentials = await deps.instanceService.revealCredentials(actor, req.params.id);
      res.setHeader('Cache-Control', 'no-store, private');
      res.json({ credentials });
    }),
  );

  router.post(
    '/instances/:id/credentials',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = rotateCredentialsSchema.parse(req.body ?? {});
      const instance = await deps.instanceService.rotateCredentials(
        actor,
        req.params.id,
        body.adminPassword,
      );
      res.status(202).json({ instance });
    }),
  );

  router.post(
    '/instances/:id/domain',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = domainBodySchema.parse(req.body ?? {});
      const instance = await deps.instanceService.attachCustomDomain(
        actor,
        req.params.id,
        body.domain,
      );
      res.json({ instance });
    }),
  );

  router.post(
    '/instances/:id/domain/verify',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.instanceService.verifyCustomDomain(actor, req.params.id);
      res.status(202).json({ instance });
    }),
  );

  router.delete(
    '/instances/:id/domain',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.instanceService.detachCustomDomain(actor, req.params.id);
      res.status(202).json({ instance });
    }),
  );

  router.post(
    '/instances/:id/retry',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.instanceService.retry(actor, req.params.id);
      res.status(202).json({ instance });
    }),
  );

  router.post(
    '/instances/:id/stop-provisioning',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.instanceService.stopProvisioning(actor, req.params.id);
      res.status(202).json({ instance });
    }),
  );

  router.delete(
    '/instances/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = confirmSiteSchema.parse(req.body ?? {});
      const instance = await deps.instanceService.requestDelete(
        actor,
        req.params.id,
        body.confirmSiteName,
      );
      res.status(202).json({ instance });
    }),
  );

  // ── Instance Backups ────────────────────────────────────────────────────────
  router.get(
    '/instances/:id/backups',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const backups = await deps.backupService.listSiteBackupsForInstance(actor, req.params.id);
      res.json({ backups });
    }),
  );

  router.post(
    '/instances/:id/backups',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const backup = await deps.backupService.requestSiteBackup(actor, req.params.id);
      res.status(202).json({ backup });
    }),
  );

  router.post(
    '/instances/:id/backups/restore',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = restoreBackupSchema.parse(req.body ?? {});
      await deps.backupService.requestSiteRestore(
        actor,
        req.params.id,
        body.backupId,
        body.confirmSiteName,
      );
      res.status(202).json({ status: 'queued' });
    }),
  );

  router.get(
    '/site-backups',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const backups = await deps.backupService.listVisibleSiteBackups(actor);
      res.json({ backups });
    }),
  );

  router.get(
    '/site-backups/:id/files/:kind',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const visible = await deps.backupService.listVisibleSiteBackups(actor);
      const backup = visible.find((b) => b.id === req.params.id);
      if (!backup) throw new NotFoundError('Backup not found');
      const part = backup.parts.find((p) => p.kind === req.params.kind);
      if (!part) throw new NotFoundError('Backup artifact not found');

      // 1) Try streaming real local archive from Bench archived-backups (with path confinement guard)
      if (deps.backupRoot) {
        const baseDir = resolve(deps.backupRoot);
        const artifactPath = resolve(baseDir, part.relativePath);
        const rel = relative(baseDir, artifactPath);
        if (
          rel &&
          !rel.startsWith('..') &&
          !isAbsolute(rel) &&
          artifactPath.startsWith(baseDir + sep)
        ) {
          try {
            const meta = await lstat(artifactPath);
            if (meta.isFile() && !meta.isSymbolicLink()) {
              const dlName = basename(artifactPath).replace(/["\r\n]/g, '_');
              const contentType = dlName.endsWith('.json')
                ? 'application/json'
                : dlName.endsWith('.gz')
                  ? 'application/gzip'
                  : 'application/x-tar';
              res.setHeader('Content-Type', contentType);
              res.setHeader('Content-Length', String(meta.size));
              res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
              createReadStream(artifactPath).pipe(res);
              return;
            }
          } catch {
            // Fall through to S3 or simulated manifest
          }
        }
      }

      // 2) Try streaming from off-host S3 bucket when real object key and credentials exist
      if (part.s3ObjectKey && deps.encryptionKey && deps.capabilities?.provisioningMode === 'frappe-bench') {
        const [settings, encryptedCreds] = await Promise.all([
          deps.uow.backups.getSiteBackupSettings(),
          deps.uow.backups.getSiteBackupCredentials(),
        ]);
        if (settings.s3Endpoint && settings.s3Bucket && settings.s3Region && encryptedCreds) {
          const client = new S3Client({
            endpoint: settings.s3Endpoint,
            region: settings.s3Region,
            forcePathStyle: true,
            credentials: {
              accessKeyId: decryptCredential(encryptedCreds.accessKeyCiphertext, deps.encryptionKey),
              secretAccessKey: decryptCredential(encryptedCreds.secretKeyCiphertext, deps.encryptionKey),
            },
          });
          try {
            const s3Obj = await client.send(
              new GetObjectCommand({ Bucket: settings.s3Bucket, Key: part.s3ObjectKey }),
            );
            if (s3Obj.Body instanceof Readable) {
              const dlName = basename(part.s3ObjectKey).replace(/["\r\n]/g, '_');
              res.setHeader('Content-Type', s3Obj.ContentType ?? 'application/octet-stream');
              res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
              s3Obj.Body.on('end', () => client.destroy());
              s3Obj.Body.on('error', () => client.destroy());
              res.on('close', () => client.destroy());
              s3Obj.Body.pipe(res);
              return;
            }
          } catch {
            client.destroy();
          }
        }
      }

      // 3) Fallback manifest metadata download when running in simulated preview mode
      const filename = `${backup.siteName}-${part.kind}-${backup.id}.manifest.json`.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(
        JSON.stringify(
          {
            backupId: backup.id,
            siteName: backup.siteName,
            kind: part.kind,
            relativePath: part.relativePath,
            sizeBytes: part.sizeBytes,
            s3ObjectKey: part.s3ObjectKey ?? null,
            exportedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    }),
  );

  // ── Enterprise Storage & Media Vault ───────────────────────────────────────
  router.get(
    '/storage/summary',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const summary = await deps.storageService.getSummary(actor);
      res.json({ summary });
    }),
  );

  router.get(
    '/storage/files',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const scope =
        typeof req.query.scope === 'string' && req.query.scope
          ? z.enum(STORAGE_SCOPES).parse(req.query.scope)
          : undefined;
      const folder =
        typeof req.query.folder === 'string' && req.query.folder
          ? z.enum(STORAGE_FOLDERS).parse(req.query.folder)
          : undefined;
      const visibility =
        typeof req.query.visibility === 'string' && req.query.visibility
          ? z.enum(STORAGE_VISIBILITIES).parse(req.query.visibility)
          : undefined;
      const instanceId =
        typeof req.query.instanceId === 'string' && req.query.instanceId
          ? req.query.instanceId
          : undefined;
      const websiteId =
        typeof req.query.websiteId === 'string' && req.query.websiteId
          ? req.query.websiteId
          : undefined;

      const [files, summary] = await Promise.all([
        deps.storageService.listVisible(actor, {
          scope,
          instanceId,
          websiteId,
          folder,
          visibility,
        }),
        deps.storageService.getSummary(actor),
      ]);
      res.json({ files, summary });
    }),
  );

  router.get(
    '/storage/files/:id',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const file = await deps.storageService.getFor(actor, req.params.id);
      res.json({ file });
    }),
  );

  router.get(
    '/storage/files/:id/content',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const item = await deps.storageService.getFor(actor, req.params.id);
      const { stream, cleanup } = await deps.storageService.openFileStream(item.id);
      const safeDownloadName = item.filename.replace(/["\r\n]/g, '_');
      const allowInline =
        req.query.inline === '1' && isInlinePreviewableExtension(item.filename);

      res.setHeader('Content-Type', item.mimeType);
      res.setHeader('Content-Length', String(item.sizeBytes));
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader(
        'Content-Disposition',
        `${allowInline ? 'inline' : 'attachment'}; filename="${safeDownloadName}"`,
      );
      stream.on('end', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).end();
      });
      res.on('close', cleanup);
      stream.pipe(res);
    }),
  );

  router.patch(
    '/storage/files/:id',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const patch = updateStorageFileSchema.parse(req.body ?? {});
      const file = await deps.storageService.updateMetadata(actor, req.params.id, patch);
      res.json({ file });
    }),
  );

  router.delete(
    '/storage/files/:id',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      await deps.storageService.deleteFile(actor, req.params.id);
      res.status(204).send();
    }),
  );

  router.post(
    '/storage/files/:id/sync-frappe',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const file = await deps.storageService.syncToFrappeSite(actor, req.params.id);
      res.json({ file });
    }),
  );

  router.post(
    '/storage/files/:id/copy',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const body = copyStorageFileSchema.parse(req.body ?? {});
      const file = await deps.storageService.copyToWorkspace(actor, req.params.id, body);
      res.status(201).json({ file });
    }),
  );

  router.get(
    '/instances/:id/frappe-files',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const data = await deps.storageService.listFrappeSiteFiles(actor, req.params.id);
      res.json(data);
    }),
  );

  router.post(
    '/instances/:id/storage/recalculate',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const result = await deps.storageService.recalculateWorkspaceUsage(actor, req.params.id);
      res.json(result);
    }),
  );

  router.post(
    '/instances/:id/import-workspace-package',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const result = await deps.websiteService.importWorkspacePackage(
        actor,
        req.params.id,
        req.body ?? {},
      );
      res.json(result);
    }),
  );

  // ── Per-Scope Portable Exports (RBAC-enforced for every workspace owner) ──
  router.get(
    '/exports/workspace/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const format = typeof req.query.format === 'string' ? req.query.format : 'bundle';
      const bundle = await deps.backupService.exportWorkspaceBundle(
        actor,
        req.params.id,
        deps.storageService,
      );
      if (format === 'frappe') {
        const site = await deps.websiteService.getForInstance(actor, req.params.id);
        if (!site) {
          throw new ValidationError('Attach a website to export Frappe Web Page documents');
        }
        const frappeBundle = await deps.backupService.exportWebsiteForFrappe(actor, site.id);
        const dlName = `${bundle.workspace.siteName}.frappe-webpages.json`.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
        res.send(JSON.stringify(frappeBundle, null, 2));
        return;
      }
      const dlName = `${bundle.workspace.siteName}.workspace-export.json`.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
      res.send(JSON.stringify(bundle, null, 2));
    }),
  );

  router.get(
    '/exports/website/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const format = typeof req.query.format === 'string' ? req.query.format : 'bundle';
      if (format === 'frappe') {
        const frappeBundle = await deps.backupService.exportWebsiteForFrappe(actor, req.params.id);
        const dlName = `${frappeBundle.sourceSiteName}.frappe-webpages.json`.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
        res.send(JSON.stringify(frappeBundle, null, 2));
        return;
      }
      const bundle = await deps.backupService.exportWebsiteBundle(actor, req.params.id);
      const dlName = `${bundle.source.siteName}.website-export.json`.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
      res.send(JSON.stringify(bundle, null, 2));
    }),
  );

  router.get(
    '/exports/website/:id/inquiries',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const format = typeof req.query.format === 'string' ? req.query.format : 'csv';
      const website = await deps.websiteService.getFor(actor, req.params.id);
      if (format === 'json') {
        const inquiries = await deps.websiteService.listInquiries(actor, req.params.id);
        const dlName = `${website.slug}-leads.json`.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
        res.send(JSON.stringify({ websiteId: website.id, websiteTitle: website.title, inquiries }, null, 2));
        return;
      }
      const csv = await deps.websiteService.exportInquiriesCsv(actor, req.params.id);
      const dlName = `${website.slug}-leads.csv`.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
      res.send(csv);
    }),
  );

  router.get(
    '/exports/storage',
    wrap(async (req, res) => {
      if (!deps.storageService) {
        throw new AppError('Platform storage service is not enabled', 503, 'STORAGE_UNAVAILABLE');
      }
      const actor = await resolveActor(req);
      const scope =
        typeof req.query.scope === 'string' && req.query.scope
          ? z.enum(STORAGE_SCOPES).parse(req.query.scope)
          : undefined;
      const instanceId =
        typeof req.query.instanceId === 'string' && req.query.instanceId
          ? req.query.instanceId
          : undefined;
      const websiteId =
        typeof req.query.websiteId === 'string' && req.query.websiteId
          ? req.query.websiteId
          : undefined;

      const manifest = await deps.storageService.exportScopedCatalog(actor, {
        scope,
        instanceId,
        websiteId,
      });
      const label = instanceId || websiteId || scope || 'visible';
      const dlName = `storage-manifest-${label}.json`.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
      res.send(JSON.stringify(manifest, null, 2));
    }),
  );

  // ── Websites ────────────────────────────────────────────────────────────────
  router.post(
    '/public/websites/:id/inquiries',
    wrap(async (req, res) => {
      const result = await deps.websiteService.submitPublicInquiry(req.params.id, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.get(
    '/websites/:id/inquiries',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const inquiries = await deps.websiteService.listInquiries(actor, req.params.id);
      res.json({ inquiries });
    }),
  );

  router.patch(
    '/websites/:id/inquiries/:inquiryId',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const inquiry = await deps.websiteService.updateInquiryStatus(
        actor,
        req.params.id,
        req.params.inquiryId,
        req.body ?? {},
      );
      res.json({ inquiry });
    }),
  );

  router.delete(
    '/websites/:id/inquiries/:inquiryId',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      await deps.websiteService.deleteInquiry(actor, req.params.id, req.params.inquiryId);
      res.status(204).send();
    }),
  );

  router.post(
    '/websites/:id/inquiries/:inquiryId/sync-frappe',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const inquiry = await deps.websiteService.syncInquiryToFrappe(
        actor,
        req.params.id,
        req.params.inquiryId,
      );
      res.json({ inquiry });
    }),
  );

  router.get(
    '/websites',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const websites = await deps.websiteService.listVisible(actor);
      res.json({ websites });
    }),
  );

  router.get(
    '/websites/:id/preview',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.getFor(actor, req.params.id);
      const pages = normalizeWebsitePages(website.pages);
      const homeSlug = resolveHomePageSlug(pages, website.siteSettings?.homePageSlug);
      const slug = typeof req.query.slug === 'string' && req.query.slug ? req.query.slug : homeSlug;
      const page =
        pages.find((p) => p.slug === slug) ??
        pages.find((p) => p.slug === homeSlug) ??
        pages[0];
      if (!page) throw new NotFoundError('Website page not found');
      const html = renderWebsitePage(
        website,
        page,
        website.customDomain || website.hostname,
        { preview: true },
      );
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(html);
    }),
  );

  router.get(
    '/websites/:id/preview/:slug',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.getFor(actor, req.params.id);
      const pages = normalizeWebsitePages(website.pages);
      const homeSlug = resolveHomePageSlug(pages, website.siteSettings?.homePageSlug);
      const page =
        pages.find((p) => p.slug === req.params.slug) ??
        pages.find((p) => p.slug === homeSlug) ??
        pages[0];
      if (!page) throw new NotFoundError('Website page not found');
      const html = renderWebsitePage(
        website,
        page,
        website.customDomain || website.hostname,
        { preview: true },
      );
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(html);
    }),
  );

  router.post(
    '/instances/:id/website',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = createWebsiteSchema.parse(req.body ?? {});
      const website = await deps.websiteService.create(actor, req.params.id, body.templateId);
      res.status(201).json({ website });
    }),
  );

  router.post(
    '/websites/:id/template',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = switchTemplateBody.parse(req.body ?? {});
      const website = await deps.websiteService.switchTemplate(
        actor,
        req.params.id,
        body.templateId,
        body.expectedVersion,
      );
      res.json({ website });
    }),
  );

  router.patch(
    '/websites/:id/settings',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const { expectedVersion } = versionBody.parse(req.body ?? {});
      const website = await deps.websiteService.updateSettings(
        actor,
        req.params.id,
        req.body,
        expectedVersion,
      );
      res.json({ website });
    }),
  );

  router.put(
    '/websites/:id/pages',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const { expectedVersion } = versionBody.parse(req.body ?? {});
      const pages = (req.body as { pages?: unknown })?.pages;
      const website = await deps.websiteService.updatePages(
        actor,
        req.params.id,
        pages,
        expectedVersion,
      );
      res.json({ website });
    }),
  );

  router.put(
    '/websites/:id/redirects',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const { expectedVersion } = versionBody.parse(req.body ?? {});
      const redirects = (req.body as { redirects?: unknown })?.redirects;
      const website = await deps.websiteService.updateRedirects(
        actor,
        req.params.id,
        redirects,
        expectedVersion,
      );
      res.json({ website });
    }),
  );

  router.post(
    '/websites/:id/import',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.importBundle(actor, req.params.id, req.body ?? {});
      res.json({ website });
    }),
  );

  router.post(
    '/websites/:id/publish',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const { expectedVersion } = versionBody.parse(req.body ?? {});
      const website = await deps.websiteService.publish(actor, req.params.id, expectedVersion);
      res.status(202).json({ website });
    }),
  );

  router.post(
    '/websites/:id/sync',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.syncWithFrappe(actor, req.params.id);
      res.status(202).json({ website });
    }),
  );

  router.post(
    '/websites/:id/domain',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = domainBodySchema.parse(req.body ?? {});
      const website = await deps.websiteService.attachCustomDomain(
        actor,
        req.params.id,
        body.domain,
      );
      res.json({ website });
    }),
  );

  router.post(
    '/websites/:id/domain/verify',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.verifyCustomDomain(actor, req.params.id);
      res.status(202).json({ website });
    }),
  );

  router.delete(
    '/websites/:id/domain',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.detachCustomDomain(actor, req.params.id);
      res.status(202).json({ website });
    }),
  );

  router.post(
    '/websites/:id/aliases',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = domainBodySchema.parse(req.body ?? {});
      const website = await deps.websiteService.addAlias(actor, req.params.id, body.domain);
      res.status(201).json({ website });
    }),
  );

  router.post(
    '/websites/:id/aliases/:aliasId/verify',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.verifyAlias(
        actor,
        req.params.id,
        req.params.aliasId,
      );
      res.status(202).json({ website });
    }),
  );

  router.delete(
    '/websites/:id/aliases/:aliasId',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const website = await deps.websiteService.removeAlias(
        actor,
        req.params.id,
        req.params.aliasId,
      );
      res.json({ website });
    }),
  );

  // ── Admin & Governance ──────────────────────────────────────────────────────
  router.get(
    '/admin/users',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const users = await deps.adminService.listUsers(actor);
      res.json({ users });
    }),
  );

  router.post(
    '/admin/users/:id/role',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = roleBody.parse(req.body ?? {});
      const user = await deps.adminService.setUserRole(actor, req.params.id, body.role);
      res.json({ user });
    }),
  );

  router.post(
    '/admin/users/:id/disabled',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = disabledBody.parse(req.body ?? {});
      const user = await deps.adminService.setUserDisabled(actor, req.params.id, body.disabled);
      res.json({ user });
    }),
  );

  router.get(
    '/admin/instances',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instances = await deps.adminService.listInstances(actor);
      res.json({ instances });
    }),
  );

  router.post(
    '/admin/instances/:id/retry',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const instance = await deps.adminService.retryInstance(actor, req.params.id);
      res.status(202).json({ instance });
    }),
  );

  router.get(
    '/admin/jobs',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const jobs = await deps.adminService.listJobs(actor);
      res.json({ jobs });
    }),
  );

  router.get(
    '/admin/audit',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Number(req.query.limit ?? 100);
      const entries = await deps.adminService.listAudit(actor, Number.isFinite(limit) ? limit : 100);
      res.json({ entries });
    }),
  );

  router.get(
    '/webhooks',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const webhooks = await deps.webhookService.list(actor);
      res.json({ webhooks });
    }),
  );

  router.post(
    '/webhooks',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const created = await deps.webhookService.create(actor, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.post(
    '/webhooks/:id/test',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const result = await deps.webhookService.testDispatch(actor, req.params.id);
      res.json(result);
    }),
  );

  router.patch(
    '/webhooks/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = z.object({ active: z.boolean() }).parse(req.body ?? {});
      const webhook = await deps.webhookService.toggle(actor, req.params.id, body.active);
      res.json({ webhook });
    }),
  );

  router.delete(
    '/webhooks/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      await deps.webhookService.delete(actor, req.params.id);
      res.status(204).send();
    }),
  );

  router.get(
    '/admin/site-backup-settings',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const settings = await deps.backupService.getSiteBackupSettings(actor);
      res.json({ settings });
    }),
  );

  router.put(
    '/admin/site-backup-settings',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const settings = await deps.backupService.updateSiteBackupSettings(actor, req.body ?? {});
      res.json({ settings });
    }),
  );

  router.get(
    '/admin/backup/export',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const snapshot = await deps.backupService.exportState(actor);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="erpnext-platform-snapshot-${stamp}.json"`,
      );
      res.send(JSON.stringify(snapshot, null, 2));
    }),
  );

  router.get(
    '/admin/backup',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const backups = await deps.backupService.listSnapshots(actor);
      res.json({ backups });
    }),
  );

  router.post(
    '/admin/backup',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = createSnapshotBody.parse(req.body ?? {});
      const backup = await deps.backupService.createSnapshot(actor, body.label ?? null);
      res.status(201).json({ backup });
    }),
  );

  router.get(
    '/admin/backup/:id/download',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const snap = await deps.backupService.getSnapshot(actor, req.params.id);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="erpnext-platform-snapshot-${snap.id}.json"`,
      );
      res.send(JSON.stringify(snap.payload, null, 2));
    }),
  );

  router.delete(
    '/admin/backup/:id',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      await deps.backupService.deleteSnapshot(actor, req.params.id);
      res.status(204).send();
    }),
  );

  router.post(
    '/admin/backup/import',
    wrap(async (req, res) => {
      const actor = await resolveActor(req);
      const body = importSnapshotBody.parse(req.body ?? {});
      const snapshotPayload = body.snapshot ?? req.body;
      const summary = await deps.backupService.importSnapshot(actor, snapshotPayload, {
        dryRun: body.dryRun ?? false,
        baseDomainOverride: body.baseDomainOverride ?? null,
      });
      res.json({ summary });
    }),
  );

  router.use((_req: Request, res: Response) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'API endpoint not found',
      },
    });
  });

  // Unified Error Handler
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of err.issues) {
        const key = issue.path.join('.') || 'root';
        fieldErrors[key] = issue.message;
      }
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: err.issues[0]?.message ?? 'Validation failed',
          fieldErrors,
        },
      });
      return;
    }
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          fieldErrors: err.fieldErrors,
        },
      });
      return;
    }
    const prismaCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (prismaCode === 'P2002') {
      res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'A conflicting record with that value already exists',
        },
      });
      return;
    }
    if (prismaCode === 'P2025') {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'The requested record was not found',
        },
      });
      return;
    }
    if (prismaCode === 'P2003') {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Referenced record does not exist',
        },
      });
      return;
    }
    console.error('[API Error]', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: deps.isProduction
          ? 'Internal server error'
          : err instanceof Error
            ? err.message
            : 'Internal server error',
      },
    });
  });

  return router;
}
