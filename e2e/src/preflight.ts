import { E2E_CONFIG, apiRootUrl } from './config.js';
import type { PublicUser } from './contracts.js';
import { ApiClient } from './http.js';

export interface PreflightContext {
  adminClient: ApiClient;
  adminUser: PublicUser;
}

export interface PreflightOptions {
  requireWeb?: boolean;
}

let cachedContextPromise: Promise<PreflightContext> | null = null;
let cachedWebVerified = false;

async function probeApiAndAdmin(): Promise<PreflightContext> {
  const rootUrl = apiRootUrl(E2E_CONFIG.apiBaseUrl);
  const probeClient = new ApiClient(
    E2E_CONFIG.apiBaseUrl,
    E2E_CONFIG.requestTimeoutMs,
  );

  let healthRes: Response;
  try {
    healthRes = await probeClient.rawFetch(`${rootUrl}/`, { token: null });
  } catch (err) {
    throw new Error(
      `Live API server is unreachable at ${rootUrl}/ (API_BASE_URL=${E2E_CONFIG.apiBaseUrl}). Start PostgreSQL + API server before running live E2E tests. Cause: ${String(err)}`,
    );
  }

  const healthText = await healthRes.text();
  if (!healthRes.ok || !healthText.includes('Hello World!')) {
    throw new Error(
      `Unexpected health check response from ${rootUrl}/: HTTP ${healthRes.status} "${healthText}"`,
    );
  }

  const auth = await probeClient.login(
    E2E_CONFIG.adminUsername,
    E2E_CONFIG.adminPassword,
  );
  if (!auth.user.roles.some((r) => r.code === 'admin')) {
    throw new Error(
      `Seeded admin user "${E2E_CONFIG.adminUsername}" lacks the "admin" role`,
    );
  }

  return {
    adminClient: probeClient,
    adminUser: auth.user,
  };
}

async function probeWeb(): Promise<void> {
  if (cachedWebVerified) return;
  const probeClient = new ApiClient(
    E2E_CONFIG.apiBaseUrl,
    E2E_CONFIG.requestTimeoutMs,
  );

  let webRes: Response;
  try {
    webRes = await probeClient.rawFetch(`${E2E_CONFIG.webUrl}/`, {
      token: null,
    });
  } catch (err) {
    throw new Error(
      `Frontend server is unreachable at ${E2E_CONFIG.webUrl}/ (WEB_URL). Cause: ${String(err)}`,
    );
  }
  if (!webRes.ok) {
    throw new Error(
      `Frontend server at ${E2E_CONFIG.webUrl}/ returned HTTP ${webRes.status}`,
    );
  }
  cachedWebVerified = true;
}

export async function ensureLiveStackReady(
  opts?: PreflightOptions,
): Promise<PreflightContext> {
  if (!cachedContextPromise) {
    cachedContextPromise = probeApiAndAdmin().catch((err) => {
      cachedContextPromise = null;
      throw err;
    });
  }
  const ctx = await cachedContextPromise;

  if (opts?.requireWeb || E2E_CONFIG.hasExplicitWebUrl) {
    await probeWeb();
  }

  return ctx;
}
