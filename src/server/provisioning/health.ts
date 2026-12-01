import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export interface HealthCheckOptions {
  timeoutMs: number;
  intervalMs: number;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface HealthWaiter {
  waitForHealthy(hostname: string): Promise<void>;
  waitForWebsitePage(hostname: string, slug: string): Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function requestInternalPing(
  url: URL,
  hostname: string,
  timeoutMs: number,
): Promise<{ statusCode: number; body: string }> {
  const requestImpl = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = requestImpl(url, { headers: { host: hostname } }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        body += chunk;
      });
      response.on('end', () => {
        clearTimeout(timer);
        resolve({ statusCode: response.statusCode ?? 0, body });
      });
    });
    const timer = setTimeout(() => {
      req.destroy(new Error('Health check request timed out'));
    }, timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end();
  });
}

export async function waitForHealthy(
  hostname: string,
  options: HealthCheckOptions,
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const deadline = now() + options.timeoutMs;
  const url = new URL('/api/method/ping', options.baseUrl ?? `https://${hostname}`);
  let lastError = 'no response';

  for (;;) {
    try {
      if (options.baseUrl) {
        const res = await requestInternalPing(
          url,
          hostname,
          Math.max(1, Math.min(options.requestTimeoutMs ?? 10_000, deadline - now())),
        );
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const body = JSON.parse(res.body) as { message?: string };
          if (body.message === 'pong') return;
          lastError = 'unexpected ping response';
        } else {
          lastError = `HTTP ${res.statusCode}`;
        }
      } else {
        const res = await fetchImpl(url.toString(), { redirect: 'manual' });
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          if (body?.message === 'pong') return;
          lastError = 'unexpected ping response';
        } else {
          lastError = `HTTP ${res.status}`;
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (now() >= deadline) {
      throw new Error(`Health check for ${hostname} did not pass in time (${lastError})`);
    }
    await sleep(options.intervalMs);
  }
}

export async function waitForWebsitePage(
  hostname: string,
  slug: string,
  options: HealthCheckOptions,
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const deadline = now() + options.timeoutMs;
  const path = slug === 'home' ? '/' : `/${encodeURIComponent(slug)}`;
  const url = new URL(path, options.baseUrl ?? `https://${hostname}`);
  const expectedMarker = `data-website-page="${slug}"`;
  let lastError = 'no response';

  for (;;) {
    try {
      const requestTimeout = Math.max(
        1,
        Math.min(options.requestTimeoutMs ?? 10_000, deadline - now()),
      );
      const response = options.baseUrl
        ? await requestInternalPing(url, hostname, requestTimeout)
        : await fetchImpl(url.toString(), {
            redirect: 'manual',
            signal: AbortSignal.timeout(requestTimeout),
          }).then(async (res) => ({ statusCode: res.status, body: await res.text() }));
      if (response.statusCode >= 200 && response.statusCode < 300) {
        if (response.body.includes(expectedMarker)) return;
        lastError = 'published page marker was not found';
      } else {
        lastError = `HTTP ${response.statusCode}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (now() >= deadline) {
      throw new Error(
        `Website page health check for ${hostname}/${slug} did not pass in time (${lastError})`,
      );
    }
    await sleep(options.intervalMs);
  }
}
