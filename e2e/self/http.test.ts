import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, ApiError, expectApiError } from '../src/http.js';

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  const json = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(json),
  });
  res.end(json);
}

describe('self: ApiClient & ApiError against ephemeral HTTP server', () => {
  let server: http.Server;
  let baseUrl = '';
  let rootUrl = '';

  let refreshCallCount = 0;
  let activeAccessToken = 'access-v1';
  let activeRefreshToken = 'refresh-v1';
  let failRefresh = false;
  let refreshDelayMs = 0;

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = req.method ?? 'GET';

      if (method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('Hello World!');
        return;
      }

      if (method === 'POST' && url.pathname === '/api/auth/login') {
        const raw = (await readBody(req)).toString('utf8');
        const body = JSON.parse(raw) as { studentNo: string; password: string };
        if (body.studentNo !== 'alice' || body.password !== 'Pass1234') {
          sendJson(res, 401, { statusCode: 401, message: '学号或密码错误' });
          return;
        }
        activeAccessToken = 'access-v1';
        activeRefreshToken = 'refresh-v1';
        sendJson(res, 200, {
          accessToken: activeAccessToken,
          refreshToken: activeRefreshToken,
          user: {
            id: 'u-1',
            username: 'alice',
            email: 'alice@e2e.local',
            studentNo: 'E2E001',
            status: 'active',
            phone: null,
            office: null,
            advisor: null,
            researchInterest: null,
            department: null,
            roles: [{ code: 'user', name: '普通用户' }],
            permissions: ['project.create'],
          },
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/auth/me') {
        if (req.headers.authorization !== `Bearer ${activeAccessToken}`) {
          sendJson(res, 401, { statusCode: 401, message: 'Unauthorized' });
          return;
        }
        sendJson(res, 200, { id: 'u-1', username: 'alice' });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/auth/refresh') {
        refreshCallCount += 1;
        const raw = (await readBody(req)).toString('utf8');
        const body = JSON.parse(raw) as { refreshToken: string };
        if (refreshDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, refreshDelayMs));
        }
        if (failRefresh || body.refreshToken !== activeRefreshToken) {
          sendJson(res, 401, {
            statusCode: 401,
            message: '登录已过期，请重新登录',
          });
          return;
        }
        activeAccessToken = `access-v${refreshCallCount + 1}`;
        activeRefreshToken = `refresh-v${refreshCallCount + 1}`;
        sendJson(res, 200, {
          accessToken: activeAccessToken,
          refreshToken: activeRefreshToken,
          user: { id: 'u-1', username: 'alice' },
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/auth/logout') {
        const raw = (await readBody(req)).toString('utf8');
        const body = JSON.parse(raw) as { refreshToken: string };
        if (body.refreshToken === activeRefreshToken) {
          activeRefreshToken = 'revoked';
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/protected') {
        if (req.headers.authorization !== `Bearer ${activeAccessToken}`) {
          const delayMs = Number(url.searchParams.get('delay401Ms') ?? '0');
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
          sendJson(res, 401, { statusCode: 401, message: 'Unauthorized' });
          return;
        }
        sendJson(res, 200, { ok: true, token: activeAccessToken });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/protected-bin') {
        if (req.headers.authorization !== `Bearer ${activeAccessToken}`) {
          const delayMs = Number(url.searchParams.get('delay401Ms') ?? '0');
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
          sendJson(res, 401, { statusCode: 401, message: 'Unauthorized' });
          return;
        }
        const payload = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': payload.length,
        });
        res.end(payload);
        return;
      }

      if (
        (method === 'POST' || method === 'PATCH' || method === 'DELETE') &&
        url.pathname === '/api/echo'
      ) {
        const raw = (await readBody(req)).toString('utf8');
        const body = raw ? (JSON.parse(raw) as unknown) : null;
        if (method === 'POST' && (body as { bad?: boolean } | null)?.bad) {
          sendJson(res, 400, {
            statusCode: 400,
            message: 'property bad should not exist',
          });
          return;
        }
        sendJson(res, method === 'POST' ? 201 : 200, {
          method,
          contentType: req.headers['content-type'] ?? null,
          body,
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/upload') {
        const buf = await readBody(req);
        sendJson(res, 201, {
          contentType: req.headers['content-type'] ?? '',
          rawText: buf.toString('utf8'),
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/download') {
        const payload = Buffer.from([0x00, 0x01, 0x7f, 0xff, 0x41, 0x42]);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="sample.bin"',
          'content-length': payload.length,
        });
        res.end(payload);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/binary') {
        const payload = Buffer.from([
          0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0xed, 0xa0, 0x80,
        ]);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': payload.length,
        });
        res.end(payload);
        return;
      }

      sendJson(res, 404, { statusCode: 404, message: 'Not Found' });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    rootUrl = `http://127.0.0.1:${addr.port}`;
    baseUrl = `${rootUrl}/api`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('login stores tokens, me sends Bearer header, and logout clears local tokens', async () => {
    const client = new ApiClient(baseUrl);
    const auth = await client.login('alice', 'Pass1234');
    expect(auth.accessToken).toBe('access-v1');
    expect(client.getTokens()).toEqual({
      accessToken: 'access-v1',
      refreshToken: 'refresh-v1',
    });

    const me = await client.me();
    expect(me).toEqual({ id: 'u-1', username: 'alice' });

    const loggedOut = await client.logout();
    expect(loggedOut).toEqual({ ok: true });
    expect(client.getTokens()).toEqual({
      accessToken: null,
      refreshToken: null,
    });
  });

  it('post/patch/delete transmit JSON bodies and support expectStatus', async () => {
    const client = new ApiClient(baseUrl);
    const created = await client.post<{
      method: string;
      contentType: string;
      body: { name: string };
    }>('/echo', { name: 'alpha' }, { expectStatus: 201 });
    expect(created.method).toBe('POST');
    expect(created.contentType).toContain('application/json');
    expect(created.body).toEqual({ name: 'alpha' });

    const patched = await client.patch<{ method: string; body: { n: number } }>(
      '/echo',
      { n: 2 },
    );
    expect(patched.method).toBe('PATCH');
    expect(patched.body).toEqual({ n: 2 });

    const deleted = await client.delete<{ method: string }>('/echo');
    expect(deleted.method).toBe('DELETE');
  });

  it('throws ApiError with parsed { statusCode, message } and expectApiError validates it', async () => {
    const client = new ApiClient(baseUrl);
    const err = await expectApiError(
      client.post('/echo', { bad: true }),
      400,
      'should not exist',
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.statusCode).toBe(400);
  });

  it('coalesces fast-refresh staggered 401 responses into a single refresh and retries once', async () => {
    const client = new ApiClient(baseUrl);
    await client.login('alice', 'Pass1234');

    const beforeCount = refreshCallCount;
    // Simulate expired access token while valid refresh token is held;
    // /api/auth/refresh has zero delay and one 401 is deliberately staggered
    // past the first refresh completion so refreshInFlight is already null.
    client.setTokens({ accessToken: 'expired-token' });

    const [r1, r2, r3, dl] = await Promise.all([
      client.get<{ ok: boolean; token: string }>('/protected'),
      client.get<{ ok: boolean; token: string }>('/protected'),
      client.get<{ ok: boolean; token: string }>('/protected?delay401Ms=25'),
      client.download('/protected-bin?delay401Ms=25'),
    ]);

    expect(refreshCallCount - beforeCount).toBe(1);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);
    expect(r1.token).toBe(r2.token);
    expect(r1.token).toBe(r3.token);
    expect(dl.status).toBe(200);
    expect(dl.buffer).toEqual(Buffer.from([0xde, 0xad, 0xbe, 0xef]));
    expect(client.getTokens().accessToken).toBe(r1.token);
  });

  it('coalesces overlapping in-flight 401 responses on refreshInFlight into a single refresh', async () => {
    const client = new ApiClient(baseUrl);
    await client.login('alice', 'Pass1234');

    const beforeCount = refreshCallCount;
    client.setTokens({ accessToken: 'expired-token' });

    refreshDelayMs = 25;
    try {
      const [r1, r2, dl] = await Promise.all([
        client.get<{ ok: boolean; token: string }>('/protected'),
        client.get<{ ok: boolean; token: string }>('/protected'),
        client.download('/protected-bin'),
      ]);

      expect(refreshCallCount - beforeCount).toBe(1);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      expect(r1.token).toBe(r2.token);
      expect(dl.status).toBe(200);
      expect(dl.buffer).toEqual(Buffer.from([0xde, 0xad, 0xbe, 0xef]));
      expect(client.getTokens().accessToken).toBe(r1.token);
    } finally {
      refreshDelayMs = 0;
    }
  });

  it('skips auto-refresh on 401 when caller supplies an explicit Authorization header', async () => {
    const client = new ApiClient(baseUrl);
    await client.login('alice', 'Pass1234');
    const tokensBefore = client.getTokens();
    const beforeCount = refreshCallCount;

    await expectApiError(
      client.get('/protected', {
        headers: { Authorization: 'Bearer custom-wrong-token' },
      }),
      401,
      'Unauthorized',
    );
    await expectApiError(
      client.get('/protected', {
        headers: { authorization: 'Bearer custom-lower-token' },
      }),
      401,
      'Unauthorized',
    );
    await expectApiError(
      client.download('/protected-bin', {
        headers: { AUTHORIZATION: 'Bearer custom-upper-token' },
      }),
      401,
      'Unauthorized',
    );

    expect(refreshCallCount).toBe(beforeCount);
    expect(client.getTokens()).toEqual(tokensBefore);

    // Client's own valid token still works afterwards
    const ok = await client.get<{ ok: boolean; token: string }>('/protected');
    expect(ok.ok).toBe(true);
    expect(ok.token).toBe(tokensBefore.accessToken);
  });

  it('clears tokens and propagates 401 when refresh fails, and skips refresh on /auth/login', async () => {
    const client = new ApiClient(baseUrl);
    await client.login('alice', 'Pass1234');

    const beforeCount = refreshCallCount;
    await expectApiError(
      client.login('alice', 'WrongPassword'),
      401,
      '学号或密码错误',
    );
    expect(refreshCallCount).toBe(beforeCount);

    failRefresh = true;
    try {
      client.setTokens({ accessToken: 'expired-token' });
      await expectApiError(client.get('/protected'), 401, '登录已过期');
      expect(client.getTokens()).toEqual({
        accessToken: null,
        refreshToken: null,
      });
    } finally {
      failRefresh = false;
    }
  });

  it('upload transmits multipart/form-data fields and file bytes without manual Content-Type', async () => {
    const client = new ApiClient(baseUrl);
    const fd = new FormData();
    fd.append('entityType', 'task');
    fd.append('entityId', 'task-123');
    fd.append(
      'file',
      new Blob(['hello attachment bytes'], { type: 'text/plain' }),
      'note.txt',
    );

    const res = await client.upload<{ contentType: string; rawText: string }>(
      '/upload',
      fd,
    );
    expect(res.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(res.rawText).toContain('task-123');
    expect(res.rawText).toContain('note.txt');
    expect(res.rawText).toContain('hello attachment bytes');
  });

  it('download returns exact binary Buffer + headers and rawFetch resolves absolute URLs', async () => {
    const client = new ApiClient(baseUrl);
    const dl = await client.download('/download');
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain('sample.bin');
    expect(dl.buffer).toEqual(Buffer.from([0x00, 0x01, 0x7f, 0xff, 0x41, 0x42]));

    const rootRes = await client.rawFetch(`${rootUrl}/`, { token: null });
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toBe('Hello World!');
  });

  it('download with mismatched expectStatus on 200 binary response throws ApiError without decoding binary bytes', async () => {
    const client = new ApiClient(baseUrl);
    let caught: unknown;
    try {
      await client.download('/binary', { expectStatus: 201 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(200);
    expect(apiErr.statusCode).toBe(200);
    expect(apiErr.body).toBeNull();
    expect(apiErr.message).toContain('Expected status 201 but got 200');
  });
});
