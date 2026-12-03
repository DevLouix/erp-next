import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TruemoiOAuth } from '@truemoi/sdk';
import type { Request, Response, Router } from 'express';
import { Router as createRouter } from 'express';
import type { User, UserRole } from '../../shared/types.js';
import type { RuntimeConfig } from '../config/runtimeConfig.js';
import { createRateLimiter } from '../http/rateLimit.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

const LOGIN_RETURN_COOKIE = 'erpnext_login_return_to';
const TRANSACTION_TTL_MS = 10 * 60_000;

export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
    return null;
  }
  try {
    const target = new URL(value, 'https://erpnext.invalid');
    if (target.origin !== 'https://erpnext.invalid') return null;
    if (target.pathname === '/login' || target.pathname.startsWith('/auth/')) return null;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return null;
  }
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function signValue(value: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(value).digest('base64url');
  return `${value}.${sig}`;
}

function unsignValue(signed: string | undefined, secret: string): string | null {
  if (!signed) return null;
  const idx = signed.lastIndexOf('.');
  if (idx <= 0) return null;
  const value = signed.slice(0, idx);
  const sig = signed.slice(idx + 1);
  const expected = createHmac('sha256', secret).update(value).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return value;
}

function resolveRole(params: {
  claimRoles: string[];
  email: string;
  existingRole: UserRole | null;
  config: Pick<RuntimeConfig, 'TRUEMOI_ADMIN_ROLES' | 'ADMIN_EMAILS'>;
}): UserRole {
  const adminRoles = params.config.TRUEMOI_ADMIN_ROLES.map((r) => r.toLowerCase());
  const adminEmails = params.config.ADMIN_EMAILS.map((e) => e.toLowerCase());
  if (params.claimRoles.some((r) => adminRoles.includes(r))) return 'admin';
  if (adminEmails.includes(params.email.trim().toLowerCase())) return 'admin';
  return params.existingRole === 'admin' ? 'admin' : 'user';
}

export function resolveRequestBaseUrl(req: Request, configuredPublicBaseUrl?: string): string {
  if (configuredPublicBaseUrl) {
    return configuredPublicBaseUrl.replace(/\/$/, '');
  }
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0]?.trim()
      : undefined;
  const proto = forwardedProto || req.protocol || 'http';
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0]?.trim()
      : undefined) ||
    req.get('host') ||
    'localhost:3000';
  return `${proto}://${host}`;
}

export function isAllowedMutationOrigin(req: Request, configuredPublicBaseUrl?: string): boolean {
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;
  const candidate = originHeader || refererHeader;
  if (!candidate) return true;
  try {
    const requestOrigin = new URL(candidate).origin;
    if (configuredPublicBaseUrl) {
      return requestOrigin === new URL(configuredPublicBaseUrl).origin;
    }
    const expectedOrigin = new URL(resolveRequestBaseUrl(req)).origin;
    return requestOrigin === expectedOrigin;
  } catch {
    return false;
  }
}

