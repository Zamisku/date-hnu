import { E2E_CONFIG } from './config.js';
import type { AuthResponse, PublicUser, RegisterInput } from './contracts.js';

export interface TokenPair {
  accessToken: string | null;
  refreshToken: string | null;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  autoRefresh?: boolean;
  expectStatus?: number;
}

export interface RawFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: RequestInit['body'];
  token?: string | null;
  timeoutMs?: number;
}

export interface DownloadResult {
  status: number;
  headers: Headers;
  buffer: Buffer;
}

export class ApiError extends Error {
  readonly status: number;
  readonly statusCode: number;
  readonly body: unknown;

  constructor(status: number, body: unknown, fallbackMessage?: string) {
    const parsedMessage = extractErrorMessage(body);
    const parsedStatusCode = extractStatusCode(body, status);
    super(parsedMessage ?? fallbackMessage ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.statusCode = parsedStatusCode;
    this.body = body;
  }
}

function extractErrorMessage(body: unknown): string | undefined {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const msg = (body as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.length > 0) return msg;
    if (Array.isArray(msg)) return msg.map(String).join('; ');
  }
  if (typeof body === 'string' && body.length > 0) return body;
  return undefined;
}

function extractStatusCode(body: unknown, fallback: number): number {
  if (typeof body === 'object' && body !== null && 'statusCode' in body) {
    const code = (body as { statusCode?: unknown }).statusCode;
    if (typeof code === 'number') return code;
  }
  return fallback;
}

function isAuthEndpoint(path: string): boolean {
  const clean = path.split('?')[0].replace(/^\/+/, '');
  // Credential endpoints must not refresh (a 401 is the answer). /auth/me is a
  // protected resource: an expired access token should rotate once and retry.
  return (
    clean === 'auth/login' ||
    clean === 'auth/register' ||
    clean === 'auth/refresh' ||
    clean === 'auth/logout' ||
    clean === 'auth/change-password'
  );
}

