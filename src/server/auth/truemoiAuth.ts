import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TruemoiOAuth } from '@truemoi/sdk';
import type { Request, Response, Router } from 'express';
import { Router as createRouter } from 'express';
import type { User, UserRole } from '../../shared/types.js';
import type { RuntimeConfig } from '../config/runtimeConfig.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

interface OAuthStateEntry {
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  returnTo: string;
  expiresAt: number;
}

export class SessionTokenCodec {
  constructor(private readonly secret: string) {}

  sign(userId: string, expiresAtMs: number): string {
    const payload = `${userId}.${expiresAtMs}`;
    const sig = createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  verify(cookieValue: string): string | null {
    const parts = cookieValue.split('.');
    if (parts.length !== 3) return null;
    const [userId, expStr, sig] = parts;
    if (!userId || !expStr || !sig) return null;
    const exp = Number.parseInt(expStr, 10);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;
    const expected = createHmac('sha256', this.secret)
      .update(`${userId}.${expStr}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return userId;
  }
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

export function createTruemoiAuthRouter(config: RuntimeConfig, uow: UnitOfWork): {
  router: Router;
  resolveSessionUser: (req: Request) => Promise<User | null>;
} {
  const router = createRouter();
  const pendingTransactions = new Map<string, OAuthStateEntry>();
  const codec = new SessionTokenCodec(config.SESSION_COOKIE_SECRET ?? randomBytes(32).toString('hex'));

  const oauth = new TruemoiOAuth({
    clientId: config.TRUEMOI_CLIENT_ID!,
    authDomain: config.TRUEMOI_AUTH_DOMAIN!,
    apiUrl: config.TRUEMOI_API_URL,
    authRealm: config.TRUEMOI_AUTH_REALM,
  });

  const baseUrl = (config.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const redirectUri = `${baseUrl}/auth/callback`;

  const resolveSessionUser = async (req: Request): Promise<User | null> => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawToken = cookies[config.SESSION_COOKIE_NAME];
    if (!rawToken) return null;
    const userId = codec.verify(rawToken);
    if (!userId) return null;
    return uow.users.findById(userId);
  };

  router.get('/login', async (req: Request, res: Response) => {
    const login = await oauth.beginLogin({
      redirectUri,
      scope: config.TRUEMOI_SCOPES,
    });
    const returnTo =
      typeof req.query.returnTo === 'string' && req.query.returnTo.startsWith('/')
        ? req.query.returnTo
        : '/';
    pendingTransactions.set(login.state, {
      codeVerifier: login.codeVerifier,
      nonce: login.nonce,
      redirectUri,
      returnTo,
      expiresAt: Date.now() + 10 * 60_000,
    });
    res.redirect(login.url);
  });

  router.get('/callback', async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const tx = pendingTransactions.get(state);
    pendingTransactions.delete(state);
    if (!tx || tx.expiresAt < Date.now() || !code) {
      res.status(400).send('Invalid or expired OAuth login state');
      return;
    }

    const tokens = await oauth.exchangeCode(
      code,
      tx.redirectUri,
      tx.codeVerifier,
      state,
      config.TRUEMOI_CLIENT_SECRET,
    );
    const info = (await oauth.getUserInfo(tokens.access_token)) as unknown as Record<string, unknown>;
    const subject = String(info.sub ?? '');
    const email = String(info.email ?? `${subject}@users.local`);
    const name = typeof info.name === 'string' ? info.name : null;
    const claimRoles = Array.isArray(info.roles)
      ? info.roles.map((r) => String(r).toLowerCase())
      : [];
    const isAdmin =
      config.ADMIN_EMAILS.some((e) => e.toLowerCase() === email.toLowerCase()) ||
      claimRoles.some((r) => config.TRUEMOI_ADMIN_ROLES.map((a) => a.toLowerCase()).includes(r));
    const role: UserRole = isAdmin ? 'admin' : 'user';

    const existing = await uow.users.findByEmail(email);
    const userId = existing?.id ?? `usr_${subject.slice(0, 12)}`;
    const { user } = await uow.users.upsertFromImport({
      id: userId,
      oauthSubject: subject,
      email,
      name,
      role,
      disabled: existing?.disabled ?? false,
    });

    const expiresAtMs = Date.now() + config.SESSION_TTL_HOURS * 3_600_000;
    const signed = codec.sign(user.id, expiresAtMs);
    res.cookie(config.SESSION_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.COOKIE_SECURE,
      expires: new Date(expiresAtMs),
      path: '/',
    });
    res.redirect(tx.returnTo);
  });

  router.post('/logout', (_req: Request, res: Response) => {
    res.clearCookie(config.SESSION_COOKIE_NAME, { path: '/' });
    const logoutUrl = oauth.getLogoutUrl({ postLogoutRedirectUri: `${baseUrl}/` });
    res.json({ logoutUrl });
  });

  return { router, resolveSessionUser };
}
