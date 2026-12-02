import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  DepartmentView,
  RoleDetail,
  UserPickerItem,
  UserView,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  createUserWithRoles,
  defaultPassword,
  uniqueEmail,
  uniqueLabel,
  uniqueUsername,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F2: Users, Roles & RBAC Matrix', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;
  let users: BootstrappedUsers;

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  describe('[Tier 1][F2] Happy Paths', () => {
    it('GET /roles returns all 5 seeded roles with expected permission counts', async () => {
      const roles = await users.user.client.get<RoleDetail[]>('/roles');
      const byCode = new Map(roles.map((r) => [r.code, r]));

      expect(byCode.get('admin')?.permissions.length).toBe(9);
      expect(byCode.get('lab_admin')?.permissions.length).toBe(8);
      expect(byCode.get('teacher')?.permissions.length).toBe(6);
      expect(byCode.get('lab_member')?.permissions.length).toBe(3);
      expect(byCode.get('user')?.permissions.length).toBe(1);
    });

    it('POST /users creates a user with explicit roleCodes and departmentId (201)', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-f02'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      const username = uniqueUsername('crt');
      const email = uniqueEmail('crt');
      const created = await users.labAdmin.client.post<UserView>(
        '/users',
        {
          username,
          email,
          password: defaultPassword(),
          roleCodes: ['lab_member'],
          departmentId: dept.id,
        },
        { expectStatus: 201 },
      );
      cleanup.registerUserDisable(adminClient, created.id);
      cleanup.registerUnassignDepartment(adminClient, created.id);

      expect(created.username).toBe(username);
      expect(created.email).toBe(email);
      expect(created.status).toBe('active');
      expect(created.department?.id).toBe(dept.id);
      expect(created.roles.map((r) => r.code)).toEqual(['lab_member']);
    });

    it('GET /users lists accounts for user.manage and GET /users/picker searches active users without exposing roles', async () => {
      const target = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'pick',
      });

      const list = await adminClient.get<UserView[]>('/users');
      expect(list.some((u) => u.id === target.user.id)).toBe(true);

      const picked = await users.user.client.get<UserPickerItem[]>(
        `/users/picker?q=${encodeURIComponent(target.user.username)}`,
      );
      const match = picked.find((p) => p.id === target.user.id);
      expect(match).toBeDefined();
      expect(match?.email).toBe(target.user.email);
      expect('roles' in (match ?? {})).toBe(false);
    });

    it('PATCH /users/me updates profile fields and GET /auth/me reflects them', async () => {
      const phone = '13800138000';
      const office = 'Lab-302';
      const advisor = 'Prof. Wang';
      const researchInterest = 'Distributed Systems';

      const updated = await users.labMember.client.patch('/users/me', {
        phone,
        office,
        advisor,
        researchInterest,
      });
      expect(updated).toMatchObject({
        id: users.labMember.user.id,
        phone,
        office,
        advisor,
        researchInterest,
      });

      const me = await users.labMember.client.me();
      expect(me.phone).toBe(phone);
      expect(me.office).toBe(office);
      expect(me.advisor).toBe(advisor);
      expect(me.researchInterest).toBe(researchInterest);
    });

    it('PATCH /users/:id/roles replaces roles, grants role-gated access, and writes user.roles audit log', async () => {
      const target = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'prom',
      });

      await expectApiError(
        target.client.post('/announcements', {
          title: uniqueLabel('blocked-ann'),
        }),
        403,
      );

      const updated = await users.labAdmin.client.patch<UserView>(
        `/users/${target.user.id}/roles`,
        { roleCodes: ['teacher'] },
      );
      expect(updated.roles.map((r) => r.code)).toEqual(['teacher']);

      const ann = await target.client.post<{ id: string }>('/announcements', {
        title: uniqueLabel('promoted-ann'),
      });
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'user.roles' && l.entityId === target.user.id,
        ),
      ).toBe(true);
    });

    it('POST /users/:id/reset-password returns 201 { ok: true }, revokes refresh tokens, and enables new password login', async () => {
      const target = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'rst',
      });
      const oldRefresh = target.auth.refreshToken;
      const newPassword = 'ResetPass999';

      const res = await users.labAdmin.client.post<{ ok: true }>(
        `/users/${target.user.id}/reset-password`,
        { password: newPassword },
        { expectStatus: 201 },
      );
      expect(res).toEqual({ ok: true });

      await expectApiError(
        adminClient
          .fork()
          .post('/auth/refresh', { refreshToken: oldRefresh }),
        401,
      );

      const relogin = await adminClient
        .fork()
        .login(target.user.studentNo ?? target.user.username, newPassword);
      expect(relogin.user.id).toBe(target.user.id);
    });

    it('DELETE /users/:id soft-disables user (returning UserView), hides from picker, logs user.status, and PATCH active restores login', async () => {
      const target = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'soft',
      });

      const disabled = await adminClient.delete<UserView>(
        `/users/${target.user.id}`,
      );
      expect(disabled.id).toBe(target.user.id);
      expect(disabled.status).toBe('disabled');

      const picked = await users.user.client.get<UserPickerItem[]>(
        `/users/picker?q=${encodeURIComponent(target.user.username)}`,
      );
      expect(picked.some((p) => p.id === target.user.id)).toBe(false);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'user.status' && l.entityId === target.user.id,
        ),
      ).toBe(true);

      const reenabled = await adminClient.patch<UserView>(
        `/users/${target.user.id}`,
        { status: 'active' },
      );
      expect(reenabled.status).toBe('active');

      const loginAgain = await adminClient
        .fork()
        .login(target.user.studentNo ?? target.user.username, target.password);
      expect(loginAgain.user.id).toBe(target.user.id);
    });
  });

  describe('[Tier 2][F2] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('enforces RBAC permissions: user and teacher get 403 on user/role admin routes; lab_admin gets 403 on audit-logs', async () => {
      const targetId = users.labMember.user.id;

      for (const actor of [users.user.client, users.teacher.client]) {
        await expectApiError(actor.get('/users'), 403);
        await expectApiError(
          actor.post('/users', {
            username: uniqueUsername('forb'),
            email: uniqueEmail('forb'),
            password: defaultPassword(),
          }),
          403,
        );
        await expectApiError(
          actor.patch(`/users/${targetId}`, { status: 'disabled' }),
          403,
        );
        await expectApiError(actor.delete(`/users/${targetId}`), 403);
        await expectApiError(
          actor.post(`/users/${targetId}/reset-password`, {
            password: defaultPassword(),
          }),
          403,
        );
        await expectApiError(
          actor.patch(`/users/${targetId}/roles`, { roleCodes: ['user'] }),
          403,
        );
      }

      const labUsers = await users.labAdmin.client.get<UserView[]>('/users');
      expect(Array.isArray(labUsers)).toBe(true);
      await expectApiError(users.labAdmin.client.get('/audit-logs'), 403);
    });

    it('POST /users rejects studentNo (forbidNonWhitelisted), unknown roleCodes, and empty roleCodes (400)', async () => {
      await expectApiError(
        adminClient.post('/users', {
          username: uniqueUsername('sno'),
          email: uniqueEmail('sno'),
          password: defaultPassword(),
          studentNo: 'S12345',
        }),
        400,
      );
      await expectApiError(
        adminClient.post('/users', {
          username: uniqueUsername('unkr'),
          email: uniqueEmail('unkr'),
          password: defaultPassword(),
          roleCodes: ['member'],
        }),
        400,
      );
      await expectApiError(
        adminClient.post('/users', {
          username: uniqueUsername('empr'),
          email: uniqueEmail('empr'),
          password: defaultPassword(),
          roleCodes: [],
        }),
        400,
      );
    });

    it('POST /users and PATCH /users/:id reject duplicate username or email with 409', async () => {
      const u1 = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'dup1',
      });
      const u2 = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'dup2',
      });

      await expectApiError(
        adminClient.post('/users', {
          username: u1.user.username,
          email: uniqueEmail('newmail'),
          password: defaultPassword(),
        }),
        409,
      );
      await expectApiError(
        adminClient.post('/users', {
          username: uniqueUsername('newusr'),
          email: u1.user.email,
          password: defaultPassword(),
        }),
        409,
      );
      await expectApiError(
        adminClient.patch(`/users/${u2.user.id}`, { email: u1.user.email }),
        409,
      );
    });

    it('self-protection blocks disabling self or removing own admin role (400)', async () => {
      const tempAdmin = await createUserWithRoles(
        adminClient,
        ['admin'],
        cleanup,
        { usernamePrefix: 'tadm' },
      );

      await expectApiError(
        tempAdmin.client.patch(`/users/${tempAdmin.user.id}`, {
          status: 'disabled',
        }),
        400,
        '不能停用自己的账号',
      );
      await expectApiError(
        tempAdmin.client.delete(`/users/${tempAdmin.user.id}`),
        400,
        '不能停用自己的账号',
      );
      await expectApiError(
        tempAdmin.client.patch(`/users/${tempAdmin.user.id}/roles`, {
          roleCodes: ['teacher'],
        }),
        400,
        '不能移除自己的超级管理员角色',
      );
    });

    it('PATCH /users/:id/roles rejects empty array, duplicate codes, and unknown role codes (400)', async () => {
      const targetId = users.user.user.id;
      await expectApiError(
        adminClient.patch(`/users/${targetId}/roles`, { roleCodes: [] }),
        400,
      );
      await expectApiError(
        adminClient.patch(`/users/${targetId}/roles`, {
          roleCodes: ['user', 'user'],
        }),
        400,
      );
      await expectApiError(
        adminClient.patch(`/users/${targetId}/roles`, {
          roleCodes: ['ghost_role'],
        }),
        400,
      );
    });

    it('PATCH /users/me enforces field length limits and forbids unknown fields (400)', async () => {
      await expectApiError(
        users.user.client.patch('/users/me', { phone: '1'.repeat(21) }),
        400,
      );
      await expectApiError(
        users.user.client.patch('/users/me', {
          researchInterest: 'x'.repeat(201),
        }),
        400,
      );
      await expectApiError(
        users.user.client.patch('/users/me', { username: 'hacked_name' }),
        400,
      );
    });

    it('rejects non-UUID :id with 400 and missing UUID with 404', async () => {
      const missingId = crypto.randomUUID();

      await expectApiError(
        adminClient.patch('/users/not-a-uuid', { status: 'disabled' }),
        400,
      );
      await expectApiError(
        adminClient.patch('/users/not-a-uuid/roles', { roleCodes: ['user'] }),
        400,
      );
      await expectApiError(
        adminClient.patch(`/users/${missingId}`, { status: 'disabled' }),
        404,
      );
      await expectApiError(
        adminClient.patch(`/users/${missingId}/roles`, { roleCodes: ['user'] }),
        404,
      );
      await expectApiError(
        adminClient.post(`/users/${missingId}/reset-password`, {
          password: defaultPassword(),
        }),
        404,
      );
    });

    it('POST /users/:id/reset-password rejects weak password (400)', async () => {
      await expectApiError(
        adminClient.post(`/users/${users.user.user.id}/reset-password`, {
          password: 'short',
        }),
        400,
      );
    });
  });
});
