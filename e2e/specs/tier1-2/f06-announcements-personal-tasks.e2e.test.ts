import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AnnouncementView,
  AuditLogView,
  PersonalTaskView,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F6: Announcements & Personal Tasks', () => {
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

  describe('[Tier 1][F6] Happy Paths', () => {
    it('teacher publishes announcement (201) unread=false for author, unread=true for others, and logs announcement.create', async () => {
      const title = uniqueLabel('ann-tchr');
      const created = await users.teacher.client.post<AnnouncementView>(
        '/announcements',
        { title, content: 'Weekly lab seminar at 14:00' },
        { expectStatus: 201 },
      );
      cleanup.registerAnnouncementDelete(adminClient, created.id);

      expect(created.title).toBe(title);
      expect(created.unread).toBe(false);
      expect(created.author.id).toBe(users.teacher.user.id);

      const authorList =
        await users.teacher.client.get<AnnouncementView[]>('/announcements');
      const memberList =
        await users.labMember.client.get<AnnouncementView[]>('/announcements');

      expect(authorList.find((a) => a.id === created.id)?.unread).toBe(false);
      expect(memberList.find((a) => a.id === created.id)?.unread).toBe(true);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'announcement.create' && l.entityId === created.id,
        ),
      ).toBe(true);
    });

    it('GET /announcements/:id marks announcement read only for caller, and author can DELETE it', async () => {
      const ann = await users.teacher.client.post<AnnouncementView>(
        '/announcements',
        { title: uniqueLabel('ann-read') },
      );
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      const detail = await users.labMember.client.get<AnnouncementView>(
        `/announcements/${ann.id}`,
      );
      expect(detail.id).toBe(ann.id);
      expect(detail.unread).toBe(false);
      expect(detail.authorId).toBe(users.teacher.user.id);

      const memberList =
        await users.labMember.client.get<AnnouncementView[]>('/announcements');
      const userList =
        await users.user.client.get<AnnouncementView[]>('/announcements');
      expect(memberList.find((a) => a.id === ann.id)?.unread).toBe(false);
      expect(userList.find((a) => a.id === ann.id)?.unread).toBe(true);

      const deleted = await users.teacher.client.delete<{ ok: true }>(
        `/announcements/${ann.id}`,
      );
      expect(deleted).toEqual({ ok: true });
    });

    it('lab_admin (user.manage) can delete announcement authored by teacher', async () => {
      const ann = await users.teacher.client.post<AnnouncementView>(
        '/announcements',
        { title: uniqueLabel('ann-ladm') },
      );
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      const deleted = await users.labAdmin.client.delete<{ ok: true }>(
        `/announcements/${ann.id}`,
      );
      expect(deleted).toEqual({ ok: true });
    });

    it('Personal task CRUD lifecycle (POST, GET, PATCH, DELETE) works for owner', async () => {
      const title = uniqueLabel('ptask');
      const created = await users.labMember.client.post<PersonalTaskView>(
        '/personal-tasks',
        {
          title,
          description: 'Read paper',
          status: 'todo',
          dueDate: '2099-12-31',
        },
        { expectStatus: 201 },
      );
      cleanup.registerPersonalTaskDelete(users.labMember.client, created.id);

      expect(created.title).toBe(title);
      expect(created.status).toBe('todo');
      expect(created.overdue).toBe(false);

      const list =
        await users.labMember.client.get<PersonalTaskView[]>('/personal-tasks');
      expect(list.some((t) => t.id === created.id)).toBe(true);

      const newTitle = uniqueLabel('ptask-upd');
      const updated = await users.labMember.client.patch<PersonalTaskView>(
        `/personal-tasks/${created.id}`,
        { status: 'doing', title: newTitle },
      );
      expect(updated.title).toBe(newTitle);
      expect(updated.status).toBe('doing');

      const deleted = await users.labMember.client.delete<{ ok: true }>(
        `/personal-tasks/${created.id}`,
      );
      expect(deleted).toEqual({ ok: true });
    });

    it('Personal task overdue flag responds to past dueDate, done status, and clearing dueDate=null', async () => {
      const task = await users.labMember.client.post<PersonalTaskView>(
        '/personal-tasks',
        {
          title: uniqueLabel('ptask-ov'),
          status: 'todo',
          dueDate: '2020-01-01',
        },
      );
      cleanup.registerPersonalTaskDelete(users.labMember.client, task.id);
      expect(task.overdue).toBe(true);

      const doneTask = await users.labMember.client.patch<PersonalTaskView>(
        `/personal-tasks/${task.id}`,
        { status: 'done' },
      );
      expect(doneTask.overdue).toBe(false);

      const cleared = await users.labMember.client.patch<PersonalTaskView>(
        `/personal-tasks/${task.id}`,
        { status: 'doing', dueDate: null },
      );
      expect(cleared.dueDate).toBeNull();
      expect(cleared.overdue).toBe(false);
    });

    it('Minimal personal task POST { title } defaults description, status=todo, dueDate=null, overdue=false', async () => {
      const title = uniqueLabel('ptask-min');
      const created = await users.user.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title },
        { expectStatus: 201 },
      );
      cleanup.registerPersonalTaskDelete(users.user.client, created.id);

      expect(created.title).toBe(title);
      expect(created.description).toBe('');
      expect(created.status).toBe('todo');
      expect(created.dueDate).toBeNull();
      expect(created.overdue).toBe(false);
    });
  });

  describe('[Tier 2][F6] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('POST /announcements rejects lab_member and user with 403', async () => {
      await expectApiError(
        users.labMember.client.post('/announcements', {
          title: uniqueLabel('denied-ann1'),
        }),
        403,
      );
      await expectApiError(
        users.user.client.post('/announcements', {
          title: uniqueLabel('denied-ann2'),
        }),
        403,
      );
    });

    it('teacher (lacks user.manage) and user get 403 deleting another user announcement', async () => {
      const ann = await adminClient.post<AnnouncementView>('/announcements', {
        title: uniqueLabel('ann-adm'),
      });
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      await expectApiError(
        users.teacher.client.delete(`/announcements/${ann.id}`),
        403,
      );
      await expectApiError(
        users.user.client.delete(`/announcements/${ann.id}`),
        403,
      );
    });

    it('Announcement DTO & UUID validation returns 400 on invalid input and 404 on missing UUID', async () => {
      await expectApiError(
        users.teacher.client.post('/announcements', { title: '' }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/announcements', { title: 'x'.repeat(101) }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/announcements', {
          title: uniqueLabel('extra'),
          pinned: true,
        }),
        400,
      );
      await expectApiError(
        users.user.client.get('/announcements/bad-uuid'),
        400,
      );
      await expectApiError(
        users.teacher.client.delete('/announcements/bad-uuid'),
        400,
      );
      await expectApiError(
        users.user.client.get(`/announcements/${crypto.randomUUID()}`),
        404,
      );
      await expectApiError(
        users.teacher.client.delete(`/announcements/${crypto.randomUUID()}`),
        404,
      );
    });

    it('Personal tasks enforce strict cross-user isolation (404 on other user PATCH/DELETE, absent from GET)', async () => {
      const task = await users.labMember.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title: uniqueLabel('pt-priv') },
      );
      cleanup.registerPersonalTaskDelete(users.labMember.client, task.id);

      const userList =
        await users.user.client.get<PersonalTaskView[]>('/personal-tasks');
      expect(userList.some((t) => t.id === task.id)).toBe(false);

      await expectApiError(
        users.user.client.patch(`/personal-tasks/${task.id}`, {
          title: 'hijack',
        }),
        404,
      );
      await expectApiError(
        adminClient.delete(`/personal-tasks/${task.id}`),
        404,
      );
    });

    it('Personal task rejects whitespace-only title, invalid status, and non-whitelisted fields (400)', async () => {
      await expectApiError(
        users.user.client.post('/personal-tasks', { title: '   ' }),
        400,
      );
      await expectApiError(
        users.user.client.post('/personal-tasks', {
          title: uniqueLabel('pt-badst'),
          status: 'review',
        }),
        400,
      );
      await expectApiError(
        users.user.client.post('/personal-tasks', {
          title: uniqueLabel('pt-ext'),
          priority: 'high',
        }),
        400,
      );

      const task = await users.user.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title: uniqueLabel('pt-patchbad') },
      );
      cleanup.registerPersonalTaskDelete(users.user.client, task.id);

      await expectApiError(
        users.user.client.patch(`/personal-tasks/${task.id}`, {
          title: '   ',
        }),
        400,
      );
    });

    it('Personal task enforces title <= 100 and description <= 2000 length bounds (400)', async () => {
      await expectApiError(
        users.user.client.post('/personal-tasks', { title: 't'.repeat(101) }),
        400,
      );
      await expectApiError(
        users.user.client.post('/personal-tasks', {
          title: uniqueLabel('pt-longdesc'),
          description: 'd'.repeat(2001),
        }),
        400,
      );
    });

    it('unauthenticated calls to /announcements and /personal-tasks return 401', async () => {
      const anon = adminClient.fork();
      await expectApiError(anon.get('/announcements'), 401);
      await expectApiError(anon.get('/personal-tasks'), 401);
      await expectApiError(
        anon.post('/personal-tasks', { title: 'unauth' }),
        401,
      );
    });
  });
});
