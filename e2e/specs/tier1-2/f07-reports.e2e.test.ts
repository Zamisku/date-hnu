import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  NotificationView,
  ReportRecipient,
  ReportView,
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

describe('F7: Work Reports & Read Tracking', () => {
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

  describe('[Tier 1][F7] Happy Paths', () => {
    it('GET /reports/recipients lists active approval.review holders excluding caller, lab_member, and user', async () => {
      const listForMember =
        await users.labMember.client.get<ReportRecipient[]>(
          '/reports/recipients',
        );
      const idsForMember = new Set(listForMember.map((r) => r.id));

      expect(idsForMember.has(users.teacher.user.id)).toBe(true);
      expect(idsForMember.has(users.labAdmin.user.id)).toBe(true);
      expect(idsForMember.has(users.labMember.user.id)).toBe(false);
      expect(idsForMember.has(users.user.user.id)).toBe(false);

      const listForTeacher =
        await users.teacher.client.get<ReportRecipient[]>(
          '/reports/recipients',
        );
      expect(listForTeacher.some((r) => r.id === users.teacher.user.id)).toBe(
        false,
      );
    });

    it('lab_member submits report to teacher (201) with readAt=null, triggers notification & report.create audit log', async () => {
      const title = uniqueLabel('rep-weekly');
      const created = await users.labMember.client.post<ReportView>(
        '/reports',
        {
          title,
          content: 'Completed module integration tests.',
          periodStart: '2026-03-01',
          periodEnd: '2026-03-07',
          recipientId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );

      expect(created.title).toBe(title);
      expect(created.readAt).toBeNull();
      expect(created.author.id).toBe(users.labMember.user.id);
      expect(created.recipient.id).toBe(users.teacher.user.id);
      expect(created.periodStart).toBeTruthy();
      expect(created.periodEnd).toBeTruthy();

      const notes = await users.teacher.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        notes.some(
          (n) => n.type === 'report.received' && n.link.includes(created.id),
        ),
      ).toBe(true);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'report.create' && l.entityId === created.id,
        ),
      ).toBe(true);
    });

    it('POST /reports accepts same-day period (periodStart === periodEnd) and omitted period dates (201)', async () => {
      const sameDay = await users.labMember.client.post<ReportView>(
        '/reports',
        {
          title: uniqueLabel('rep-same'),
          content: 'Daily standup summary.',
          periodStart: '2026-04-10',
          periodEnd: '2026-04-10',
          recipientId: users.labAdmin.user.id,
        },
        { expectStatus: 201 },
      );
      expect(sameDay.periodStart).toBeTruthy();
      expect(sameDay.periodEnd).toBeTruthy();

      const undated = await users.labMember.client.post<ReportView>(
        '/reports',
        {
          title: uniqueLabel('rep-nodate'),
          content: 'Ad-hoc progress note.',
          recipientId: users.labAdmin.user.id,
        },
        { expectStatus: 201 },
      );
      expect(undated.periodStart).toBeNull();
      expect(undated.periodEnd).toBeNull();
    });

    it('GET /reports?scope=mine|inbox isolates author and recipient lists (defaulting to mine)', async () => {
      const rep = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('rep-scope'),
        content: 'Scope check content',
        recipientId: users.teacher.user.id,
      });

      const defaultMine =
        await users.labMember.client.get<ReportView[]>('/reports');
      const explicitMine =
        await users.labMember.client.get<ReportView[]>('/reports?scope=mine');
      const authorInbox =
        await users.labMember.client.get<ReportView[]>('/reports?scope=inbox');
      const recipientInbox =
        await users.teacher.client.get<ReportView[]>('/reports?scope=inbox');

      expect(defaultMine.some((r) => r.id === rep.id)).toBe(true);
      expect(explicitMine.some((r) => r.id === rep.id)).toBe(true);
      expect(authorInbox.some((r) => r.id === rep.id)).toBe(false);
      expect(recipientInbox.some((r) => r.id === rep.id)).toBe(true);
    });

    it('GET /reports/:id stamps readAt only on first recipient read and preserves readAt afterwards', async () => {
      const rep = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('rep-read'),
        content: 'Read tracking check',
        recipientId: users.teacher.user.id,
      });

      const authorView = await users.labMember.client.get<ReportView>(
        `/reports/${rep.id}`,
      );
      expect(authorView.readAt).toBeNull();

      const firstRecipientRead = await users.teacher.client.get<ReportView>(
        `/reports/${rep.id}`,
      );
      expect(firstRecipientRead.readAt).toBeTruthy();

      const secondRecipientRead = await users.teacher.client.get<ReportView>(
        `/reports/${rep.id}`,
      );
      expect(secondRecipientRead.readAt).toBe(firstRecipientRead.readAt);

      const authorMine =
        await users.labMember.client.get<ReportView[]>('/reports?scope=mine');
      const mineRow = authorMine.find((r) => r.id === rep.id);
      expect(mineRow?.readAt).toBe(firstRecipientRead.readAt);
    });
  });

  describe('[Tier 2][F7] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('user role (lacks report.submit) receives 403 on all /reports endpoints', async () => {
      const rep = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('rep-forb'),
        content: 'Forbidden check',
        recipientId: users.teacher.user.id,
      });

      await expectApiError(users.user.client.get('/reports/recipients'), 403);
      await expectApiError(users.user.client.get('/reports'), 403);
      await expectApiError(users.user.client.get(`/reports/${rep.id}`), 403);
      await expectApiError(
        users.user.client.post('/reports', {
          title: 'nope',
          content: 'nope',
          recipientId: users.teacher.user.id,
        }),
        403,
      );
    });

    it('POST /reports rejects self-recipient, non-reviewer recipient, and disabled reviewer (400)', async () => {
      await expectApiError(
        users.teacher.client.post('/reports', {
          title: uniqueLabel('rep-self'),
          content: 'self',
          recipientId: users.teacher.user.id,
        }),
        400,
      );

      await expectApiError(
        users.teacher.client.post('/reports', {
          title: uniqueLabel('rep-nonrev'),
          content: 'non-reviewer',
          recipientId: users.labMember.user.id,
        }),
        400,
      );

      const tempTeacher = await createUserWithRoles(
        adminClient,
        ['teacher'],
        cleanup,
        { usernamePrefix: 'dtchr' },
      );
      await adminClient.patch(`/users/${tempTeacher.user.id}`, {
        status: 'disabled',
      });

      await expectApiError(
        users.labMember.client.post('/reports', {
          title: uniqueLabel('rep-distchr'),
          content: 'disabled reviewer',
          recipientId: tempTeacher.user.id,
        }),
        400,
      );
    });

    it('POST /reports rejects periodEnd < periodStart, whitespace title/content, and extra properties (400)', async () => {
      await expectApiError(
        users.labMember.client.post('/reports', {
          title: uniqueLabel('rep-badp'),
          content: 'valid',
          periodStart: '2026-05-10',
          periodEnd: '2026-05-01',
          recipientId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/reports', {
          title: '   ',
          content: 'valid',
          recipientId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/reports', {
          title: uniqueLabel('rep-ws-c'),
          content: '   ',
          recipientId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/reports', {
          title: uniqueLabel('rep-extra'),
          content: 'valid',
          recipientId: users.teacher.user.id,
          readAt: new Date().toISOString(),
        }),
        400,
      );
    });

    it('GET /reports?scope=all returns 400', async () => {
      await expectApiError(
        users.labMember.client.get('/reports?scope=all'),
        400,
      );
    });

    it('third-party GET /reports/:id by admin (neither author nor recipient) returns 403', async () => {
      const rep = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('rep-3p'),
        content: 'Private report',
        recipientId: users.teacher.user.id,
      });

      await expectApiError(
        adminClient.get(`/reports/${rep.id}`),
        403,
        '无权查看这份汇报',
      );
    });

    it('GET /reports/:id rejects non-UUID with 400 and missing UUID with 404', async () => {
      await expectApiError(users.labMember.client.get('/reports/bad-uuid'), 400);
      await expectApiError(
        users.labMember.client.get(`/reports/${crypto.randomUUID()}`),
        404,
      );
    });
  });
});
