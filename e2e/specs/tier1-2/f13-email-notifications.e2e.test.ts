import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalView,
  EmailPreferences,
  EmailStatus,
  EmailTestResult,
  NotificationView,
  ProjectBase,
  ReportView,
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

describe('F13: Email Notifications, Preferences & Safe SMTP Fallback', () => {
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

  describe('[Tier 1][F13] Happy Paths', () => {
    it('returns default email preferences and persists partial & full PATCH updates', async () => {
      const initial = await users.user.client.get<EmailPreferences>(
        '/notifications/email-preferences',
      );
      expect(typeof initial.enabled).toBe('boolean');
      expect(typeof initial.taskAssigned).toBe('boolean');
      expect(typeof initial.approvalPending).toBe('boolean');
      expect(typeof initial.approvalResult).toBe('boolean');
      expect(typeof initial.overdueReminder).toBe('boolean');
      expect(typeof initial.reportReceived).toBe('boolean');
      expect(typeof initial.announcement).toBe('boolean');

      const partial = await users.user.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { taskAssigned: false, approvalResult: false },
      );
      expect(partial.taskAssigned).toBe(false);
      expect(partial.approvalResult).toBe(false);

      const fetched1 = await users.user.client.get<EmailPreferences>(
        '/notifications/email-preferences',
      );
      expect(fetched1.taskAssigned).toBe(false);
      expect(fetched1.approvalResult).toBe(false);

      const fullPayload: EmailPreferences = {
        enabled: true,
        taskAssigned: true,
        approvalPending: false,
        approvalResult: true,
        overdueReminder: false,
        reportReceived: true,
        announcement: false,
      };
      const full = await users.user.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        fullPayload,
      );
      expect(full).toMatchObject(fullPayload);
    });

    it('allows user.manage roles (admin and lab_admin) to read GET /notifications/email-status', async () => {
      const adminStatus = await adminClient.get<EmailStatus>(
        '/notifications/email-status',
      );
      expect(typeof adminStatus.configured).toBe('boolean');

      const labAdminStatus = await users.labAdmin.client.get<EmailStatus>(
        '/notifications/email-status',
      );
      expect(labAdminStatus.configured).toBe(adminStatus.configured);
      if (adminStatus.configured) {
        expect(typeof adminStatus.host).toBe('string');
      }
    });

    it('POST /notifications/email-test handles unconfigured SMTP gracefully without 500', async () => {
      const status = await adminClient.get<EmailStatus>(
        '/notifications/email-status',
      );

      const resWithTo = await adminClient.post<EmailTestResult>(
        '/notifications/email-test',
        { to: 'smtp-check@e2e.local' },
      );
      const resDefault = await users.labAdmin.client.post<EmailTestResult>(
        '/notifications/email-test',
        {},
      );

      for (const res of [resWithTo, resDefault]) {
        expect(typeof res.sent).toBe('boolean');
        if (!status.configured) {
          expect(res.sent).toBe(false);
          expect(res.skipped).toBe(true);
          expect(typeof res.reason).toBe('string');
          expect((res.reason ?? '').length).toBeGreaterThan(0);
        } else {
          expect(res.sent).toBe(true);
        }
      }
    });

    it('domain triggers (task assigned, report received, approval pending) degrade safely without SMTP and deliver in-app notifications', async () => {
      await users.labMember.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        {
          enabled: true,
          taskAssigned: true,
          reportReceived: true,
          approvalPending: true,
        },
      );
      await users.teacher.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        {
          enabled: true,
          reportReceived: true,
          approvalPending: true,
        },
      );

      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('email-dom-p'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const task = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('email-dom-task'),
          assigneeId: users.labMember.user.id,
        },
        { expectStatus: 201 },
      );

      const report = await users.labMember.client.post<ReportView>(
        '/reports',
        {
          title: uniqueLabel('email-dom-rep'),
          content: 'Triggers report.received notification + email fallback',
          recipientId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );

      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('email-dom-appr'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      cleanup.register(async () => {
        try {
          await users.labMember.client.post(`/approvals/${approval.id}/cancel`);
        } catch {
          // ignore
        }
      });

      const memberNotes = await users.labMember.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        memberNotes.some(
          (n) => n.type === 'task.assigned' && n.link.includes(task.id),
        ),
      ).toBe(true);

      const teacherNotes = await users.teacher.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        teacherNotes.some(
          (n) => n.type === 'report.received' && n.link.includes(report.id),
        ),
      ).toBe(true);
      expect(
        teacherNotes.some(
          (n) => n.type === 'approval.pending' && n.link.includes(approval.id),
        ),
      ).toBe(true);
    });

    it('isolates email preferences per user and preserves in-app notifications when email is disabled', async () => {
      await users.user.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { enabled: false, reportReceived: false },
      );
      await users.teacher.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { enabled: true, reportReceived: true },
      );

      const teacherPrefs = await users.teacher.client.get<EmailPreferences>(
        '/notifications/email-preferences',
      );
      expect(teacherPrefs.enabled).toBe(true);
      expect(teacherPrefs.reportReceived).toBe(true);

      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('email-inapp-p'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'member',
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        {
          title: uniqueLabel('email-inapp-t'),
          assigneeId: users.user.user.id,
        },
      );

      const userNotes = await users.user.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        userNotes.some(
          (n) => n.type === 'task.assigned' && n.link.includes(task.id),
        ),
      ).toBe(true);
    });
  });

  describe('[Tier 2][F13] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('forbids non-user.manage roles (teacher, lab_member, user) from GET /notifications/email-status (403)', async () => {
      for (const actor of [
        users.teacher.client,
        users.labMember.client,
        users.user.client,
      ]) {
        await expectApiError(actor.get('/notifications/email-status'), 403);
      }
    });

    it('forbids non-user.manage roles (teacher, lab_member, user) from POST /notifications/email-test (403)', async () => {
      for (const actor of [
        users.teacher.client,
        users.labMember.client,
        users.user.client,
      ]) {
        await expectApiError(
          actor.post('/notifications/email-test', { to: 'deny@e2e.local' }),
          403,
        );
      }
    });

    it('rejects unauthenticated requests to all 4 /notifications/email-* endpoints (401)', async () => {
      const anon = adminClient.fork();
      await expectApiError(anon.get('/notifications/email-preferences'), 401);
      await expectApiError(
        anon.patch('/notifications/email-preferences', { enabled: false }),
        401,
      );
      await expectApiError(anon.get('/notifications/email-status'), 401);
      await expectApiError(anon.post('/notifications/email-test', {}), 401);
    });

    it('rejects non-boolean values and unknown DTO properties on PATCH /notifications/email-preferences (400)', async () => {
      await expectApiError(
        users.labMember.client.patch('/notifications/email-preferences', {
          enabled: 'yes',
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.patch('/notifications/email-preferences', {
          enabled: true,
          extraFlag: true,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.patch('/notifications/email-preferences', {
          userId: users.teacher.user.id,
        }),
        400,
      );
    });

    it('rejects invalid email format and unknown fields on POST /notifications/email-test (400)', async () => {
      await expectApiError(
        adminClient.post('/notifications/email-test', {
          to: 'not-an-email',
        }),
        400,
      );
      await expectApiError(
        adminClient.post('/notifications/email-test', {
          to: 'valid@e2e.local',
          subject: 'unexpected-field',
        }),
        400,
      );
    });
  });
});
