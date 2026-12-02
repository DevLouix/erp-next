import { access, constants } from 'node:fs/promises';
import { PrismaUnitOfWork } from '../repositories/prismaUnitOfWork.js';

export interface RetryOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function retryWithBackoff<T>(
  label: string,
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 15;
  const initialDelayMs = options.initialDelayMs ?? 1_500;
  const maxDelayMs = options.maxDelayMs ?? 8_000;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts) break;
      const delayMs = Math.min(maxDelayMs, Math.round(initialDelayMs * 1.35 ** (attempt - 1)));
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[resilience] ${label} attempt ${attempt}/${maxAttempts} failed (${message}); retrying in ${delayMs}ms`,
      );
      await sleep(delayMs);
    }
  }
  throw lastError;
}

/**
 * Connects to PostgreSQL via Prisma and verifies migrated tables are queryable,
 * retrying cleanly during cold starts while `prisma migrate deploy` completes.
 */
export async function connectPrismaWithRetry(
  databaseUrl?: string,
  options: RetryOptions = {},
): Promise<PrismaUnitOfWork> {
  return retryWithBackoff(
    'PostgreSQL & schema readiness',
    async () => {
      const uow = await PrismaUnitOfWork.create(databaseUrl);
      try {
        await Promise.all([uow.users.list(), uow.jobs.recoverStale(new Date(), 3_600_000)]);
        return uow;
      } catch (err) {
        await uow.disconnect().catch(() => undefined);
        throw err;
      }
    },
    {
      maxAttempts: options.maxAttempts ?? 24,
      initialDelayMs: options.initialDelayMs ?? 1_500,
      maxDelayMs: options.maxDelayMs ?? 5_000,
    },
  );
}

/**
 * Waits for a critical runtime file (such as Frappe's common_site_config.json)
 * to appear on shared storage before the worker starts issuing bench commands.
 */
export async function waitForFileReady(
  filePath: string,
  timeoutMs = 60_000,
  intervalMs = 1_500,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await access(filePath, constants.R_OK);
      return true;
    } catch {
      await sleep(intervalMs);
    }
  }
  console.warn(`[resilience] Timed out waiting for ${filePath} after ${timeoutMs}ms; continuing`);
  return false;
}

export function installProcessSafetyHandlers(label: string): void {
  process.on('unhandledRejection', (reason) => {
    console.error(`[${label}] Unhandled promise rejection:`, reason);
  });
  process.on('uncaughtException', (err) => {
    console.error(`[${label}] Uncaught exception:`, err);
  });
}
