import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  CommentView,
  MilestoneView,
  NotificationView,
  ProjectBase,
  ProjectDetail,
  ProjectMemberMutationResult,
  ProjectSummary,
  TaskView,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  createUserWithRoles,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F4: Projects, Members, Tasks, Subtasks, Milestones & Comments', () => {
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

  describe('[Tier 1][F4] Happy Paths', () => {
    it('POST /projects creates planning project for owner, visible in owner and view_all GET /projects & GET /projects/:id', async () => {
      const name = uniqueLabel('proj-create');
      const created = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name, description: 'Initial scope' },
        { expectStatus: 201 },
      );

      expect(created.name).toBe(name);
      expect(created.status).toBe('planning');
      expect(created.ownerId).toBe(users.labMember.user.id);

      const myList =
        await users.labMember.client.get<ProjectSummary[]>('/projects');
      const mine = myList.find((p) => p.id === created.id);
      expect(mine).toBeDefined();
      expect(mine?.myRole).toBe('owner');

      const teacherList =
        await users.teacher.client.get<ProjectSummary[]>('/projects');
      const viewed = teacherList.find((p) => p.id === created.id);
      expect(viewed).toBeDefined();
      expect(viewed?.myRole).toBeNull();

      const detail = await users.teacher.client.get<ProjectDetail>(
        `/projects/${created.id}`,
      );
      expect(detail.id).toBe(created.id);
      expect(detail.myRole).toBeNull();
    });

    it('PATCH /projects/:id updates metadata, dates, githubRepo and supports clearing endDate & githubRepo', async () => {
      const created = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('proj-patch') },
      );

      const newName = uniqueLabel('proj-patched');
      const updated = await users.labMember.client.patch<ProjectBase>(
        `/projects/${created.id}`,
        {
          name: newName,
          description: 'Updated description',
          startDate: '2026-01-01',
          endDate: '2099-12-31',
          githubRepo: 'org-test/repo-one',
        },
      );
      expect(updated.name).toBe(newName);
      expect(updated.description).toBe('Updated description');
      expect(updated.githubRepo).toBe('org-test/repo-one');
      expect(updated.startDate).toBeTruthy();
      expect(updated.endDate).toBeTruthy();

      const cleared = await users.labMember.client.patch<ProjectBase>(
        `/projects/${created.id}`,
        { endDate: null, githubRepo: '' },
      );
      expect(cleared.endDate).toBeNull();
      expect(cleared.githubRepo).toBe('');
    });

    it('Project status state machine supports planning -> active -> paused -> active -> done -> archived and planning -> archived', async () => {
      const p1 = await users.labMember.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-sm1'),
      });
      for (const status of [
        'active',
        'paused',
        'active',
        'done',
        'archived',
      ] as const) {
        const res = await users.labMember.client.post<ProjectBase>(
          `/projects/${p1.id}/status`,
          { status },
          { expectStatus: 201 },
        );
        expect(res.status).toBe(status);
      }

      const p2 = await users.labMember.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-sm2'),
      });
      const archived = await users.labMember.client.post<ProjectBase>(
        `/projects/${p2.id}/status`,
        { status: 'archived' },
        { expectStatus: 201 },
      );
      expect(archived.status).toBe('archived');
    });

    it('Project member management supports adding member/viewer, promoting, adding second owner, and removing', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-mem'),
      });

      const m1 = await users.teacher.client.post<ProjectMemberMutationResult>(
        `/projects/${p.id}/members`,
        { userId: users.labMember.user.id, projectRole: 'member' },
        { expectStatus: 201 },
      );
      expect(m1.projectRole).toBe('member');

      const m2 = await users.teacher.client.post<ProjectMemberMutationResult>(
        `/projects/${p.id}/members`,
        { userId: users.user.user.id, projectRole: 'viewer' },
        { expectStatus: 201 },
      );
      expect(m2.projectRole).toBe('viewer');

      const promoted =
        await users.teacher.client.patch<ProjectMemberMutationResult>(
          `/projects/${p.id}/members/${users.user.user.id}`,
          { projectRole: 'member' },
        );
      expect(promoted.projectRole).toBe('member');

      const coOwner =
        await users.teacher.client.patch<ProjectMemberMutationResult>(
          `/projects/${p.id}/members/${users.labMember.user.id}`,
          { projectRole: 'owner' },
        );
      expect(coOwner.projectRole).toBe('owner');

      const removed = await users.teacher.client.delete<{ ok: true }>(
        `/projects/${p.id}/members/${users.user.user.id}`,
      );
      expect(removed).toEqual({ ok: true });

      const detail = await users.teacher.client.get<ProjectDetail>(
        `/projects/${p.id}`,
      );
      expect(detail.members.some((m) => m.id === users.user.user.id)).toBe(
        false,
      );
      expect(detail.members.length).toBe(2);
    });

    it('Milestones compute progress excluding closed tasks, roll up to project.progress, and DELETE sets task.milestoneId to null', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-ms'),
      });

      const ms1 = await users.teacher.client.post<MilestoneView>(
        `/projects/${p.id}/milestones`,
        { name: uniqueLabel('ms1'), dueDate: '2099-12-31' },
        { expectStatus: 201 },
      );
      const ms2 = await users.teacher.client.post<MilestoneView>(
        `/projects/${p.id}/milestones`,
        { name: uniqueLabel('ms2') },
        { expectStatus: 201 },
      );
      expect(ms1.sortOrder).toBe(0);
      expect(ms2.sortOrder).toBe(1);

      const ms1Updated = await users.teacher.client.patch<MilestoneView>(
        `/milestones/${ms1.id}`,
        { name: uniqueLabel('ms1-u'), dueDate: null },
      );
      expect(ms1Updated.dueDate).toBeNull();

      // ms1: 1 done + 1 todo + 1 closed => taskCount=2, progress=50
      const tDone = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('t-done'), milestoneId: ms1.id },
      );
      await users.teacher.client.post(`/tasks/${tDone.id}/transition`, {
        status: 'doing',
      });
      await users.teacher.client.post(`/tasks/${tDone.id}/transition`, {
        status: 'review',
      });
      await users.teacher.client.post(`/tasks/${tDone.id}/transition`, {
        status: 'done',
      });

      await users.teacher.client.post<TaskView>(`/projects/${p.id}/tasks`, {
        title: uniqueLabel('t-todo'),
        milestoneId: ms1.id,
      });

      const tClosed = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('t-closed'), milestoneId: ms1.id },
      );
      await users.teacher.client.post(`/tasks/${tClosed.id}/transition`, {
        status: 'closed',
      });

      // ms2 has 0 tasks => progress=0; mean(50, 0) = 25
      const milestones = await users.teacher.client.get<MilestoneView[]>(
        `/projects/${p.id}/milestones`,
      );
      const ms1View = milestones.find((m) => m.id === ms1.id);
      const ms2View = milestones.find((m) => m.id === ms2.id);
      expect(ms1View?.taskCount).toBe(2);
      expect(ms1View?.progress).toBe(50);
      expect(ms2View?.progress).toBe(0);

      const detail = await users.teacher.client.get<ProjectDetail>(
        `/projects/${p.id}`,
      );
      expect(detail.progress).toBe(25);

      const del = await users.teacher.client.delete<{ ok: true }>(
        `/milestones/${ms1.id}`,
      );
      expect(del).toEqual({ ok: true });

      const tasksAfter = await users.teacher.client.get<TaskView[]>(
        `/projects/${p.id}/tasks`,
      );
      const detached = tasksAfter.find((t) => t.id === tDone.id);
      expect(detached?.milestoneId).toBeNull();
    });

    it('Tasks support 1-level subtasks, overdue flag, and clearing assigneeId/milestoneId', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-task'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      const ms = await users.teacher.client.post<MilestoneView>(
        `/projects/${p.id}/milestones`,
        { name: uniqueLabel('ms-t') },
      );

      const parent = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        {
          title: uniqueLabel('parent-task'),
          description: 'Parent body',
          priority: 'high',
          dueDate: '2020-01-01',
          assigneeId: users.labMember.user.id,
          milestoneId: ms.id,
        },
        { expectStatus: 201 },
      );
      expect(parent.overdue).toBe(true);
      expect(parent.assignee?.id).toBe(users.labMember.user.id);
      expect(parent.milestoneId).toBe(ms.id);

      const child = await users.labMember.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        {
          title: uniqueLabel('child-task'),
          parentId: parent.id,
          priority: 'low',
          dueDate: '2099-12-31',
        },
        { expectStatus: 201 },
      );
      expect(child.parentId).toBe(parent.id);
      expect(child.overdue).toBe(false);

      const updated = await users.labMember.client.patch<TaskView>(
        `/tasks/${parent.id}`,
        { assigneeId: null, milestoneId: null, title: uniqueLabel('parent-upd') },
      );
      expect(updated.assignee).toBeNull();
      expect(updated.milestoneId).toBeNull();

      const tasks = await users.labMember.client.get<TaskView[]>(
        `/projects/${p.id}/tasks`,
      );
      expect(tasks.some((t) => t.id === parent.id)).toBe(true);
      expect(tasks.some((t) => t.id === child.id)).toBe(true);
    });

    it('Task state machine triggers review, rejected, and accepted notifications across assignee and owner', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-wf'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        {
          title: uniqueLabel('wf-task'),
          assigneeId: users.labMember.user.id,
        },
      );

      await users.labMember.client.post(
        `/tasks/${task.id}/transition`,
        { status: 'doing' },
        { expectStatus: 201 },
      );
      await users.labMember.client.post(
        `/tasks/${task.id}/transition`,
        { status: 'review' },
        { expectStatus: 201 },
      );

      const ownerNotes1 =
        await users.teacher.client.get<NotificationView[]>('/notifications?take=20');
      expect(
        ownerNotes1.some(
          (n) => n.type === 'task.review' && n.link.includes(task.id),
        ),
      ).toBe(true);

      await users.teacher.client.post(
        `/tasks/${task.id}/transition`,
        { status: 'doing' },
        { expectStatus: 201 },
      );
      const assigneeNotes1 = await users.labMember.client.get<
        NotificationView[]
      >('/notifications?take=20');
      expect(
        assigneeNotes1.some(
          (n) => n.type === 'task.rejected' && n.link.includes(task.id),
        ),
      ).toBe(true);

      await users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'review',
      });
      await users.teacher.client.post(`/tasks/${task.id}/transition`, {
        status: 'done',
      });
      const assigneeNotes2 = await users.labMember.client.get<
        NotificationView[]
      >('/notifications?take=20');
      expect(
        assigneeNotes2.some(
          (n) => n.type === 'task.accepted' && n.link.includes(task.id),
        ),
      ).toBe(true);

      const toClose = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('wf-close') },
      );
      const closed = await users.teacher.client.post<TaskView>(
        `/tasks/${toClose.id}/transition`,
        { status: 'closed' },
        { expectStatus: 201 },
      );
      expect(closed.status).toBe('closed');
    });

    it('Task comments notify mentioned members and write audit logs across project/task mutations', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-cmt'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('cmt-task') },
      );

      const comment = await users.teacher.client.post<CommentView>(
        `/tasks/${task.id}/comments`,
        { content: `Please review @${users.labMember.user.username}` },
        { expectStatus: 201 },
      );
      expect(comment.author.id).toBe(users.teacher.user.id);

      const list = await users.labMember.client.get<CommentView[]>(
        `/tasks/${task.id}/comments`,
      );
      expect(list.some((c) => c.id === comment.id)).toBe(true);

      const notes = await users.labMember.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        notes.some(
          (n) => n.type === 'comment.mention' && n.link.includes(task.id),
        ),
      ).toBe(true);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=30');
      expect(
        logs.some((l) => l.action === 'project.create' && l.entityId === p.id),
      ).toBe(true);
      expect(
        logs.some((l) => l.action === 'task.create' && l.entityId === task.id),
      ).toBe(true);
      expect(
        logs.some(
          (l) => l.action === 'comment.create' && l.entityId === comment.id,
        ),
      ).toBe(true);
    });
  });

  describe('[Tier 2][F4] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('ProjectRoleGuard returns 403 for non-member on private/missing projects, while view_all gets 404 on missing project', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-guard'),
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('guard-task') },
      );

      await expectApiError(
        users.user.client.get(`/projects/${p.id}`),
        403,
        '无权访问该项目',
      );
      await expectApiError(
        users.user.client.get(`/projects/${p.id}/tasks`),
        403,
      );
      await expectApiError(
        users.user.client.get(`/projects/${p.id}/milestones`),
        403,
      );
      await expectApiError(
        users.user.client.get(`/tasks/${task.id}/comments`),
        403,
      );

      const randomProjId = crypto.randomUUID();
      await expectApiError(
        users.user.client.get(`/projects/${randomProjId}`),
        403,
      );
      await expectApiError(
        users.teacher.client.get(`/projects/${randomProjId}`),
        404,
      );
    });

    it('enforces owner/member/viewer role isolation on project, member, milestone, task, and comment mutations (403)', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-iso'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });
      const ms = await users.teacher.client.post<MilestoneView>(
        `/projects/${p.id}/milestones`,
        { name: uniqueLabel('ms-iso') },
      );
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('t-iso') },
      );

      for (const actor of [users.user.client, adminClient]) {
        await expectApiError(
          actor.patch(`/projects/${p.id}`, { name: 'hijack' }),
          403,
        );
        await expectApiError(
          actor.post(`/projects/${p.id}/status`, { status: 'active' }),
          403,
        );
        await expectApiError(
          actor.post(`/projects/${p.id}/members`, {
            userId: users.labAdmin.user.id,
            projectRole: 'viewer',
          }),
          403,
        );
        await expectApiError(
          actor.post(`/projects/${p.id}/milestones`, { name: 'x' }),
          403,
        );
        await expectApiError(
          actor.patch(`/milestones/${ms.id}`, { name: 'x' }),
          403,
        );
        await expectApiError(actor.delete(`/milestones/${ms.id}`), 403);
        await expectApiError(
          actor.post(`/projects/${p.id}/tasks`, { title: 'x' }),
          403,
        );
        await expectApiError(
          actor.patch(`/tasks/${task.id}`, { title: 'x' }),
          403,
        );
        await expectApiError(
          actor.post(`/tasks/${task.id}/comments`, { content: 'x' }),
          403,
        );
      }

      // member cannot invoke owner-only project/member/milestone writes
      await expectApiError(
        users.labMember.client.patch(`/projects/${p.id}`, { name: 'x' }),
        403,
      );
      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/status`, {
          status: 'active',
        }),
        403,
      );
      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/milestones`, {
          name: 'x',
        }),
        403,
      );
    });

    it('rejects illegal project status transitions and invalid githubRepo format (400)', async () => {
      const p = await users.labMember.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-badsm'),
      });

      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/status`, {
          status: 'done',
        }),
        400,
      );
      await users.labMember.client.post(`/projects/${p.id}/status`, {
        status: 'active',
      });
      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/status`, {
          status: 'planning',
        }),
        400,
      );
      await users.labMember.client.post(`/projects/${p.id}/status`, {
        status: 'done',
      });
      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/status`, {
          status: 'active',
        }),
        400,
      );
      await users.labMember.client.post(`/projects/${p.id}/status`, {
        status: 'archived',
      });
      await expectApiError(
        users.labMember.client.post(`/projects/${p.id}/status`, {
          status: 'active',
        }),
        400,
      );

      await expectApiError(
        users.labMember.client.patch(`/projects/${p.id}`, {
          githubRepo: 'invalid-repo',
        }),
        400,
      );
    });

    it('enforces last-owner protection (400), duplicate member rejection (400), and disabled user rejection (404)', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-last'),
      });

      await expectApiError(
        users.teacher.client.patch(
          `/projects/${p.id}/members/${users.teacher.user.id}`,
          { projectRole: 'member' },
        ),
        400,
        '至少要保留一名负责人',
      );
      await expectApiError(
        users.teacher.client.delete(
          `/projects/${p.id}/members/${users.teacher.user.id}`,
        ),
        400,
        '至少要保留一名负责人',
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${p.id}/members`, {
          userId: users.teacher.user.id,
          projectRole: 'member',
        }),
        400,
        '已是项目成员',
      );

      const disabledUser = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: 'pdis' },
      );
      await adminClient.patch(`/users/${disabledUser.user.id}`, {
        status: 'disabled',
      });
      await expectApiError(
        users.teacher.client.post(`/projects/${p.id}/members`, {
          userId: disabledUser.user.id,
          projectRole: 'member',
        }),
        404,
      );
    });

    it('rejects cross-project assignee/milestone/parent and 2nd-level subtask nesting (400)', async () => {
      const pA = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-a'),
      });
      const pB = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-b'),
      });
      const msB = await users.teacher.client.post<MilestoneView>(
        `/projects/${pB.id}/milestones`,
        { name: uniqueLabel('ms-b') },
      );
      const taskB = await users.teacher.client.post<TaskView>(
        `/projects/${pB.id}/tasks`,
        { title: uniqueLabel('t-b') },
      );

      await expectApiError(
        users.teacher.client.post(`/projects/${pA.id}/tasks`, {
          title: 'bad-assignee',
          assigneeId: users.user.user.id,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${pA.id}/tasks`, {
          title: 'bad-ms',
          milestoneId: msB.id,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${pA.id}/tasks`, {
          title: 'bad-parent',
          parentId: taskB.id,
        }),
        400,
      );

      const rootTask = await users.teacher.client.post<TaskView>(
        `/projects/${pA.id}/tasks`,
        { title: uniqueLabel('root') },
      );
      const subTask = await users.teacher.client.post<TaskView>(
        `/projects/${pA.id}/tasks`,
        { title: uniqueLabel('sub'), parentId: rootTask.id },
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${pA.id}/tasks`, {
          title: 'grandchild',
          parentId: subTask.id,
        }),
        400,
        '子任务不能再嵌套',
      );
    });

    it('enforces task update validation/404 and transition role + edge rules (400/403)', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-tr'),
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post(`/projects/${p.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'member',
      });

      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        {
          title: uniqueLabel('tr-task'),
          assigneeId: users.labMember.user.id,
        },
      );

      await expectApiError(
        users.teacher.client.patch(`/tasks/${task.id}`, {
          dueDate: 'not-a-date',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.patch(`/tasks/${crypto.randomUUID()}`, {
          title: 'missing',
        }),
        404,
      );

      // Non-assignee member cannot transition todo -> doing
      await expectApiError(
        users.user.client.post(`/tasks/${task.id}/transition`, {
          status: 'doing',
        }),
        403,
      );

      // Illegal edge todo -> done
      await expectApiError(
        users.teacher.client.post(`/tasks/${task.id}/transition`, {
          status: 'done',
        }),
        400,
      );

      // Assignee cannot close or approve review -> done
      await expectApiError(
        users.labMember.client.post(`/tasks/${task.id}/transition`, {
          status: 'closed',
        }),
        403,
      );
      await users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'doing',
      });
      await users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'review',
      });
      await expectApiError(
        users.labMember.client.post(`/tasks/${task.id}/transition`, {
          status: 'done',
        }),
        403,
      );
      await expectApiError(
        users.labMember.client.post(`/tasks/${task.id}/transition`, {
          status: 'doing',
        }),
        403,
      );
    });

    it('rejects whitespace-only comments (400), ignores @self/@nonMember mentions, and returns 404 on missing task comments', async () => {
      const p = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('proj-cbad'),
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${p.id}/tasks`,
        { title: uniqueLabel('cbad-task') },
      );

      await expectApiError(
        users.teacher.client.post(`/tasks/${task.id}/comments`, {
          content: '   ',
        }),
        400,
        '评论不能为空',
      );

      const comment = await users.teacher.client.post<CommentView>(
        `/tasks/${task.id}/comments`,
        {
          content: `Ping @${users.teacher.user.username} and @${users.user.user.username}`,
        },
      );

      const selfNotes = await users.teacher.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        selfNotes.some(
          (n) =>
            n.type === 'comment.mention' && n.title.includes(task.title),
        ),
      ).toBe(false);

      const nonMemNotes = await users.user.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        nonMemNotes.some(
          (n) =>
            n.type === 'comment.mention' && n.title.includes(task.title),
        ),
      ).toBe(false);
      expect(comment.id).toBeTruthy();

      await expectApiError(
        users.teacher.client.get(`/tasks/${crypto.randomUUID()}/comments`),
        404,
      );
    });

    it('rejects non-UUID route params across project, task, milestone, and comment endpoints (400)', async () => {
      await expectApiError(users.teacher.client.get('/projects/bad-uuid'), 400);
      await expectApiError(
        users.teacher.client.patch('/tasks/bad-uuid', { title: 'x' }),
        400,
      );
      await expectApiError(
        users.teacher.client.delete('/milestones/bad-uuid'),
        400,
      );
      await expectApiError(
        users.teacher.client.get('/tasks/bad-uuid/comments'),
        400,
      );
    });
  });
});
