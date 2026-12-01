import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  DepartmentView,
  DirectoryUser,
  UserView,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  RUN_ID,
  bootstrapUsers,
  createUserWithRoles,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F3: Departments & Staff Directory', () => {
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

  describe('[Tier 1][F3] Happy Paths', () => {
    it('GET /departments includes seeded 默认部门 with user count and ascending name order', async () => {
      const deptB = await adminClient.post<DepartmentView>(
        '/departments',
        { name: `b_${RUN_ID}_dept` },
        { expectStatus: 201 },
      );
      cleanup.registerDepartmentDelete(adminClient, deptB.id);

      const deptA = await adminClient.post<DepartmentView>(
        '/departments',
        { name: `a_${RUN_ID}_dept` },
        { expectStatus: 201 },
      );
      cleanup.registerDepartmentDelete(adminClient, deptA.id);

      const list = await users.user.client.get<DepartmentView[]>('/departments');
      expect(list.length).toBeGreaterThanOrEqual(3);

      const defaultDept = list.find((d) => d.name === '默认部门');
      expect(defaultDept).toBeDefined();
      expect(defaultDept?._count?.users).toBeGreaterThanOrEqual(1);

      const aIdx = list.findIndex((d) => d.id === deptA.id);
      const bIdx = list.findIndex((d) => d.id === deptB.id);
      expect(aIdx).toBeGreaterThanOrEqual(0);
      expect(bIdx).toBeGreaterThanOrEqual(0);
      expect(aIdx).toBeLessThan(bIdx);
    });

    it('POST /departments creates parent and nested child department with parentId (201)', async () => {
      const parentName = uniqueLabel('dept-parent');
      const childName = uniqueLabel('dept-child');

      const parent = await users.labAdmin.client.post<DepartmentView>(
        '/departments',
        { name: parentName },
        { expectStatus: 201 },
      );
      cleanup.registerDepartmentDelete(adminClient, parent.id);

      const child = await users.labAdmin.client.post<DepartmentView>(
        '/departments',
        { name: childName, parentId: parent.id },
        { expectStatus: 201 },
      );
      cleanup.registerDepartmentDelete(adminClient, child.id);

      expect(parent.parentId).toBeNull();
      expect(child.parentId).toBe(parent.id);

      const list = await users.user.client.get<DepartmentView[]>('/departments');
      expect(list.some((d) => d.id === parent.id)).toBe(true);
      expect(list.some((d) => d.id === child.id && d.parentId === parent.id)).toBe(
        true,
      );
    });

    it('assigning user to department increments _count.users and surfaces department in GET /directory', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-assign'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      const member = await createUserWithRoles(
        adminClient,
        ['lab_member'],
        cleanup,
        { usernamePrefix: 'dmem', departmentId: dept.id },
      );

      const depts = await adminClient.get<DepartmentView[]>('/departments');
      const foundDept = depts.find((d) => d.id === dept.id);
      expect(foundDept?._count?.users).toBe(1);

      const directory =
        await users.user.client.get<DirectoryUser[]>('/directory');
      const dirEntry = directory.find((u) => u.id === member.user.id);
      expect(dirEntry).toBeDefined();
      expect(dirEntry?.department).toEqual({ id: dept.id, name: dept.name });
    });

    it('PATCH /users/:id { departmentId: null } unassigns user and allows DELETE /departments/:id', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-unassign'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      const member = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'unass',
        departmentId: dept.id,
      });

      const updated = await adminClient.patch<UserView>(
        `/users/${member.user.id}`,
        { departmentId: null },
      );
      expect(updated.department).toBeNull();

      const directory =
        await users.user.client.get<DirectoryUser[]>('/directory');
      const dirEntry = directory.find((u) => u.id === member.user.id);
      expect(dirEntry?.department).toBeNull();

      const delRes = await users.labAdmin.client.delete<{ ok: true }>(
        `/departments/${dept.id}`,
      );
      expect(delRes).toEqual({ ok: true });
    });

    it('GET /directory returns active users with profile fields and omits roles/passwordHash', async () => {
      await users.labMember.client.patch('/users/me', {
        phone: '13900001111',
        office: 'Room-404',
        advisor: 'Prof. Li',
        researchInterest: 'Formal Methods',
      });

      const directory =
        await users.user.client.get<DirectoryUser[]>('/directory');
      expect(directory.length).toBeGreaterThanOrEqual(4);

      const me = directory.find((d) => d.id === users.labMember.user.id);
      expect(me).toMatchObject({
        id: users.labMember.user.id,
        username: users.labMember.user.username,
        email: users.labMember.user.email,
        studentNo: users.labMember.user.studentNo,
        phone: '13900001111',
        office: 'Room-404',
        advisor: 'Prof. Li',
        researchInterest: 'Formal Methods',
      });
      expect('roles' in (me ?? {})).toBe(false);
      expect('passwordHash' in (me ?? {})).toBe(false);
    });

    it('POST /departments records a department.create entry in GET /audit-logs', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-audit'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'department.create' && l.entityId === dept.id,
        ),
      ).toBe(true);
    });
  });

  describe('[Tier 2][F3] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('POST and DELETE /departments return 403 for teacher, lab_member, and user', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-rbac'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      for (const actor of [
        users.teacher.client,
        users.labMember.client,
        users.user.client,
      ]) {
        await expectApiError(
          actor.post('/departments', { name: uniqueLabel('denied') }),
          403,
        );
        await expectApiError(actor.delete(`/departments/${dept.id}`), 403);
      }
    });

    it('POST /departments rejects duplicate name with 400 (已有同名部门)', async () => {
      const name = uniqueLabel('dept-dup');
      const created = await adminClient.post<DepartmentView>('/departments', {
        name,
      });
      cleanup.registerDepartmentDelete(adminClient, created.id);

      await expectApiError(
        adminClient.post('/departments', { name }),
        400,
        '已有同名部门',
      );
    });

    it('POST /departments rejects nonexistent parentId (404), bad UUID parentId (400), empty name (400), and name > 50 chars (400)', async () => {
      await expectApiError(
        adminClient.post('/departments', {
          name: uniqueLabel('bad-parent'),
          parentId: crypto.randomUUID(),
        }),
        404,
      );
      await expectApiError(
        adminClient.post('/departments', {
          name: uniqueLabel('bad-uuid'),
          parentId: 'not-a-uuid',
        }),
        400,
      );
      await expectApiError(adminClient.post('/departments', { name: '' }), 400);
      await expectApiError(
        adminClient.post('/departments', { name: 'a'.repeat(51) }),
        400,
      );
    });

    it('DELETE /departments/:id fails with 400 while an active or disabled user remains assigned', async () => {
      const dept = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-busy'),
      });
      cleanup.registerDepartmentDelete(adminClient, dept.id);

      const member = await createUserWithRoles(adminClient, ['user'], cleanup, {
        usernamePrefix: 'dbusy',
        departmentId: dept.id,
      });

      await expectApiError(
        adminClient.delete(`/departments/${dept.id}`),
        400,
        '该部门下还有成员',
      );

      await adminClient.patch(`/users/${member.user.id}`, {
        status: 'disabled',
      });
      await expectApiError(
        adminClient.delete(`/departments/${dept.id}`),
        400,
        '该部门下还有成员',
      );
    });

    it('DELETE /departments/:id fails with 400 when child departments exist, then succeeds after child deletion', async () => {
      const parent = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-p2'),
      });
      cleanup.registerDepartmentDelete(adminClient, parent.id);

      const child = await adminClient.post<DepartmentView>('/departments', {
        name: uniqueLabel('dept-c2'),
        parentId: parent.id,
      });
      cleanup.registerDepartmentDelete(adminClient, child.id);

      await expectApiError(
        adminClient.delete(`/departments/${parent.id}`),
        400,
        '请先删除下级部门',
      );

      await adminClient.delete(`/departments/${child.id}`);
      const res = await adminClient.delete<{ ok: true }>(
        `/departments/${parent.id}`,
      );
      expect(res).toEqual({ ok: true });
    });

    it('disabled users are omitted from GET /directory, and DELETE /departments/:id validates UUID (400/404)', async () => {
      const tempUser = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: 'hidedir' },
      );
      await adminClient.patch(`/users/${tempUser.user.id}`, {
        status: 'disabled',
      });

      const directory =
        await users.user.client.get<DirectoryUser[]>('/directory');
      expect(directory.some((u) => u.id === tempUser.user.id)).toBe(false);

      await expectApiError(adminClient.delete('/departments/not-a-uuid'), 400);
      await expectApiError(
        adminClient.delete(`/departments/${crypto.randomUUID()}`),
        404,
      );
    });
  });
});
