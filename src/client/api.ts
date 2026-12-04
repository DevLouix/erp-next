import type {
  ArchitectureOverview,
  AuditLogEntry,
  AuthStatusResponse,
  BackupSnapshotMeta,
  ErpAppId,
  FrappeSiteFileEntry,
  ImportSummary,
  Instance,
  ProvisioningJob,
  ScalingTier,
  SiteBackup,
  SiteBackupSettings,
  StorageFolder,
  StorageObject,
  StorageScope,
  StorageSummary,
  StorageVisibility,
  User,
  UserRole,
  WebhookSubscription,
  Website,
  WebsiteInquiry,
  WebsiteInquiryStatus,
  WebsitePage,
  WebsiteRedirectRule,
  WebsiteSiteSettings,
  WebsiteTemplateId,
} from '../shared/types.js';

let activeOperatorUserId = 'usr_admin_1';
let sessionBearerToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setActiveOperatorUserId(userId: string): void {
  activeOperatorUserId = userId;
}

export function getActiveOperatorUserId(): string {
  return activeOperatorUserId;
}

export function setSessionBearerToken(token: string | null): void {
  sessionBearerToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

let rateLimitBackoffUntil = 0;

export function isRateLimited(): boolean {
  return Date.now() < rateLimitBackoffUntil;
}

export function setRateLimitBackoff(seconds = 25): void {
  rateLimitBackoffUntil = Date.now() + seconds * 1000;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string>;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isPollingGet = !init.method || init.method.toUpperCase() === 'GET';
  if (isPollingGet && Date.now() < rateLimitBackoffUntil) {
    throw new ApiClientError(
      'Request throttled due to recent rate limiting. Retrying shortly.',
      429,
      'THROTTLED',
    );
  }

  const headers = new Headers(init.headers);
  headers.set('x-operator-user-id', activeOperatorUserId);
  if (sessionBearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${sessionBearerToken}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers,
  });
  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string; fieldErrors?: Record<string, string> };
  };

  if (!res.ok) {
    if (res.status === 401) {
      sessionBearerToken = null;
      if (unauthorizedHandler) {
        unauthorizedHandler();
      }
    }
    if (res.status === 429 || res.status === 503) {
      setRateLimitBackoff(25);
    }
    throw new ApiClientError(
      data.error?.message ?? `Request failed (${res.status})`,
      res.status,
      data.error?.code,
      data.error?.fieldErrors,
    );
  }
  return data as T;
}

