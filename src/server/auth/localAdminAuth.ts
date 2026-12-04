import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import type { Request, Response } from 'express';
import type { User } from '../../shared/types.js';
import type { RuntimeConfig } from '../config/runtimeConfig.js';
import { parseCookieHeader } from './truemoiAuth.js';
import type { UnitOfWork } from '../repositories/interfaces.js';

export const ADMIN_SESSION_COOKIE = 'erpnext_admin_session';

interface ScryptHashRecord {
  salt: string;
  hashHex: string;
}

interface SignedSessionPayload {
  uid: string;
  exp: number;
}

function hashPassword(password: string, salt = randomBytes(16).toString('hex')): ScryptHashRecord {
  const derived = scryptSync(password, salt, 64).toString('hex');
  return { salt, hashHex: derived };
}

function verifyPassword(password: string, record: ScryptHashRecord): boolean {
  const actual = scryptSync(password, record.salt, 64);
  const expected = Buffer.from(record.hashHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function loadClaimRecord(filePath: string | undefined): ScryptHashRecord | null {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ScryptHashRecord>;
    if (
      typeof parsed?.salt === 'string' &&
      /^[a-f0-9]{16,128}$/i.test(parsed.salt) &&
      typeof parsed?.hashHex === 'string' &&
      /^[a-f0-9]{128}$/i.test(parsed.hashHex)
    ) {
      return { salt: parsed.salt, hashHex: parsed.hashHex };
    }
    return null;
  } catch {
    return null;
  }
}

function persistClaimRecord(filePath: string | undefined, record: ScryptHashRecord): void {
  if (!filePath) return;
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${randomBytes(6).toString('hex')}`;
  writeFileSync(tmpPath, JSON.stringify({ ...record, claimedAt: new Date().toISOString() }), {
    encoding: 'utf8',
    mode: 0o600,
  });
  chmodSync(tmpPath, 0o600);
  renameSync(tmpPath, filePath);
  chmodSync(filePath, 0o600);
}

export interface LocalPasscodeAuthOptions {
  stateFilePath?: string;
}

export interface LocalPasscodeAuth {
  readonly enabled: boolean;
  isAdminClaimed(): boolean;
  hasConfiguredEnvPasscode(): boolean;
  claimInitialPasscode(password: string): Promise<{ token: string; user: User }>;
  loginWithPasscode(password: string): Promise<{ token: string; user: User } | null>;
  issueSessionCookie(res: Response, token: string): void;
  clearSessionCookie(res: Response): void;
  resolveSessionUser(req: Request): Promise<User | null>;
}

export function createLocalPasscodeAuth(
  config: RuntimeConfig,
  uow: UnitOfWork,
  options: LocalPasscodeAuthOptions = {},
): LocalPasscodeAuth {
  const signingSecret =
    config.SESSION_COOKIE_SECRET && config.SESSION_COOKIE_SECRET.length >= 16
      ? config.SESSION_COOKIE_SECRET
      : randomBytes(32).toString('hex');

  const stateFilePath = options.stateFilePath?.trim() || undefined;
  const envPasscode = config.PLATFORM_ADMIN_PASSCODE?.trim() ?? '';
  const envPasscodeRecord = envPasscode.length > 0 ? hashPassword(envPasscode) : null;
  let claimedRecord: ScryptHashRecord | null = loadClaimRecord(stateFilePath);
  const ttlMs = Math.max(1, config.SESSION_TTL_HOURS) * 3_600_000;

  const signToken = (userId: string): string => {
    const payload: SignedSessionPayload = {
      uid: userId,
      exp: Date.now() + ttlMs,
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', signingSecret).update(body).digest('base64url');
    return `${body}.${sig}`;
  };

  const verifyToken = (token: string | undefined | null): SignedSessionPayload | null => {
    if (!token) return null;
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = createHmac('sha256', signingSecret).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedSessionPayload;
      if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const findAdminUser = async (preferredId = 'usr_admin_1'): Promise<User> => {
    const direct = await uow.users.findById(preferredId);
    if (direct && !direct.disabled && direct.role === 'admin') return direct;
    const all = await uow.users.list();
    const admin = all.find((u) => u.role === 'admin' && !u.disabled);
    if (admin) return admin;
    const bootstrapEmail = config.ADMIN_EMAILS[0] ?? 'admin@erp-control.io';
    const { user } = await uow.users.upsertFromImport({
      id: 'usr_admin_1',
      oauthSubject: 'bootstrap-admin',
      email: bootstrapEmail,
      name: 'Platform Administrator',
      role: 'admin',
      disabled: false,
    });
    return user;
  };

  return {
    enabled: true,

    hasConfiguredEnvPasscode: () => Boolean(envPasscodeRecord),

    isAdminClaimed: () => Boolean(envPasscodeRecord || claimedRecord),

    claimInitialPasscode: async (password: string) => {
      if (envPasscodeRecord) {
        throw new Error('Administrator passcode is managed by server environment configuration');
      }
      if (claimedRecord) {
        throw new Error('Administrator access has already been claimed');
      }
      if (password.length < 12 || password.length > 128) {
        throw new Error('Administrator passphrase must be between 12 and 128 characters');
      }
      const nextRecord = hashPassword(password);
      persistClaimRecord(stateFilePath, nextRecord);
      claimedRecord = nextRecord;
      const user = await findAdminUser();
      await uow.audit.record({
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.admin_claimed',
        targetType: 'user',
        targetId: user.id,
        metadata: { persistedToDisk: Boolean(stateFilePath) },
      });
      return { token: signToken(user.id), user };
    },

    loginWithPasscode: async (password: string) => {
      const activeRecord = envPasscodeRecord ?? claimedRecord;
      if (!activeRecord || !password) return null;
      if (!verifyPassword(password, activeRecord)) return null;
      const user = await findAdminUser();
      await uow.audit.record({
        actorUserId: user.id,
        actorEmail: user.email,
        action: 'auth.passcode_login',
        targetType: 'user',
        targetId: user.id,
        metadata: null,
      });
      return { token: signToken(user.id), user };
    },

    issueSessionCookie: (res: Response, token: string) => {
      res.cookie(ADMIN_SESSION_COOKIE, token, {
        httpOnly: true,
        secure: config.COOKIE_SECURE,
        sameSite: config.COOKIE_SECURE ? 'none' : 'lax',
        ...(config.COOKIE_SECURE ? { partitioned: true } : {}),
        maxAge: ttlMs,
        path: '/',
      });
    },

    clearSessionCookie: (res: Response) => {
      res.clearCookie(ADMIN_SESSION_COOKIE, {
        path: '/',
        httpOnly: true,
        secure: config.COOKIE_SECURE,
        sameSite: config.COOKIE_SECURE ? 'none' : 'lax',
        ...(config.COOKIE_SECURE ? { partitioned: true } : {}),
      });
    },

    resolveSessionUser: async (req: Request): Promise<User | null> => {
      const authHeader = req.headers.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
      const cookies = parseCookieHeader(req.headers.cookie);
      const cookieToken = cookies[ADMIN_SESSION_COOKIE];

      const payload = verifyToken(bearerToken) ?? verifyToken(cookieToken);
      if (!payload) return null;

      const user = await uow.users.findById(payload.uid);
      if (!user || user.disabled || user.role !== 'admin') return null;
      return user;
    },
  };
}
