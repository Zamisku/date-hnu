export interface E2EConfig {
  apiBaseUrl: string;
  wsUrl: string;
  webUrl: string;
  hasExplicitWebUrl: boolean;
  adminUsername: string;
  adminPassword: string;
  requestTimeoutMs: number;
}

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function parseTimeout(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const E2E_CONFIG: E2EConfig = {
  apiBaseUrl: stripTrailingSlash(
    process.env.API_BASE_URL || 'http://localhost:3000/api',
  ),
  wsUrl: stripTrailingSlash(process.env.WS_URL || 'http://localhost:3000'),
  webUrl: stripTrailingSlash(process.env.WEB_URL || 'http://localhost:5173'),
  hasExplicitWebUrl: Boolean(process.env.WEB_URL?.trim()),
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@123456',
  requestTimeoutMs: parseTimeout(process.env.E2E_TIMEOUT_MS, 15_000),
};

export function apiRootUrl(apiBaseUrl = E2E_CONFIG.apiBaseUrl): string {
  const clean = stripTrailingSlash(apiBaseUrl);
  const withoutApi = clean.replace(/\/api$/, '');
  if (withoutApi) return withoutApi;
  return new URL(clean).origin;
}