export const api = {
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status'),

  claimAdminPasscode: async (password: string, confirmPassword: string) => {
    const res = await request<{ token: string; user: User }>('/api/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ password, confirmPassword }),
    });
    sessionBearerToken = res.token;
    return res;
  },

  loginWithPasscode: async (password: string) => {
    const res = await request<{ token: string; user: User }>('/api/auth/passcode', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    sessionBearerToken = res.token;
    return res;
  },

  logoutPasscode: async () => {
    try {
      await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      sessionBearerToken = null;
    }
  },

  logout: () =>
    request<{ logoutUrl: string }>('/auth/logout', {
      method: 'POST',
    }),

  downloadFile: async (url: string, fallbackFilename = 'download'): Promise<void> => {
    const downloadHeaders: Record<string, string> = {
      'x-operator-user-id': activeOperatorUserId,
    };
    if (sessionBearerToken) {
      downloadHeaders.Authorization = `Bearer ${sessionBearerToken}`;
    }
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: downloadHeaders,
    });
    if (!res.ok) {
      if (res.status === 401) {
        sessionBearerToken = null;
        if (unauthorizedHandler) {
          unauthorizedHandler();
        }
      }
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: string };
      };
      throw new ApiClientError(
        errJson.error?.message ?? `Download failed (${res.status})`,
        res.status,
        errJson.error?.code,
      );
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || fallbackFilename;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },

  getSession: () =>
    request<{
      user: User;
      availableOperators: User[];
      baseDomain: string;
      capabilities?: {
        persistenceMode: 'prisma' | 'memory';
        provisioningMode: 'frappe-bench' | 'simulated';
        ingressMode: 'traefik-file' | 'disabled';
        authMode: 'truemoi-oauth' | 'operator-session';
      };
    }>('/api/session'),

  getArchitecture: () => request<ArchitectureOverview>('/api/architecture'),

  listInstances: () => request<{ instances: Instance[] }>('/api/instances'),

  getInstanceDetail: (id: string) =>
    request<{
      instance: Instance;
      latestJob: ProvisioningJob | null;
      jobs: ProvisioningJob[];
      website: Website | null;
      backups: SiteBackup[];
    }>(`/api/instances/${encodeURIComponent(id)}`),

  installApp: (id: string, appId: ErpAppId) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/apps`, {
      method: 'POST',
      body: JSON.stringify({ appId }),
    }),

  updateScaling: (id: string, tier: ScalingTier) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/scaling`, {
      method: 'PATCH',
      body: JSON.stringify({ tier }),
    }),

  createInstance: (
    body: { companyName: string; adminPassword: string; confirmAdminPassword: string },
    idempotencyKey?: string,
  ) =>
    request<{ instance: Instance }>('/api/instances', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(body),
    }),

  renameInstance: (id: string, companyName: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ companyName }),
    }),

  revealCredentials: (id: string) =>
    request<{ credentials: { username: 'Administrator'; password: string } }>(
      `/api/instances/${encodeURIComponent(id)}/credentials`,
      { cache: 'no-store' },
    ),

  rotateCredentials: (
    id: string,
    body: { adminPassword: string; confirmAdminPassword: string },
  ) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/credentials`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  attachInstanceDomain: (id: string, domain: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/domain`, {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }),

  verifyInstanceDomain: (id: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/domain/verify`, {
      method: 'POST',
    }),

  detachInstanceDomain: (id: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/domain`, {
      method: 'DELETE',
    }),

  retryInstance: (id: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),

  stopProvisioning: (id: string) =>
    request<{ instance: Instance }>(
      `/api/instances/${encodeURIComponent(id)}/stop-provisioning`,
      { method: 'POST' },
    ),

  deleteInstance: (id: string, confirmSiteName: string) =>
    request<{ instance: Instance }>(`/api/instances/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirmSiteName }),
    }),

  requestSiteBackup: (instanceId: string) =>
    request<{ backup: SiteBackup }>(`/api/instances/${encodeURIComponent(instanceId)}/backups`, {
      method: 'POST',
    }),

  requestSiteRestore: (instanceId: string, backupId: string, confirmSiteName: string) =>
    request<{ status: string }>(`/api/instances/${encodeURIComponent(instanceId)}/backups/restore`, {
      method: 'POST',
      body: JSON.stringify({ backupId, confirmSiteName }),
    }),

  listVisibleSiteBackups: () => request<{ backups: SiteBackup[] }>('/api/site-backups'),

  listWebsites: () => request<{ websites: Website[] }>('/api/websites'),

  createWebsite: (instanceId: string, templateId: WebsiteTemplateId) =>
    request<{ website: Website }>(`/api/instances/${encodeURIComponent(instanceId)}/website`, {
      method: 'POST',
      body: JSON.stringify({ templateId }),
    }),

  switchWebsiteTemplate: (
    websiteId: string,
    templateId: WebsiteTemplateId,
    expectedVersion: number,
  ) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/template`, {
      method: 'POST',
      body: JSON.stringify({ templateId, expectedVersion }),
    }),

  updateWebsiteSettings: (
    websiteId: string,
    settings: {
      title: string;
      tagline: string;
      accentColor: string;
      logoUrl: string;
      siteSettings?: Partial<WebsiteSiteSettings>;
      expectedVersion: number;
    },
  ) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(settings),
    }),

  updateWebsitePages: (websiteId: string, pages: WebsitePage[], expectedVersion: number) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/pages`, {
      method: 'PUT',
      body: JSON.stringify({ pages, expectedVersion }),
    }),

  updateWebsiteRedirects: (
    websiteId: string,
    redirects: WebsiteRedirectRule[],
    expectedVersion: number,
  ) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/redirects`, {
      method: 'PUT',
      body: JSON.stringify({ redirects, expectedVersion }),
    }),

  publishWebsite: (websiteId: string, expectedVersion: number) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion }),
    }),

  syncWebsite: (websiteId: string) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/sync`, {
      method: 'POST',
    }),

  attachWebsiteDomain: (websiteId: string, domain: string) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/domain`, {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }),

  verifyWebsiteDomain: (websiteId: string) =>
    request<{ website: Website }>(
      `/api/websites/${encodeURIComponent(websiteId)}/domain/verify`,
      { method: 'POST' },
    ),

  detachWebsiteDomain: (websiteId: string) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/domain`, {
      method: 'DELETE',
    }),

  addWebsiteAlias: (websiteId: string, domain: string) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/aliases`, {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }),

  verifyWebsiteAlias: (websiteId: string, aliasId: string) =>
    request<{ website: Website }>(
      `/api/websites/${encodeURIComponent(websiteId)}/aliases/${encodeURIComponent(aliasId)}/verify`,
      { method: 'POST' },
    ),

  removeWebsiteAlias: (websiteId: string, aliasId: string) =>
    request<{ website: Website }>(
      `/api/websites/${encodeURIComponent(websiteId)}/aliases/${encodeURIComponent(aliasId)}`,
      { method: 'DELETE' },
    ),

  getSiteBackupSettings: () =>
    request<{ settings: SiteBackupSettings }>('/api/admin/site-backup-settings'),

  updateSiteBackupSettings: (body: {
    automaticEnabled: boolean;
    intervalHours: 24 | 168;
    s3Endpoint: string | null;
    s3Bucket: string | null;
    s3Region: string | null;
    s3AccessKeyId?: string;
    s3SecretAccessKey?: string;
    clearS3Credentials?: boolean;
  }) =>
    request<{ settings: SiteBackupSettings }>('/api/admin/site-backup-settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  listSnapshots: () => request<{ backups: BackupSnapshotMeta[] }>('/api/admin/backup'),

  createSnapshot: (label: string | null) =>
    request<{ backup: BackupSnapshotMeta }>('/api/admin/backup', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),

  deleteSnapshot: (id: string) =>
    request<void>(`/api/admin/backup/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  importSnapshot: (snapshot: unknown, dryRun: boolean, baseDomainOverride: string | null) =>
    request<{ summary: ImportSummary }>('/api/admin/backup/import', {
      method: 'POST',
      body: JSON.stringify({ snapshot, dryRun, baseDomainOverride }),
    }),

  listAdminUsers: () => request<{ users: User[] }>('/api/admin/users'),

  setUserRole: (id: string, role: UserRole) =>
    request<{ user: User }>(`/api/admin/users/${encodeURIComponent(id)}/role`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),

  setUserDisabled: (id: string, disabled: boolean) =>
    request<{ user: User }>(`/api/admin/users/${encodeURIComponent(id)}/disabled`, {
      method: 'POST',
      body: JSON.stringify({ disabled }),
    }),

  listAdminJobs: () => request<{ jobs: ProvisioningJob[] }>('/api/admin/jobs'),

  listAuditLog: (limit = 100) =>
    request<{ entries: AuditLogEntry[] }>(`/api/admin/audit?limit=${limit}`),

  listWebhooks: () => request<{ webhooks: WebhookSubscription[] }>('/api/webhooks'),

  createWebhook: (body: { name: string; url: string; events: string[] }) =>
    request<{ webhook: WebhookSubscription; signingSecret: string }>('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  testWebhook: (id: string) =>
    request<{ ok: boolean; signature: string; statusCode: number; error?: string }>(
      `/api/webhooks/${encodeURIComponent(id)}/test`,
      { method: 'POST' },
    ),

  toggleWebhook: (id: string, active: boolean) =>
    request<{ webhook: WebhookSubscription }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }),

  deleteWebhook: (id: string) =>
    request<void>(`/api/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ── Enterprise Storage & Media Vault ───────────────────────────────────────
  getStorageSummary: () => request<{ summary: StorageSummary }>('/api/storage/summary'),

  listStorageFiles: (filters?: {
    scope?: StorageScope;
    instanceId?: string;
    websiteId?: string;
    folder?: StorageFolder;
    visibility?: StorageVisibility;
  }) => {
    const params = new URLSearchParams();
    if (filters?.scope) params.set('scope', filters.scope);
    if (filters?.instanceId) params.set('instanceId', filters.instanceId);
    if (filters?.websiteId) params.set('websiteId', filters.websiteId);
    if (filters?.folder) params.set('folder', filters.folder);
    if (filters?.visibility) params.set('visibility', filters.visibility);
    const qs = params.toString();
    return request<{ files: StorageObject[]; summary: StorageSummary }>(
      `/api/storage/files${qs ? `?${qs}` : ''}`,
    );
  },

  uploadStorageFile: async (
    file: File,
    options: {
      scope: StorageScope;
      instanceId?: string | null;
      websiteId?: string | null;
      visibility?: StorageVisibility;
      folder?: StorageFolder;
      syncToFrappe?: boolean;
    },
  ): Promise<{ file: StorageObject }> => {
    const headers: Record<string, string> = {
      'x-operator-user-id': activeOperatorUserId,
      'Content-Type': file.type || 'application/octet-stream',
      'x-file-name': encodeURIComponent(file.name),
      'x-storage-scope': options.scope,
    };
    if (sessionBearerToken) {
      headers.Authorization = `Bearer ${sessionBearerToken}`;
    }
    if (options.instanceId) headers['x-instance-id'] = options.instanceId;
    if (options.websiteId) headers['x-website-id'] = options.websiteId;
    if (options.visibility) headers['x-storage-visibility'] = options.visibility;
    if (options.folder) headers['x-storage-folder'] = options.folder;
    if (options.syncToFrappe) headers['x-sync-frappe'] = 'true';

    const res = await fetch('/api/storage/upload', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      file?: StorageObject;
      error?: { code?: string; message?: string; fieldErrors?: Record<string, string> };
    };
    if (!res.ok) {
      if (res.status === 401) {
        sessionBearerToken = null;
        if (unauthorizedHandler) unauthorizedHandler();
      }
      throw new ApiClientError(
        data.error?.message ?? `Upload failed (${res.status})`,
        res.status,
        data.error?.code,
        data.error?.fieldErrors,
      );
    }
    return { file: data.file! };
  },

  updateStorageFile: (
    id: string,
    patch: { visibility?: StorageVisibility; folder?: StorageFolder; filename?: string },
  ) =>
    request<{ file: StorageObject }>(`/api/storage/files/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteStorageFile: (id: string) =>
    request<void>(`/api/storage/files/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  syncStorageFileToFrappe: (id: string) =>
    request<{ file: StorageObject }>(
      `/api/storage/files/${encodeURIComponent(id)}/sync-frappe`,
      { method: 'POST' },
    ),

  copyStorageFile: (
    id: string,
    body: {
      targetInstanceId: string;
      visibility?: StorageVisibility;
      folder?: StorageFolder;
      syncToFrappe?: boolean;
    },
  ) =>
    request<{ file: StorageObject }>(`/api/storage/files/${encodeURIComponent(id)}/copy`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  importWebsiteBundle: (
    websiteId: string,
    bundle: unknown,
    expectedVersion: number,
    mode: 'replace-all' | 'pages-only' | 'design-only' = 'replace-all',
  ) =>
    request<{ website: Website }>(`/api/websites/${encodeURIComponent(websiteId)}/import`, {
      method: 'POST',
      body: JSON.stringify({ bundle, expectedVersion, mode }),
    }),

  importWorkspacePackage: (
    instanceId: string,
    bundle: unknown,
    options?: {
      mode?: 'replace-all' | 'pages-only' | 'design-only';
      importCompanyName?: boolean;
    },
  ) =>
    request<{ instance: Instance; website: Website | null; importedCompanyName: boolean }>(
      `/api/instances/${encodeURIComponent(instanceId)}/import-workspace-package`,
      {
        method: 'POST',
        body: JSON.stringify({
          bundle,
          mode: options?.mode ?? 'replace-all',
          importCompanyName: options?.importCompanyName ?? true,
        }),
      },
    ),

  recalculateWorkspaceStorage: (instanceId: string) =>
    request<{ instance: Instance; storageBytes: number; storageUsedGb: number }>(
      `/api/instances/${encodeURIComponent(instanceId)}/storage/recalculate`,
      { method: 'POST' },
    ),

  listWebsiteInquiries: (websiteId: string) =>
    request<{ inquiries: WebsiteInquiry[] }>(
      `/api/websites/${encodeURIComponent(websiteId)}/inquiries`,
    ),

  updateWebsiteInquiryStatus: (
    websiteId: string,
    inquiryId: string,
    status: WebsiteInquiryStatus,
  ) =>
    request<{ inquiry: WebsiteInquiry }>(
      `/api/websites/${encodeURIComponent(websiteId)}/inquiries/${encodeURIComponent(inquiryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      },
    ),

  deleteWebsiteInquiry: (websiteId: string, inquiryId: string) =>
    request<void>(
      `/api/websites/${encodeURIComponent(websiteId)}/inquiries/${encodeURIComponent(inquiryId)}`,
      { method: 'DELETE' },
    ),

  syncWebsiteInquiryToFrappe: (websiteId: string, inquiryId: string) =>
    request<{ inquiry: WebsiteInquiry }>(
      `/api/websites/${encodeURIComponent(websiteId)}/inquiries/${encodeURIComponent(inquiryId)}/sync-frappe`,
      { method: 'POST' },
    ),

  listFrappeSiteFiles: (instanceId: string) =>
    request<{ mounted: boolean; siteName: string; files: FrappeSiteFileEntry[] }>(
      `/api/instances/${encodeURIComponent(instanceId)}/frappe-files`,
    ),
};
