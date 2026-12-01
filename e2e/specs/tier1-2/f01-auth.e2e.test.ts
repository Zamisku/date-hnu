import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { E2E_CONFIG } from '../../src/config.js';
import type { AuthResponse, PublicUser } from '../../src/contracts.js';
import {
  CleanupRegistry,
  defaultPassword,
  uniqueEmail,
  uniqueStudentNo,
  uniqueUsername,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F1: Auth, JWT & Token Rotation', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  async function registerDisposable(prefix = 'f01') {
    const client = adminClient.fork();
    const username = uniqueUsername(prefix);
    const email = uniqueEmail(prefix);
    const studentNo = uniqueStudentNo();
    const password = defaultPassword();
    const auth = await client.register({
      username,
      email,
      studentNo,
      password,
    });
    cleanup.registerUserDisable(adminClient, auth.user.id);
    return { client, auth, username, email, studentNo, password };
  }

  describe('[Tier 1][F1] Happy Paths', () => {
    it('POST /auth/login authenticates seeded admin and returns roles + 9 permissions', async () => {
      const client = adminClient.fork();
      const auth = await client.login(
        E2E_CONFIG.adminUsername,
        E2E_CONFIG.adminPassword,
      );

      expect(auth.accessToken).toBeTruthy();
      expect(auth.refreshToken).toBeTruthy();
      expect(auth.user.username).toBe(E2E_CONFIG.adminUsername);
      expect(auth.user.status).toBe('active');
      expect(auth.user.roles.map((r) => r.code)).toContain('admin');
      expect(auth.user.permissions).toEqual(
        expect.arrayContaining([
          'user.manage',
          'role.manage',
          'project.create',
          'project.view_all',
          'audit.view',
          'announcement.publish',
          'approval.review',
          'approval.submit',
          'report.submit',
        ]),
      );
    });

    it('POST /auth/register creates active user with default user role and issues tokens', async () => {
      const { auth, username, email, studentNo } = await registerDisposable('reg');

      expect(auth.accessToken).toBeTruthy();
      expect(auth.refreshToken).toBeTruthy();
      expect(auth.user.username).toBe(username);
      expect(auth.user.email).toBe(email);
      expect(auth.user.studentNo).toBe(studentNo);
      expect(auth.user.status).toBe('active');
      expect(auth.user.roles.map((r) => r.code)).toEqual(['user']);
      expect(auth.user.permissions).toEqual(['project.create']);
    });

    it('GET /auth/me returns PublicUser matching authenticated account', async () => {
      const { client, auth, username, studentNo } = await registerDisposable('me');
      const me = await client.me();

      expect(me.id).toBe(auth.user.id);
      expect(me.username).toBe(username);
      expect(me.studentNo).toBe(studentNo);
      expect(me.roles.map((r) => r.code)).toEqual(['user']);
      expect(me.permissions).toEqual(['project.create']);
    });

    it('POST /auth/refresh rotates refreshToken and issues working new accessToken', async () => {
      const { client, auth } = await registerDisposable('rot');
      const oldRefresh = auth.refreshToken;

      const rotated = await client.refresh();
      expect(rotated.accessToken).toBeTruthy();
      expect(rotated.refreshToken).toBeTruthy();
      expect(rotated.refreshToken).not.toBe(oldRefresh);
      expect(rotated.user.id).toBe(auth.user.id);

      const me = await client.me();
      expect(me.id).toBe(auth.user.id);
    });

    it('POST /auth/logout returns { ok: true } and revokes refresh token', async () => {
      const { client, auth } = await registerDisposable('out');
      const oldRefresh = auth.refreshToken;

      const res = await client.logout();
      expect(res).toEqual({ ok: true });
      expect(client.getTokens()).toEqual({
        accessToken: null,
        refreshToken: null,
      });

      await expectApiError(
        client.post<AuthResponse>(
          '/auth/refresh',
          { refreshToken: oldRefresh },
          { autoRefresh: false },
        ),
        401,
      );
    });

    it('POST /auth/change-password revokes prior refresh tokens, rejects old password, and accepts new password', async () => {
      const { client, auth, username, password } = await registerDisposable('pwd');
      const oldRefresh = auth.refreshToken;
      const newPassword = `${password}Z9`;

      const changed = await client.post<{ ok: true }>('/auth/change-password', {
        oldPassword: password,
        newPassword,
      });
      expect(changed).toEqual({ ok: true });

      await expectApiError(
        client.fork().post('/auth/refresh', { refreshToken: oldRefresh }),
        401,
      );
      await expectApiError(client.fork().login(username, password), 401);

      const relogin = await client.fork().login(username, newPassword);
      expect(relogin.user.id).toBe(auth.user.id);
    });

    it('ApiClient auto-refreshes once on 401 when holding a valid refreshToken', async () => {
      const { client, auth } = await registerDisposable('auto');
      const initialRefresh = auth.refreshToken;

      client.setTokens({ accessToken: 'invalid.jwt.token' });
      const me = await client.me();

      expect(me.id).toBe(auth.user.id);
      expect(client.getTokens().refreshToken).not.toBe(initialRefresh);
    });
  });

  describe('[Tier 2][F1] Boundary, Invalid Input & Auth Rejection', () => {
    it('POST /auth/login rejects wrong password (401), empty username (401), and empty password (400)', async () => {
      const { username } = await registerDisposable('badlogin');
      const anon = adminClient.fork();

      await expectApiError(
        anon.login(username, 'WrongPass999'),
        401,
        '用户名或密码错误',
      );
      await expectApiError(
        anon.login('', defaultPassword()),
        401,
        '用户名或密码错误',
      );
      await expectApiError(
        anon.post('/auth/login', { username, password: '' }),
        400,
      );
    });

    it('POST /auth/register validates studentNo, username, email, and password rules (400)', async () => {
      const anon = adminClient.fork();

      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('sno1'),
          email: uniqueEmail('sno1'),
          studentNo: 'BAD_1',
          password: defaultPassword(),
        }),
        400,
      );
      await expectApiError(
        anon.post('/auth/register', {
          username: 'ab',
          email: uniqueEmail('usr1'),
          studentNo: uniqueStudentNo(),
          password: defaultPassword(),
        }),
        400,
      );
      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('eml1'),
          email: 'not-an-email',
          studentNo: uniqueStudentNo(),
          password: defaultPassword(),
        }),
        400,
      );
      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('pw1'),
          email: uniqueEmail('pw1'),
          studentNo: uniqueStudentNo(),
          password: 'abcdefgh',
        }),
        400,
      );
    });

    it('POST /auth/register rejects duplicate username, email, and studentNo with 409', async () => {
      const { username, email, studentNo } = await registerDisposable('dup');
      const anon = adminClient.fork();

      await expectApiError(
        anon.post('/auth/register', {
          username,
          email: uniqueEmail('d1'),
          studentNo: uniqueStudentNo(),
          password: defaultPassword(),
        }),
        409,
      );
      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('d2'),
          email,
          studentNo: uniqueStudentNo(),
          password: defaultPassword(),
        }),
        409,
      );
      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('d3'),
          email: uniqueEmail('d3'),
          studentNo,
          password: defaultPassword(),
        }),
        409,
      );
    });

    it('POST /auth/register rejects non-whitelisted properties like roleCodes (400)', async () => {
      const anon = adminClient.fork();
      await expectApiError(
        anon.post('/auth/register', {
          username: uniqueUsername('ext'),
          email: uniqueEmail('ext'),
          studentNo: uniqueStudentNo(),
          password: defaultPassword(),
          roleCodes: ['admin'],
        }),
        400,
      );
    });

    it('POST /auth/refresh rejects replay of an already-rotated refresh token (401)', async () => {
      const { client, auth } = await registerDisposable('replay');
      const staleRefresh = auth.refreshToken;

      await client.refresh();

      await expectApiError(
        adminClient
          .fork()
          .post('/auth/refresh', { refreshToken: staleRefresh }),
        401,
        '登录已过期',
      );
    });

    it('disabling a user immediately invalidates active accessToken (401) and blocks login (401)', async () => {
      const { client, auth, username, password } = await registerDisposable('dis');

      await adminClient.patch(`/users/${auth.user.id}`, { status: 'disabled' });

      await expectApiError(
        client.get<PublicUser>('/auth/me', { autoRefresh: false }),
        401,
        '账号不可用',
      );
      await expectApiError(
        adminClient.fork().login(username, password),
        401,
        '账号已停用',
      );
    });

    it('POST /auth/change-password rejects wrong oldPassword (401) and unauthenticated /auth/me returns 401', async () => {
      const { client } = await registerDisposable('cpbad');

      await expectApiError(
        client.post('/auth/change-password', {
          oldPassword: 'WrongOldPassword1',
          newPassword: defaultPassword(),
        }),
        401,
        '原密码不正确',
      );

      const anon = adminClient.fork();
      await expectApiError(
        anon.get(`/auth/me?nonce=${crypto.randomUUID()}`),
        401,
      );
    });
  });
});
