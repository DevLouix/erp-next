import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  message?: string;
  maxEntries?: number;
  keyBy?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function pruneOldestIfFull(store: Map<string, BucketEntry>, now: number, maxEntries: number): void {
  if (store.size < maxEntries) return;
  for (const [k, entry] of store) {
    if (entry.resetAt <= now) {
      store.delete(k);
    }
    if (store.size < maxEntries) return;
  }
  const firstKey = store.keys().next().value;
  if (firstKey !== undefined) {
    store.delete(firstKey);
  }
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const buckets = new Map<string, BucketEntry>();
  const maxEntries = options.maxEntries ?? 10_000;
  const message =
    options.message ?? 'Too many requests detected. Please wait briefly before trying again.';

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }, Math.min(options.windowMs, 60_000));
  sweepTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const now = Date.now();
    const key = `${options.name}:${options.keyBy ? options.keyBy(req) : getClientIp(req)}`;
    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      pruneOldestIfFull(buckets, now, maxEntries);
      entry = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, options.max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message,
        },
      });
      return;
    }

    next();
  };
}

export interface AdminProbeGuard {
  /** Rejects IPs already in cooldown with 429 before DB/service queries execute. */
  preCheck: RequestHandler;
  /** Records unauthorized/forbidden probes on protected admin & sensitive routes. */
  recordFailure: (ip: string, path: string) => void;
  /** Clears failure streak when a legitimate authenticated request succeeds. */
  clearSuccess: (ip: string) => void;
}

interface ProbeRecord {
  failures: number;
  windowEndsAt: number;
  blockedUntil: number;
}

export function createAdminProbeGuard(options?: {
  windowMs?: number;
  maxFailures?: number;
  blockDurationMs?: number;
}): AdminProbeGuard {
  const windowMs = options?.windowMs ?? 5 * 60_000;
  const maxFailures = options?.maxFailures ?? 12;
  const blockDurationMs = options?.blockDurationMs ?? 5 * 60_000;
  const records = new Map<string, ProbeRecord>();
  const maxRecords = 10_000;

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [ip, rec] of records) {
      if (rec.blockedUntil <= now && rec.windowEndsAt <= now) {
        records.delete(ip);
      }
    }
  }, 60_000);
  sweepTimer.unref();

  const recordFailure = (ip: string, path: string): void => {
    const now = Date.now();
    let rec = records.get(ip);
    if (!rec || (rec.blockedUntil <= now && rec.windowEndsAt <= now)) {
      if (records.size >= maxRecords) {
        const firstKey = records.keys().next().value;
        if (firstKey !== undefined) records.delete(firstKey);
      }
      rec = { failures: 0, windowEndsAt: now + windowMs, blockedUntil: 0 };
      records.set(ip, rec);
    }

    rec.failures += 1;
    if (rec.failures >= maxFailures && rec.blockedUntil <= now) {
      rec.blockedUntil = now + blockDurationMs;
      console.warn(
        `[security] Temporarily throttled ${ip} after ${rec.failures} unauthorized probes targeting ${path}`,
      );
    }
  };

  const clearSuccess = (ip: string): void => {
    records.delete(ip);
  };

  const preCheck: RequestHandler = (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const now = Date.now();
    const rec = records.get(ip);
    if (rec && rec.blockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((rec.blockedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'TOO_MANY_AUTH_FAILURES',
          message: 'Repeated unauthorized admin access attempts detected. Access temporarily throttled.',
        },
      });
      return;
    }

    res.on('finish', () => {
      if (res.statusCode === 401 || res.statusCode === 403) {
        recordFailure(ip, req.originalUrl || req.path);
      } else if (res.statusCode >= 200 && res.statusCode < 300) {
        clearSuccess(ip);
      }
    });

    next();
  };

  return { preCheck, recordFailure, clearSuccess };
}