export function createTruemoiAuthRouter(config: RuntimeConfig, uow: UnitOfWork): {
  router: Router;
  resolveSessionUser: (req: Request) => Promise<User | null>;
} {
  const router = createRouter();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  router.use(
    createRateLimiter({
      name: 'auth-endpoints',
      windowMs: 15 * 60_000,
      max: 40,
      message: 'Too many authentication attempts. Please wait a few minutes and try again.',
    }),
  );
  const cookieSecret =
    config.SESSION_COOKIE_SECRET && config.SESSION_COOKIE_SECRET.length >= 16
      ? config.SESSION_COOKIE_SECRET
      : randomBytes(32).toString('hex');

  const oauth = new TruemoiOAuth({
    clientId: config.TRUEMOI_CLIENT_ID!,
    authDomain: config.TRUEMOI_AUTH_DOMAIN!,
    apiUrl: config.TRUEMOI_API_URL,
    authRealm: config.TRUEMOI_AUTH_REALM,
  });

  const resolveSessionUser = async (req: Request): Promise<User | null> => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawToken = cookies[config.SESSION_COOKIE_NAME];
    if (!rawToken) return null;
    const tokenHash = hashSessionToken(rawToken);
    return uow.sessions.findSessionUserByTokenHash(tokenHash, new Date());
  };

  const clearSession = async (req: Request, res: Response): Promise<void> => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawToken = cookies[config.SESSION_COOKIE_NAME];
    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken);
      const user = await uow.sessions.findSessionUserByTokenHash(tokenHash, new Date());
      await uow.sessions.deleteSessionByTokenHash(tokenHash);
      if (user) {
        await uow.audit.record({
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'auth.logout',
          targetType: 'user',
          targetId: user.id,
          metadata: null,
        });
      }
    }
    res.clearCookie(config.SESSION_COOKIE_NAME, { path: '/' });
  };

  router.get('/login', async (req: Request, res: Response, next) => {
    try {
      const baseUrl = resolveRequestBaseUrl(req, config.PUBLIC_BASE_URL);
      const redirectUri = `${baseUrl}/auth/callback`;
      const returnTo = safeReturnTo(req.query.returnTo);
      if (returnTo) {
        res.cookie(LOGIN_RETURN_COOKIE, signValue(returnTo, cookieSecret), {
          httpOnly: true,
          sameSite: 'lax',
          secure: config.COOKIE_SECURE,
          maxAge: TRANSACTION_TTL_MS,
          path: '/',
        });
      } else {
        res.clearCookie(LOGIN_RETURN_COOKIE, { path: '/' });
      }

      const login = await oauth.beginLogin({
        redirectUri,
        scope: config.TRUEMOI_SCOPES,
      });
      const now = new Date();
      await uow.sessions.createOAuthTransaction({
        state: login.state,
        codeVerifier: login.codeVerifier,
        nonce: login.nonce,
        redirectUri,
        createdAt: now,
        expiresAt: new Date(now.getTime() + TRANSACTION_TTL_MS),
      });
      await uow.sessions.deleteExpiredOAuthTransactions(now);
      res.redirect(login.url);
    } catch (err) {
      next(err);
    }
  });

  router.get('/callback', async (req: Request, res: Response) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const returnTo = safeReturnTo(unsignValue(cookies[LOGIN_RETURN_COOKIE], cookieSecret));
    res.clearCookie(LOGIN_RETURN_COOKIE, { path: '/' });

    const errorParam =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : null;
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    try {
      if (errorParam) {
        throw new Error(`Identity provider error: ${errorParam}`);
      }
      if (!code || !state) {
        throw new Error('Missing authorization code or state');
      }

      const tx = await uow.sessions.consumeOAuthTransaction(state, new Date());
      if (!tx) {
        throw new Error('Invalid or expired login transaction');
      }

      const tokens = await oauth.exchangeCode(
        code,
        tx.redirectUri,
        tx.codeVerifier,
        state,
        config.TRUEMOI_CLIENT_SECRET || undefined,
      );
      const info = (await oauth.getUserInfo(tokens.access_token)) as unknown as Record<string, unknown>;
      const subject = String(info.sub ?? '');
      if (!subject) {
        throw new Error('Identity provider response did not include a user subject');
      }
      const email = String(info.email ?? info.preferred_username ?? `${subject}@users.local`);
      const name = typeof info.name === 'string' ? info.name : null;

      const claimRoles: string[] = [];
      if (typeof info.role === 'string' && info.role.trim()) {
        claimRoles.push(info.role.trim().toLowerCase());
      }
      if (Array.isArray(info.roles)) {
        for (const entry of info.roles) {
          claimRoles.push(String(entry).trim().toLowerCase());
        }
      }

      const existing = await uow.users.findByEmail(email);
      const role = resolveRole({
        claimRoles,
        email,
        existingRole: existing?.role ?? null,
        config,
      });

      const userId = existing?.id ?? `usr_${subject.slice(0, 12)}`;
      const { user } = await uow.users.upsertFromImport({
        id: userId,
        oauthSubject: subject,
        email,
        name,
        role,
        disabled: existing?.disabled ?? false,
      });

      if (user.disabled) {
        throw new Error('This account has been disabled by an administrator');
      }

      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3_600_000);
      await uow.sessions.createSession({
        tokenHash,
        userId: user.id,
        accessToken: tokens.access_token ?? null,
        refreshToken: tokens.refresh_token ?? null,
        expiresAt,
      });

      await uow.audit.record({
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        metadata: { role: user.role },
      });

      res.cookie(config.SESSION_COOKIE_NAME, rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.COOKIE_SECURE,
        expires: expiresAt,
        path: '/',
      });
      res.redirect(returnTo ?? '/');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed';
      const returnQuery = returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : '';
      res.redirect(`/login?error=${encodeURIComponent(message)}${returnQuery}`);
    }
  });

  router.get('/logout', async (req: Request, res: Response, next) => {
    try {
      await clearSession(req, res);
      const baseUrl = resolveRequestBaseUrl(req, config.PUBLIC_BASE_URL);
      const logoutUrl = oauth.getLogoutUrl({ postLogoutRedirectUri: `${baseUrl}/login` });
      res.redirect(logoutUrl);
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', async (req: Request, res: Response, next) => {
    try {
      if (!isAllowedMutationOrigin(req, config.PUBLIC_BASE_URL)) {
        res.status(403).json({ error: { code: 'FORBIDDEN_ORIGIN', message: 'Cross-origin request rejected' } });
        return;
      }
      await clearSession(req, res);
      const baseUrl = resolveRequestBaseUrl(req, config.PUBLIC_BASE_URL);
      const logoutUrl = oauth.getLogoutUrl({ postLogoutRedirectUri: `${baseUrl}/login` });
      res.json({ logoutUrl });
    } catch (err) {
      next(err);
    }
  });

  return { router, resolveSessionUser };
}