function resolveUrl(baseUrl: string, pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cleanBase}${cleanPath}`;
}

async function parseResponseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

export class ApiClient {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private refreshInFlight: Promise<AuthResponse> | null = null;

  constructor(
    private readonly baseUrl: string = E2E_CONFIG.apiBaseUrl,
    private readonly defaultTimeoutMs: number = E2E_CONFIG.requestTimeoutMs,
  ) {}

  fork(): ApiClient {
    return new ApiClient(this.baseUrl, this.defaultTimeoutMs);
  }

  setTokens(tokens: Partial<TokenPair> | null): void {
    if (tokens === null) {
      this.accessToken = null;
      this.refreshToken = null;
      return;
    }
    if ('accessToken' in tokens) {
      this.accessToken = tokens.accessToken ?? null;
    }
    if ('refreshToken' in tokens) {
      this.refreshToken = tokens.refreshToken ?? null;
    }
  }

  getTokens(): TokenPair {
    return {
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
    };
  }

  async login(studentNo: string, password: string): Promise<AuthResponse> {
    const auth = await this.post<AuthResponse>(
      '/auth/login',
      { studentNo, password },
      { autoRefresh: false },
    );
    this.setTokens({
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
    });
    return auth;
  }

  async register(input: RegisterInput): Promise<AuthResponse> {
    const auth = await this.post<AuthResponse>('/auth/register', input, {
      autoRefresh: false,
    });
    this.setTokens({
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
    });
    return auth;
  }

  async refresh(): Promise<AuthResponse> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    const token = this.refreshToken;
    if (!token) {
      throw new ApiError(
        401,
        { statusCode: 401, message: 'No refresh token available' },
        'No refresh token available',
      );
    }

    const promise = (async () => {
      try {
        const auth = await this.post<AuthResponse>(
          '/auth/refresh',
          { refreshToken: token },
          { autoRefresh: false },
        );
        this.setTokens({
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
        });
        return auth;
      } catch (err) {
        this.setTokens(null);
        throw err;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    this.refreshInFlight = promise;
    return promise;
  }

  async logout(refreshToken?: string): Promise<{ ok: true }> {
    const token = refreshToken ?? this.refreshToken ?? '';
    try {
      return await this.post<{ ok: true }>(
        '/auth/logout',
        { refreshToken: token },
        { autoRefresh: false },
      );
    } finally {
      this.setTokens(null);
    }
  }

  me(): Promise<PublicUser> {
    return this.get<PublicUser>('/auth/me');
  }

  get<T = unknown>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, undefined, opts);
  }

  post<T = unknown>(
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.request<T>('POST', path, body, opts);
  }

  patch<T = unknown>(
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.request<T>('PATCH', path, body, opts);
  }

  delete<T = unknown>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>('DELETE', path, undefined, opts);
  }

  upload<T = unknown>(
    path: string,
    formData: FormData,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.requestInternal<T>('POST', path, formData, true, opts, false);
  }

  async download(path: string, opts?: RequestOptions): Promise<DownloadResult> {
    return this.downloadInternal(path, opts, false);
  }

  async rawFetch(
    urlOrPath: string,
    opts: RawFetchOptions = {},
  ): Promise<Response> {
    const url = resolveUrl(this.baseUrl, urlOrPath);
    const headers = new Headers(opts.headers);
    const token = opts.token === undefined ? this.accessToken : opts.token;
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
    return fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  private request<T>(
    method: string,
    path: string,
    body: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    return this.requestInternal<T>(method, path, body, false, opts, false);
  }

  private async requestInternal<T>(
    method: string,
    path: string,
    body: unknown,
    isMultipart: boolean,
    opts: RequestOptions | undefined,
    retried: boolean,
  ): Promise<T> {
    const headers: Record<string, string> = { ...(opts?.headers ?? {}) };
    const hasExplicitAuth = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'authorization',
    );
    const usesClientAuth = !hasExplicitAuth;
    if (usesClientAuth && this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    const sentAccessToken = usesClientAuth ? this.accessToken : undefined;

    let requestBody: RequestInit['body'];
    if (isMultipart) {
      requestBody = body as FormData;
    } else if (body !== undefined) {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      requestBody = JSON.stringify(body);
    }

    const res = await fetch(resolveUrl(this.baseUrl, path), {
      method,
      headers,
      body: requestBody,
      signal: AbortSignal.timeout(opts?.timeoutMs ?? this.defaultTimeoutMs),
    });

    if (
      res.status === 401 &&
      usesClientAuth &&
      !retried &&
      opts?.autoRefresh !== false &&
      this.refreshToken !== null &&
      !isAuthEndpoint(path)
    ) {
      try {
        if (this.refreshInFlight !== null) {
          await this.refresh();
        } else if (
          this.accessToken !== null &&
          this.accessToken !== sentAccessToken
        ) {
          // Sibling request already rotated the access token; proceed directly to retry.
        } else {
          await this.refresh();
        }
      } finally {
        await res.body?.cancel().catch(() => {});
      }
      return this.requestInternal<T>(
        method,
        path,
        body,
        isMultipart,
        opts,
        true,
      );
    }

    const parsed = await parseResponseBody(res);

    if (opts?.expectStatus !== undefined) {
      if (res.status !== opts.expectStatus) {
        throw new ApiError(
          res.status,
          parsed,
          `Expected status ${opts.expectStatus} but got ${res.status}`,
        );
      }
      return parsed as T;
    }

    if (!res.ok) {
      throw new ApiError(res.status, parsed, res.statusText);
    }

    return parsed as T;
  }

  private async downloadInternal(
    path: string,
    opts: RequestOptions | undefined,
    retried: boolean,
  ): Promise<DownloadResult> {
    const headers: Record<string, string> = { ...(opts?.headers ?? {}) };
    const hasExplicitAuth = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'authorization',
    );
    const usesClientAuth = !hasExplicitAuth;
    if (usesClientAuth && this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    const sentAccessToken = usesClientAuth ? this.accessToken : undefined;

    const res = await fetch(resolveUrl(this.baseUrl, path), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(opts?.timeoutMs ?? this.defaultTimeoutMs),
    });

    if (
      res.status === 401 &&
      usesClientAuth &&
      !retried &&
      opts?.autoRefresh !== false &&
      this.refreshToken !== null &&
      !isAuthEndpoint(path)
    ) {
      try {
        if (this.refreshInFlight !== null) {
          await this.refresh();
        } else if (
          this.accessToken !== null &&
          this.accessToken !== sentAccessToken
        ) {
          // Sibling request already rotated the access token; proceed directly to retry.
        } else {
          await this.refresh();
        }
      } finally {
        await res.body?.cancel().catch(() => {});
      }
      return this.downloadInternal(path, opts, true);
    }

    if (opts?.expectStatus !== undefined && res.status !== opts.expectStatus) {
      const expectedMessage = `Expected status ${opts.expectStatus} but got ${res.status}`;
      if (res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new ApiError(res.status, null, expectedMessage);
      }
      const parsed = await parseResponseBody(res);
      throw new ApiError(res.status, parsed, expectedMessage);
    }

    if (!res.ok && opts?.expectStatus !== res.status) {
      const parsed = await parseResponseBody(res);
      throw new ApiError(res.status, parsed, res.statusText);
    }

    const arrayBuf = await res.arrayBuffer();
    return {
      status: res.status,
      headers: res.headers,
      buffer: Buffer.from(arrayBuf),
    };
  }
}

export async function expectApiError(
  promise: Promise<unknown>,
  expectedStatus: number,
  messagePattern?: string | RegExp,
): Promise<ApiError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }

  if (!(caught instanceof ApiError)) {
    throw new Error(
      `Expected ApiError(${expectedStatus}), but ${
        caught === undefined
          ? 'promise resolved'
          : `threw ${String(caught)}`
      }`,
    );
  }

  if (caught.status !== expectedStatus) {
    throw new Error(
      `Expected HTTP ${expectedStatus}, got HTTP ${caught.status}: ${caught.message}`,
    );
  }

  if (
    typeof caught.body !== 'object' ||
    caught.body === null ||
    typeof (caught.body as { statusCode?: unknown }).statusCode !== 'number' ||
    typeof (caught.body as { message?: unknown }).message !== 'string'
  ) {
    throw new Error(
      `Expected { statusCode: number, message: string } body, got: ${JSON.stringify(
        caught.body,
      )}`,
    );
  }

  const body = caught.body as { statusCode: number; message: string };
  if (body.statusCode !== expectedStatus) {
    throw new Error(
      `Expected body.statusCode ${expectedStatus}, got ${body.statusCode}`,
    );
  }

  if (typeof messagePattern === 'string' && !body.message.includes(messagePattern)) {
    throw new Error(
      `Expected error message to include "${messagePattern}", got "${body.message}"`,
    );
  }
  if (messagePattern instanceof RegExp && !messagePattern.test(body.message)) {
    throw new Error(
      `Expected error message to match ${messagePattern}, got "${body.message}"`,
    );
  }

  return caught;
}
