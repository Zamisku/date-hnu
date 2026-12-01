import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AnnouncementView,
  ApprovalView,
  AuditLogView,
  BountyView,
  ConversationView,
  DashboardTaskItem,
  DashboardView,
  MessageView,
  NotificationView,
  PersonalTaskView,
  ProjectBase,
  ReportView,
  SearchResult,
  TaskView,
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

describe('F8: Dashboard, In-App Notifications, Search & Audit Logs', () => {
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

  describe('[Tier 1][F8] Happy Paths', () => {
    it('GET /dashboard returns role-appropriate KPI shape and reflects personal tasks, announcements, and reports', async () => {
      const beforeTeacher =
        await users.teacher.client.get<DashboardView>('/dashboard');
      expect(typeof beforeTeacher.myOpenTasks).toBe('number');
      expect(typeof beforeTeacher.activeProjects).toBe('number');
      expect(typeof beforeTeacher.overdueProjects).toBe('number');
      expect(typeof beforeTeacher.openBounties).toBe('number');

      const beforeMember =
        await users.labMember.client.get<DashboardView>('/dashboard');
      expect(typeof beforeMember.personalOpenTasks).toBe('number');
      expect(beforeMember.activeProjects).toBeUndefined();
      expect(beforeMember.overdueProjects).toBeUndefined();
      expect(beforeMember.openBounties).toBeUndefined();

      const ptask = await users.labMember.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title: uniqueLabel('dash-pt') },
      );
      cleanup.registerPersonalTaskDelete(users.labMember.client, ptask.id);

      const ann = await users.labAdmin.client.post<AnnouncementView>(
        '/announcements',
        { title: uniqueLabel('dash-ann') },
      );
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('dash-rep'),
        content: 'Dashboard increment check',
        recipientId: users.teacher.user.id,
      });

      const afterMember =
        await users.labMember.client.get<DashboardView>('/dashboard');
      const afterTeacher =
        await users.teacher.client.get<DashboardView>('/dashboard');

      expect(afterMember.personalOpenTasks).toBe(
        beforeMember.personalOpenTasks + 1,
      );
      expect(afterMember.unreadAnnouncements).toBe(
        beforeMember.unreadAnnouncements + 1,
      );
      expect(afterTeacher.unreadReports).toBe(beforeTeacher.unreadReports + 1);
    });

    it('GET /dashboard/tasks?bucket=open|overdue|acceptance tracks task across open/overdue, review acceptance, and done', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('dash-proj'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        {
          title: uniqueLabel('dash-ov-task'),
          dueDate: '2020-01-01',
          assigneeId: users.labMember.user.id,
        },
      );

      const openBucket = await users.labMember.client.get<DashboardTaskItem[]>(
        '/dashboard/tasks?bucket=open',
      );
      const overdueBucket = await users.labMember.client.get<
        DashboardTaskItem[]
      >('/dashboard/tasks?bucket=overdue');
      expect(openBucket.some((t) => t.id === task.id)).toBe(true);
      expect(overdueBucket.some((t) => t.id === task.id && t.overdue)).toBe(
        true,
      );

      await users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'doing',
      });
      await users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'review',
      });

      const acceptanceBucket = await users.teacher.client.get<
        DashboardTaskItem[]
      >('/dashboard/tasks?bucket=acceptance');
      expect(acceptanceBucket.some((t) => t.id === task.id)).toBe(true);

      await users.teacher.client.post(`/tasks/${task.id}/transition`, {
        status: 'done',
      });

      const acceptanceAfter = await users.teacher.client.get<
        DashboardTaskItem[]
      >('/dashboard/tasks?bucket=acceptance');
      const openAfter = await users.labMember.client.get<DashboardTaskItem[]>(
        '/dashboard/tasks?bucket=open',
      );
      const overdueAfter = await users.labMember.client.get<
        DashboardTaskItem[]
      >('/dashboard/tasks?bucket=overdue');

      expect(acceptanceAfter.some((t) => t.id === task.id)).toBe(false);
      expect(openAfter.some((t) => t.id === task.id)).toBe(false);
      expect(overdueAfter.some((t) => t.id === task.id)).toBe(false);
    });

    it('Notifications deduplicate unread overdue reminders and re-emit after marking read (201)', async () => {
      const owner = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: 'ndedup' },
      );

      const p = await owner.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('notif-proj'),
      });
      const task = await owner.client.post<TaskView>(`/projects/${p.id}/tasks`, {
        title: uniqueLabel('notif-ov-task'),
        dueDate: '2020-01-01',
      });

      // 1st dashboard hit emits overdue.task for owner
      await owner.client.get<DashboardView>('/dashboard');
      const list1 =
        await owner.client.get<NotificationView[]>('/notifications?take=20');
      const overdueNote = list1.find(
        (n) => n.type === 'overdue.task' && n.link.includes(task.id),
      );
      expect(overdueNote).toBeDefined();
      expect(overdueNote?.readAt).toBeNull();

      const count1 = await owner.client.get<{ count: number }>(
        '/notifications/unread-count',
      );
      expect(count1.count).toBeGreaterThanOrEqual(1);

      // 2nd dashboard hit while unread should NOT insert duplicate
      await owner.client.get<DashboardView>('/dashboard');
      const count2 = await owner.client.get<{ count: number }>(
        '/notifications/unread-count',
      );
      expect(count2.count).toBe(count1.count);

      // Mark read (201)
      const marked = await owner.client.post<NotificationView>(
        `/notifications/${overdueNote!.id}/read`,
        undefined,
        { expectStatus: 201 },
      );
      expect(marked.readAt).toBeTruthy();

      const count3 = await owner.client.get<{ count: number }>(
        '/notifications/unread-count',
      );
      expect(count3.count).toBe(count2.count - 1);

      // 3rd dashboard hit after marking read DOES emit a fresh unread notification
      await owner.client.get<DashboardView>('/dashboard');
      const list3 =
        await owner.client.get<NotificationView[]>('/notifications?take=20');
      const matching = list3.filter(
        (n) => n.type === 'overdue.task' && n.link.includes(task.id),
      );
      expect(matching.length).toBeGreaterThanOrEqual(2);
      expect(matching.some((n) => n.readAt === null)).toBe(true);
    });

    it('POST /notifications/read-all returns 201 { ok: true } and resets unread-count to 0', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('readall-p'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post<TaskView>(`/projects/${p.id}/tasks`, {
        title: uniqueLabel('readall-t'),
        assigneeId: users.user.user.id,
      });

      const before = await users.user.client.get<{ count: number }>(
        '/notifications/unread-count',
      );
      expect(before.count).toBeGreaterThanOrEqual(1);

      const res = await users.user.client.post<{ ok: true }>(
        '/notifications/read-all',
        undefined,
        { expectStatus: 201 },
      );
      expect(res).toEqual({ ok: true });

      const after = await users.user.client.get<{ count: number }>(
        '/notifications/unread-count',
      );
      expect(after.count).toBe(0);
    });

    it('GET /search finds hits across all 9 buckets, matches studentNo, and truncates long messages with ellipsis', async () => {
      const token = `srch${RUN_ID}x1`;
      const searchableUser = await createUserWithRoles(
        adminClient,
        ['lab_member'],
        cleanup,
        { usernamePrefix: token },
      );

      const p = await searchableUser.client.post<ProjectBase>('/projects', {
        name: `${token}-project`,
      });
      await searchableUser.client.patch(`/projects/${p.id}`, {
        githubRepo: `org-${token}/docs-repo`,
      });
      const task = await searchableUser.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: `${token}-task` },
      );
      const ann = await users.teacher.client.post<AnnouncementView>(
        '/announcements',
        { title: `${token}-announcement`, content: 'Searchable announcement' },
      );
      cleanup.registerAnnouncementDelete(adminClient, ann.id);

      const approval = await searchableUser.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: `${token}-approval`,
          approverId: users.teacher.user.id,
        },
      );
      const report = await searchableUser.client.post<ReportView>('/reports', {
        title: `${token}-report`,
        content: 'Searchable report',
        recipientId: users.teacher.user.id,
      });
      const ptask = await searchableUser.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title: `${token}-personal` },
      );
      cleanup.registerPersonalTaskDelete(searchableUser.client, ptask.id);

      const conv = await searchableUser.client.post<ConversationView>(
        '/conversations',
        { userId: users.teacher.user.id },
      );
      const longBody = `${token} ${'m'.repeat(90)}`;
      await searchableUser.client.post<MessageView>(
        `/conversations/${conv.id}/messages`,
        { body: longBody },
      );

      const res = await searchableUser.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(token)}`,
      );
      expect(res.users.some((u) => u.id === searchableUser.user.id)).toBe(true);
      expect(res.projects.some((item) => item.id === p.id)).toBe(true);
      expect(res.tasks.some((item) => item.id === task.id)).toBe(true);
      expect(res.announcements.some((item) => item.id === ann.id)).toBe(true);
      expect(res.approvals.some((item) => item.id === approval.id)).toBe(true);
      expect(res.reports.some((item) => item.id === report.id)).toBe(true);
      expect(res.personalTasks.some((item) => item.id === ptask.id)).toBe(true);
      expect(
        res.documents.some(
          (doc) => doc.id === p.id && doc.githubRepo === `org-${token}/docs-repo`,
        ),
      ).toBe(true);

      const msgHit = res.messages.find((m) => m.conversationId === conv.id);
      expect(msgHit).toBeDefined();
      expect(msgHit?.body.endsWith('…')).toBe(true);
      expect(msgHit?.body.length).toBe(81);

      const byStudentNo = await users.user.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(searchableUser.user.studentNo!)}`,
      );
      expect(
        byStudentNo.users.some((u) => u.id === searchableUser.user.id),
      ).toBe(true);
    });

    it('GET /search enforces RBAC and visibility boundaries (approvals/reports/projects/personalTasks/disabled users)', async () => {
      const token = `srbac${RUN_ID}`;
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: `${token}-priv-proj`,
      });
      await users.teacher.client.patch(`/projects/${p.id}`, {
        githubRepo: `priv/${token}`,
      });
      await users.teacher.client.post<TaskView>(`/projects/${p.id}/tasks`, {
        title: `${token}-priv-task`,
      });
      const pt = await users.teacher.client.post<PersonalTaskView>(
        '/personal-tasks',
        { title: `${token}-tchr-pt` },
      );
      cleanup.registerPersonalTaskDelete(users.teacher.client, pt.id);

      const disabledUser = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: token },
      );
      await adminClient.patch(`/users/${disabledUser.user.id}`, {
        status: 'disabled',
      });

      const userSearch = await users.user.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(token)}`,
      );
      expect(userSearch.approvals).toEqual([]);
      expect(userSearch.reports).toEqual([]);
      expect(userSearch.projects.some((item) => item.id === p.id)).toBe(false);
      expect(userSearch.tasks.some((item) => item.title.includes(token))).toBe(
        false,
      );
      expect(userSearch.documents.some((item) => item.id === p.id)).toBe(false);
      expect(userSearch.personalTasks).toEqual([]);
      expect(
        userSearch.users.some((u) => u.id === disabledUser.user.id),
      ).toBe(false);

      const teacherSearch = await users.teacher.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(token)}`,
      );
      expect(teacherSearch.projects.some((item) => item.id === p.id)).toBe(
        true,
      );
      expect(teacherSearch.documents.some((item) => item.id === p.id)).toBe(
        true,
      );
    });

    it('GET /audit-logs?take=20 returns structured recent entries for admin', async () => {
      const bounty = await adminClient.post<BountyView>('/bounties', {
        title: uniqueLabel('audit-b'),
      });
      cleanup.registerBountyClose(adminClient, bounty.id);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(logs.length).toBeGreaterThanOrEqual(1);
      const entry = logs.find(
        (l) => l.action === 'bounty.create' && l.entityId === bounty.id,
      );
      expect(entry).toBeDefined();
      expect(entry?.entityType).toBe('bounty');
      expect(entry?.summary).toBeTruthy();
      expect(entry?.actor?.username).toBeTruthy();
    });
  });

  describe('[Tier 2][F8] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('GET /audit-logs returns 403 for teacher, lab_admin, lab_member, and user', async () => {
      for (const actor of [
        users.teacher.client,
        users.labAdmin.client,
        users.labMember.client,
        users.user.client,
      ]) {
        await expectApiError(actor.get('/audit-logs'), 403);
      }
    });

    it('GET /audit-logs validates take=abc (400) and safely clamps take=0 and take=999 (200)', async () => {
      await expectApiError(adminClient.get('/audit-logs?take=abc'), 400);

      const minRes = await adminClient.get<AuditLogView[]>(
        '/audit-logs?take=0',
      );
      expect(Array.isArray(minRes)).toBe(true);
      expect(minRes.length).toBeLessThanOrEqual(1);

      const maxRes = await adminClient.get<AuditLogView[]>(
        '/audit-logs?take=999',
      );
      expect(Array.isArray(maxRes)).toBe(true);
      expect(maxRes.length).toBeLessThanOrEqual(200);
    });

    it('GET /dashboard/tasks rejects invalid bucket (400)', async () => {
      await expectApiError(
        users.user.client.get('/dashboard/tasks?bucket=invalid'),
        400,
      );
    });

    it('GET /search rejects empty/blank q (400) and truncates q > 40 chars without error (200)', async () => {
      await expectApiError(users.user.client.get('/search'), 400);
      await expectApiError(users.user.client.get('/search?q='), 400);
      await expectApiError(users.user.client.get('/search?q=%20%20'), 400);

      const longQ = 'a'.repeat(60);
      const res = await users.user.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(longQ)}`,
      );
      expect(Array.isArray(res.users)).toBe(true);
      expect(Array.isArray(res.documents)).toBe(true);
    });

    it('Notifications reject bad take (400), bad UUID (400), missing/foreign ID (404), and handle idempotent read (201)', async () => {
      await expectApiError(
        users.user.client.get('/notifications?take=abc'),
        400,
      );
      await expectApiError(
        users.user.client.post('/notifications/bad-uuid/read'),
        400,
      );
      await expectApiError(
        users.user.client.post(`/notifications/${crypto.randomUUID()}/read`),
        404,
      );

      // Create a notification specifically for teacher, then verify user cannot read it (404)
      await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('notif-foreign'),
        content: 'For teacher only',
        recipientId: users.teacher.user.id,
      });
      const teacherNotes = await users.teacher.client.get<NotificationView[]>(
        '/notifications?take=10',
      );
      expect(teacherNotes.length).toBeGreaterThan(0);
      const targetId = teacherNotes[0].id;

      await expectApiError(
        users.user.client.post(`/notifications/${targetId}/read`),
        404,
      );

      const first = await users.teacher.client.post<NotificationView>(
        `/notifications/${targetId}/read`,
        undefined,
        { expectStatus: 201 },
      );
      const second = await users.teacher.client.post<NotificationView>(
        `/notifications/${targetId}/read`,
        undefined,
        { expectStatus: 201 },
      );
      expect(second.readAt).toBe(first.readAt);
    });

    it('unauthenticated requests to dashboard, notifications, search, and audit-logs return 401', async () => {
      const anon = adminClient.fork();
      await expectApiError(anon.get('/dashboard'), 401);
      await expectApiError(anon.get('/notifications'), 401);
      await expectApiError(anon.get('/search?q=test'), 401);
      await expectApiError(anon.get('/audit-logs'), 401);
    });
  });
});
