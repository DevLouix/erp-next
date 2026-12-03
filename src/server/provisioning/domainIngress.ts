import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DomainIngress {
  configure(domain: string, surface?: 'erp' | 'website'): Promise<void>;
  configureWebsiteAlias?(domain: string, primaryDomain: string): Promise<void>;
  remove(domain: string): Promise<void>;
}

export interface TraefikFileIngressOptions {
  routesDir: string;
  upstreamUrl: string;
  websiteUpstreamUrl?: string;
  certResolver: string;
  httpEntryPoint: string;
  httpsEntryPoint: string;
}

export function normalizeCustomDomain(input: string): string {
  const domain = input.trim().toLowerCase().replace(/\.+$/, '');
  if (
    !domain ||
    domain.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      domain,
    )
  ) {
    throw new Error(`Invalid custom domain hostname: ${input}`);
  }
  return domain;
}

export class TraefikFileIngress implements DomainIngress {
  private readonly upstreamUrl: string;
  private readonly websiteUpstreamUrl: string;
  private readonly certResolver: string;
  private readonly httpEntryPoint: string;
  private readonly httpsEntryPoint: string;

  constructor(private readonly options: TraefikFileIngressOptions) {
    this.upstreamUrl = new URL(options.upstreamUrl).toString().replace(/\/$/, '');
    this.websiteUpstreamUrl = new URL(options.websiteUpstreamUrl ?? options.upstreamUrl)
      .toString()
      .replace(/\/$/, '');
    this.certResolver = options.certResolver.trim();
    this.httpEntryPoint = options.httpEntryPoint.trim();
    this.httpsEntryPoint = options.httpsEntryPoint.trim();
    for (const entryPoint of [this.certResolver, this.httpEntryPoint, this.httpsEntryPoint]) {
      if (!/^[A-Za-z0-9_-]+$/.test(entryPoint)) {
        throw new Error('Custom-domain Traefik entry point or resolver name is invalid');
      }
    }
  }

  async configure(input: string, surface: 'erp' | 'website' = 'erp'): Promise<void> {
    const domain = normalizeCustomDomain(input);
    await this.writeRoute(domain, this.routeConfig(domain, surface));
  }

  async configureWebsiteAlias(input: string, primaryInput: string): Promise<void> {
    const domain = normalizeCustomDomain(input);
    const primaryDomain = normalizeCustomDomain(primaryInput);
    if (domain === primaryDomain) throw new Error('A website domain alias cannot redirect to itself');
    await this.writeRoute(domain, this.routeConfig(domain, 'website-alias', primaryDomain));
  }

  async remove(input: string): Promise<void> {
    const domain = normalizeCustomDomain(input);
    await rm(this.routePath(domain), { force: true });
  }

  private async writeRoute(domain: string, config: string): Promise<void> {
    await mkdir(this.options.routesDir, { recursive: true });
    const destination = this.routePath(domain);
    const temporary = `${destination}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, config, { encoding: 'utf8', mode: 0o644, flag: 'wx' });
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private routePath(domain: string): string {
    const id = createHash('sha256').update(domain).digest('hex');
    return join(this.options.routesDir, `custom-domain-${id}.yml`);
  }

  private routeConfig(
    domain: string,
    surface: 'erp' | 'website' | 'website-alias',
    primaryDomain?: string,
  ): string {
    const id = createHash('sha256').update(domain).digest('hex');
    const router = `custom-domain-${id}`;
    const service = `custom-domain-${id}`;
    const middleware = `custom-domain-${id}-https`;
    const upstreamUrl = surface === 'erp' ? this.upstreamUrl : this.websiteUpstreamUrl;
    const redirectMiddleware = `${middleware}-canonical`;
    const headersMiddleware = `${router}-sec-headers`;
    const rateLimitMiddleware = `${router}-ratelimit`;
    const routeMiddlewares =
      surface === 'website-alias'
        ? [redirectMiddleware, headersMiddleware]
        : [headersMiddleware, rateLimitMiddleware];
    const httpMiddleware = surface === 'website-alias' ? redirectMiddleware : middleware;
    const rateAvg = surface === 'erp' ? 60 : 120;
    const rateBurst = surface === 'erp' ? 120 : 240;
    const redirectConfig =
      surface === 'website-alias'
        ? [
            `    ${redirectMiddleware}:`,
            '      redirectRegex:',
            `        regex: ${JSON.stringify(`^https?://${domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(.*)$`)}`,
            `        replacement: ${JSON.stringify(`https://${primaryDomain}$1`)}`,
            '        permanent: true',
          ]
        : [
            `    ${middleware}:`,
            '      redirectScheme:',
            '        scheme: https',
            '        permanent: true',
          ];

    return [
      'http:',
      '  routers:',
      `    ${router}-https:`,
      `      rule: "Host(\`${domain}\`)"`,
      `      entryPoints: [${this.httpsEntryPoint}]`,
      `      middlewares: [${routeMiddlewares.join(', ')}]`,
      `      service: ${service}`,
      '      tls:',
      `        certResolver: ${this.certResolver}`,
      `    ${router}-http:`,
      `      rule: "Host(\`${domain}\`)"`,
      `      entryPoints: [${this.httpEntryPoint}]`,
      `      middlewares: [${httpMiddleware}]`,
      `      service: ${service}`,
      '  middlewares:',
      ...redirectConfig,
      `    ${headersMiddleware}:`,
      '      headers:',
      '        stsSeconds: 31536000',
      '        stsIncludeSubdomains: true',
      '        contentTypeNosniff: true',
      '        browserXssFilter: true',
      '        customFrameOptionsValue: "SAMEORIGIN"',
      '        referrerPolicy: "strict-origin-when-cross-origin"',
      ...(surface !== 'website-alias'
        ? [
            `    ${rateLimitMiddleware}:`,
            '      rateLimit:',
            `        average: ${rateAvg}`,
            `        burst: ${rateBurst}`,
            '        period: "1m"',
          ]
        : []),
      '  services:',
      `    ${service}:`,
      '      loadBalancer:',
      `        servers: [{ url: ${JSON.stringify(upstreamUrl)} }]`,
      '',
    ].join('\n');
  }
}
