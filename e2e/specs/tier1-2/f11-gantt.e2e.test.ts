import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  GanttResponse,
  MilestoneView,
  ProjectBase,
  TaskView,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

function isoDateOffset(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

describe('F11: Gantt Chart Data, Dates & Progress/Overdue', () => {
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

  describe('[Tier 1][F11] Happy Paths', () => {
    it('creates and updates startDate & dueDate/endDate on Project and Milestone', async () => {
      const pStart = isoDateOffset(-10);
      const pEnd = isoDateOffset(20);
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-proj-dates'),
      });
      const initialPatchedProj = await users.teacher.client.patch<ProjectBase>(
        `/projects/${project.id}`,
        {
          startDate: pStart,
          endDate: pEnd,
        },
      );
      expect(initialPatchedProj.startDate?.slice(0, 10)).toBe(pStart);
      expect(initialPatchedProj.endDate?.slice(0, 10)).toBe(pEnd);

      const newEnd = isoDateOffset(30);
      const updatedProj = await users.teacher.client.patch<ProjectBase>(
        `/projects/${project.id}`,
        { endDate: newEnd },
      );
      expect(updatedProj.endDate?.slice(0, 10)).toBe(newEnd);

      const mStart = isoDateOffset(-5);
      const mDue = isoDateOffset(10);
      const ms = await users.teacher.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        { name: uniqueLabel('gantt-ms'), startDate: mStart, dueDate: mDue },
        { expectStatus: 201 },
      );
      cleanup.registerMilestoneDelete(users.teacher.client, ms.id);
      expect(ms.startDate?.slice(0, 10)).toBe(mStart);
      expect(ms.dueDate?.slice(0, 10)).toBe(mDue);

      const mDueNew = isoDateOffset(15);
      const msPatched = await users.teacher.client.patch<MilestoneView>(
        `/milestones/${ms.id}`,
        { dueDate: mDueNew },
      );
      expect(msPatched.dueDate?.slice(0, 10)).toBe(mDueNew);

      const gantt = await users.teacher.client.get<GanttResponse>(
        `/projects/${project.id}/gantt`,
      );
      expect(gantt.project.startDate?.slice(0, 10)).toBe(pStart);
      expect(gantt.project.endDate?.slice(0, 10)).toBe(newEnd);
    });

    it('creates and updates startDate & dueDate on Task and 1-level subtask, including same-day boundary', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-task-dates'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const tStart = isoDateOffset(1);
      const tDue = isoDateOffset(7);
      const parent = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('gantt-parent'),
          startDate: tStart,
          dueDate: tDue,
          assigneeId: users.labMember.user.id,
        },
        { expectStatus: 201 },
      );
      expect(parent.startDate?.slice(0, 10)).toBe(tStart);
      expect(parent.dueDate?.slice(0, 10)).toBe(tDue);

      const sameDay = isoDateOffset(3);
      const child = await users.labMember.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('gantt-child-sameday'),
          parentId: parent.id,
          startDate: sameDay,
          dueDate: sameDay,
        },
        { expectStatus: 201 },
      );
      expect(child.parentId).toBe(parent.id);
      expect(child.startDate?.slice(0, 10)).toBe(sameDay);
      expect(child.dueDate?.slice(0, 10)).toBe(sameDay);

      const movedDue = isoDateOffset(12);
      const patched = await users.labMember.client.patch<TaskView>(
        `/tasks/${parent.id}`,
        { dueDate: movedDue },
      );
      expect(patched.dueDate?.slice(0, 10)).toBe(movedDue);
    });

    it('GET /projects/:projectId/gantt returns structured project, milestones, and tasks with hierarchy & assignee', async () => {
      const pStart = isoDateOffset(-4);
      const pEnd = isoDateOffset(14);
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-shape'),
      });
      const patchedProj = await users.teacher.client.patch<ProjectBase>(
        `/projects/${project.id}`,
        {
          startDate: pStart,
          endDate: pEnd,
        },
      );
      expect(patchedProj.startDate?.slice(0, 10)).toBe(pStart);
      expect(patchedProj.endDate?.slice(0, 10)).toBe(pEnd);
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const ms = await users.teacher.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        {
          name: uniqueLabel('gantt-ms-shape'),
          startDate: isoDateOffset(-2),
          dueDate: isoDateOffset(6),
        },
      );
      cleanup.registerMilestoneDelete(users.teacher.client, ms.id);

      const parent = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('gantt-root'),
          milestoneId: ms.id,
          assigneeId: users.labMember.user.id,
          startDate: isoDateOffset(-1),
          dueDate: isoDateOffset(5),
        },
      );
      const child = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('gantt-sub'),
          milestoneId: ms.id,
          parentId: parent.id,
          startDate: isoDateOffset(0),
          dueDate: isoDateOffset(4),
        },
      );

      const gantt = await users.labMember.client.get<GanttResponse>(
        `/projects/${project.id}/gantt`,
      );
      expect(gantt.project.id).toBe(project.id);
      expect(gantt.project.name).toBe(project.name);
      expect(gantt.project.startDate?.slice(0, 10)).toBe(pStart);
      expect(gantt.project.endDate?.slice(0, 10)).toBe(pEnd);
      expect(gantt.project.status).toBe('planning');
      expect(typeof gantt.project.progress).toBe('number');

      const gMs = gantt.milestones.find((m) => m.id === ms.id);
      expect(gMs).toBeDefined();
      expect(gMs?.startDate?.slice(0, 10)).toBe(isoDateOffset(-2));
      expect(gMs?.dueDate?.slice(0, 10)).toBe(isoDateOffset(6));
      expect(typeof gMs?.progress).toBe('number');
      expect(typeof (gMs?.isOverdue ?? gMs?.overdue)).toBe('boolean');

      const gParent = gantt.tasks.find((t) => t.id === parent.id);
      const gChild = gantt.tasks.find((t) => t.id === child.id);
      expect(gParent?.milestoneId).toBe(ms.id);
      expect(gParent?.assignee?.id).toBe(users.labMember.user.id);
      expect(gParent?.startDate?.slice(0, 10)).toBe(isoDateOffset(-1));
      expect(gParent?.dueDate?.slice(0, 10)).toBe(isoDateOffset(5));
      expect(typeof (gParent?.isOverdue ?? gParent?.overdue)).toBe('boolean');
      expect(gChild?.parentId).toBe(parent.id);
    });

    it('computes milestone and project progress in Gantt excluding closed tasks', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-prog'),
      });

      const ms1 = await users.teacher.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        { name: uniqueLabel('ms-prog-1') },
      );
      cleanup.registerMilestoneDelete(users.teacher.client, ms1.id);

      const ms2 = await users.teacher.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        { name: uniqueLabel('ms-prog-2') },
      );
      cleanup.registerMilestoneDelete(users.teacher.client, ms2.id);

      // ms1: 1 done + 1 todo + 1 closed => 50%
      const t1Done = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('p-done-1'), milestoneId: ms1.id },
      );
      await users.teacher.client.post(`/tasks/${t1Done.id}/transition`, {
        status: 'doing',
      });
      await users.teacher.client.post(`/tasks/${t1Done.id}/transition`, {
        status: 'review',
      });
      await users.teacher.client.post(`/tasks/${t1Done.id}/transition`, {
        status: 'done',
      });

      await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('p-todo-1'), milestoneId: ms1.id },
      );

      const t1Closed = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('p-closed-1'), milestoneId: ms1.id },
      );
      await users.teacher.client.post(`/tasks/${t1Closed.id}/transition`, {
        status: 'closed',
      });

      // ms2: 1 done => 100%; project mean(50, 100) = 75
      const t2Done = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('p-done-2'), milestoneId: ms2.id },
      );
      await users.teacher.client.post(`/tasks/${t2Done.id}/transition`, {
        status: 'doing',
      });
      await users.teacher.client.post(`/tasks/${t2Done.id}/transition`, {
        status: 'review',
      });
      await users.teacher.client.post(`/tasks/${t2Done.id}/transition`, {
        status: 'done',
      });

      const gantt = await users.teacher.client.get<GanttResponse>(
        `/projects/${project.id}/gantt`,
      );
      expect(gantt.milestones.find((m) => m.id === ms1.id)?.progress).toBe(50);
      expect(gantt.milestones.find((m) => m.id === ms2.id)?.progress).toBe(100);
      expect(gantt.project.progress).toBe(75);
    });

    it('computes overdue flags accurately across dates/statuses and allows viewer & view_all access', async () => {
      const project = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gantt-ov') },
      );
      await users.labMember.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });

      const pastStart = isoDateOffset(-7);
      const pastDue = isoDateOffset(-3);
      const futureDue = isoDateOffset(5);

      const msOverdue = await users.labMember.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        {
          name: uniqueLabel('ms-ov'),
          startDate: pastStart,
          dueDate: pastDue,
        },
      );
      cleanup.registerMilestoneDelete(users.labMember.client, msOverdue.id);

      const tOverdue = await users.labMember.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('t-ov'),
          milestoneId: msOverdue.id,
          startDate: pastStart,
          dueDate: pastDue,
        },
      );

      const tDonePast = await users.labMember.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('t-done-past'),
          startDate: pastStart,
          dueDate: pastDue,
        },
      );
      await users.labMember.client.post(`/tasks/${tDonePast.id}/transition`, {
        status: 'doing',
      });
      await users.labMember.client.post(`/tasks/${tDonePast.id}/transition`, {
        status: 'review',
      });
      await users.labMember.client.post(`/tasks/${tDonePast.id}/transition`, {
        status: 'done',
      });

      const tFuture = await users.labMember.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('t-future'),
          startDate: isoDateOffset(1),
          dueDate: futureDue,
        },
      );

      // Both project viewer and non-member with project.view_all (teacher) can read /gantt
      const viewerGantt = await users.user.client.get<GanttResponse>(
        `/projects/${project.id}/gantt`,
      );
      const teacherGantt = await users.teacher.client.get<GanttResponse>(
        `/projects/${project.id}/gantt`,
      );

      for (const gantt of [viewerGantt, teacherGantt]) {
        const msItem = gantt.milestones.find((m) => m.id === msOverdue.id);
        const ovItem = gantt.tasks.find((t) => t.id === tOverdue.id);
        const doneItem = gantt.tasks.find((t) => t.id === tDonePast.id);
        const futItem = gantt.tasks.find((t) => t.id === tFuture.id);

        expect(msItem?.isOverdue ?? msItem?.overdue).toBe(true);
        expect(ovItem?.isOverdue ?? ovItem?.overdue).toBe(true);
        expect(doneItem?.isOverdue ?? doneItem?.overdue).toBe(false);
        expect(futItem?.isOverdue ?? futItem?.overdue).toBe(false);
      }
    });
  });

  describe('[Tier 2][F11] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('rejects task dueDate < startDate on create and update (400)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-bad-tdate'),
      });

      await expectApiError(
        users.teacher.client.post(`/projects/${project.id}/tasks`, {
          title: 'bad-range',
          startDate: '2026-06-10',
          dueDate: '2026-06-09',
        }),
        400,
      );

      const validTask = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: 'good-range',
          startDate: '2026-06-10',
          dueDate: '2026-06-15',
        },
      );

      await expectApiError(
        users.teacher.client.patch(`/tasks/${validTask.id}`, {
          dueDate: '2026-06-01',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.patch(`/tasks/${validTask.id}`, {
          startDate: '2026-06-20',
        }),
        400,
      );
    });

    it('rejects milestone dueDate < startDate on create and update (400)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-bad-mdate'),
      });

      await expectApiError(
        users.teacher.client.post(`/projects/${project.id}/milestones`, {
          name: 'bad-ms-range',
          startDate: '2026-07-10',
          dueDate: '2026-07-05',
        }),
        400,
      );

      const validMs = await users.teacher.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        {
          name: 'good-ms-range',
          startDate: '2026-07-10',
          dueDate: '2026-07-20',
        },
      );
      cleanup.registerMilestoneDelete(users.teacher.client, validMs.id);

      await expectApiError(
        users.teacher.client.patch(`/milestones/${validMs.id}`, {
          dueDate: '2026-07-01',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.patch(`/milestones/${validMs.id}`, {
          startDate: '2026-07-25',
        }),
        400,
      );
    });

    it('enforces ProjectRoleGuard 403-before-404 and unauthenticated 401 on GET /projects/:projectId/gantt', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-guard'),
      });

      const anon = adminClient.fork();
      await expectApiError(anon.get(`/projects/${project.id}/gantt`), 401);

      await expectApiError(
        users.user.client.get(`/projects/${project.id}/gantt`),
        403,
      );

      const randomId = crypto.randomUUID();
      await expectApiError(
        users.user.client.get(`/projects/${randomId}/gantt`),
        403,
      );
      await expectApiError(
        users.teacher.client.get(`/projects/${randomId}/gantt`),
        404,
      );
    });

    it('rejects non-UUID projectId, invalid ISO date strings, and unknown DTO fields (400)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gantt-dto'),
      });

      await expectApiError(
        users.teacher.client.get('/projects/not-a-uuid/gantt'),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${project.id}/tasks`, {
          title: 'bad-iso',
          startDate: 'not-a-date',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${project.id}/milestones`, {
          name: 'bad-ms-iso',
          startDate: 'not-a-date',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/projects/${project.id}/tasks`, {
          title: 'extra-key',
          startDate: '2026-08-01',
          unknownProp: true,
        }),
        400,
      );
    });

    it('rejects viewer and non-member mutations on Gantt-backing project, milestone, and task dates (403)', async () => {
      const project = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gantt-ro') },
      );
      await users.labMember.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });
      const ms = await users.labMember.client.post<MilestoneView>(
        `/projects/${project.id}/milestones`,
        { name: uniqueLabel('ro-ms') },
      );
      cleanup.registerMilestoneDelete(users.labMember.client, ms.id);
      const task = await users.labMember.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('ro-task') },
      );

      for (const actor of [users.user.client, users.teacher.client]) {
        await expectApiError(
          actor.patch(`/projects/${project.id}`, { startDate: '2026-09-01' }),
          403,
        );
        await expectApiError(
          actor.post(`/projects/${project.id}/milestones`, {
            name: 'hijack-ms',
            startDate: '2026-09-01',
          }),
          403,
        );
        await expectApiError(
          actor.patch(`/milestones/${ms.id}`, { startDate: '2026-09-01' }),
          403,
        );
        await expectApiError(
          actor.post(`/projects/${project.id}/tasks`, {
            title: 'hijack-t',
            startDate: '2026-09-01',
          }),
          403,
        );
        await expectApiError(
          actor.patch(`/tasks/${task.id}`, { startDate: '2026-09-01' }),
          403,
        );
      }
    });
  });
});
