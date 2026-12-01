import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  BountyView,
  NotificationView,
  ProjectDetail,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, ApiError, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F5: Project Bounties & Claim-to-Project', () => {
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

  describe('[Tier 1][F5] Happy Paths', () => {
    it('teacher creates bounty (201), appears newest-first in GET /bounties, and writes bounty.create audit log', async () => {
      const title = uniqueLabel('bounty-tchr');
      const created = await users.teacher.client.post<BountyView>(
        '/bounties',
        {
          title,
          description: 'Build telemetry dashboard',
          deadline: '2099-12-31',
        },
        { expectStatus: 201 },
      );
      cleanup.registerBountyClose(users.teacher.client, created.id);

      expect(created.title).toBe(title);
      expect(created.description).toBe('Build telemetry dashboard');
      expect(created.status).toBe('open');
      expect(created.deadline).toBeTruthy();
      expect(created.poster.id).toBe(users.teacher.user.id);
      expect(created.claimedBy).toBeNull();
      expect(created.projectId).toBeNull();

      const list = await users.user.client.get<BountyView[]>('/bounties');
      expect(list[0]?.id).toBe(created.id);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'bounty.create' && l.entityId === created.id,
        ),
      ).toBe(true);
    });

    it('lab_admin creates minimal bounty with default empty description and null deadline (201)', async () => {
      const title = uniqueLabel('bounty-min');
      const created = await users.labAdmin.client.post<BountyView>(
        '/bounties',
        { title },
        { expectStatus: 201 },
      );
      cleanup.registerBountyClose(users.labAdmin.client, created.id);

      expect(created.title).toBe(title);
      expect(created.description).toBe('');
      expect(created.deadline).toBeNull();
      expect(created.status).toBe('open');
    });

    it('lab_member claims open bounty (201), converting it to a project with claimer=owner, poster=viewer, notification & audit log', async () => {
      const title = uniqueLabel('bounty-claim');
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title,
        description: 'Claimable scope',
        deadline: '2099-11-15',
      });
      cleanup.registerBountyClose(users.teacher.client, bounty.id);

      const claimRes = await users.labMember.client.post<{ projectId: string }>(
        `/bounties/${bounty.id}/claim`,
        undefined,
        { expectStatus: 201 },
      );
      expect(claimRes.projectId).toBeTruthy();

      const list = await users.labMember.client.get<BountyView[]>('/bounties');
      const claimed = list.find((b) => b.id === bounty.id);
      expect(claimed?.status).toBe('claimed');
      expect(claimed?.claimedBy?.id).toBe(users.labMember.user.id);
      expect(claimed?.claimedAt).toBeTruthy();
      expect(claimed?.projectId).toBe(claimRes.projectId);

      const project = await users.labMember.client.get<ProjectDetail>(
        `/projects/${claimRes.projectId}`,
      );
      expect(project.name).toBe(title);
      expect(project.status).toBe('planning');
      expect(project.endDate).toBeTruthy();
      const claimerMember = project.members.find(
        (m) => m.id === users.labMember.user.id,
      );
      const posterMember = project.members.find(
        (m) => m.id === users.teacher.user.id,
      );
      expect(claimerMember?.projectRole).toBe('owner');
      expect(posterMember?.projectRole).toBe('viewer');

      const posterNotes = await users.teacher.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        posterNotes.some(
          (n) =>
            n.type === 'bounty.claimed' &&
            n.link.includes(claimRes.projectId),
        ),
      ).toBe(true);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=20');
      expect(
        logs.some(
          (l) => l.action === 'bounty.claim' && l.entityId === bounty.id,
        ),
      ).toBe(true);
    });

    it('standard user role can claim an open bounty and become project owner (201)', async () => {
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('bounty-user-claim'),
      });
      cleanup.registerBountyClose(users.teacher.client, bounty.id);

      const claimRes = await users.user.client.post<{ projectId: string }>(
        `/bounties/${bounty.id}/claim`,
        undefined,
        { expectStatus: 201 },
      );

      const project = await users.user.client.get<ProjectDetail>(
        `/projects/${claimRes.projectId}`,
      );
      expect(project.myRole).toBe('owner');
    });

    it('poster closes an open bounty (201) setting status to closed', async () => {
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('bounty-close'),
      });

      const closed = await users.teacher.client.post<BountyView>(
        `/bounties/${bounty.id}/close`,
        undefined,
        { expectStatus: 201 },
      );
      expect(closed.id).toBe(bounty.id);
      expect(closed.status).toBe('closed');
    });
  });

  describe('[Tier 2][F5] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('POST /bounties rejects lab_member and user with 403', async () => {
      await expectApiError(
        users.labMember.client.post('/bounties', {
          title: uniqueLabel('forb-b1'),
        }),
        403,
      );
      await expectApiError(
        users.user.client.post('/bounties', { title: uniqueLabel('forb-b2') }),
        403,
      );
    });

    it('POST /bounties rejects non-whitelisted fields, empty/oversized title, and invalid deadline (400)', async () => {
      await expectApiError(
        users.teacher.client.post('/bounties', {
          title: uniqueLabel('extra-b'),
          reward: '500',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/bounties', { title: '' }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/bounties', { title: 'x'.repeat(101) }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/bounties', {
          title: uniqueLabel('bad-dl'),
          deadline: 'not-a-date',
        }),
        400,
      );
    });

    it('poster cannot claim own bounty (400)', async () => {
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('bounty-self'),
      });
      cleanup.registerBountyClose(users.teacher.client, bounty.id);

      await expectApiError(
        users.teacher.client.post(`/bounties/${bounty.id}/claim`),
        400,
        '不能认领自己发布的悬赏',
      );
    });

    it('rejects claiming or closing already-claimed or closed bounties (400)', async () => {
      const bClaimed = await users.teacher.client.post<BountyView>(
        '/bounties',
        { title: uniqueLabel('b-st-c') },
      );
      cleanup.registerBountyClose(users.teacher.client, bClaimed.id);
      await users.labMember.client.post(`/bounties/${bClaimed.id}/claim`);

      await expectApiError(
        users.user.client.post(`/bounties/${bClaimed.id}/claim`),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/bounties/${bClaimed.id}/close`),
        400,
      );

      const bClosed = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('b-st-x'),
      });
      await users.teacher.client.post(`/bounties/${bClosed.id}/close`);

      await expectApiError(
        users.user.client.post(`/bounties/${bClosed.id}/claim`),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/bounties/${bClosed.id}/close`),
        400,
      );
    });

    it('concurrent claim race allows exactly one winner (201) and rejects loser (400)', async () => {
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('bounty-race'),
      });
      cleanup.registerBountyClose(users.teacher.client, bounty.id);

      const results = await Promise.allSettled([
        users.labMember.client.post<{ projectId: string }>(
          `/bounties/${bounty.id}/claim`,
        ),
        users.user.client.post<{ projectId: string }>(
          `/bounties/${bounty.id}/claim`,
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(400);
    });

    it('non-poster (including admin and lab_member) gets 403 closing another user bounty', async () => {
      const bounty = await users.teacher.client.post<BountyView>('/bounties', {
        title: uniqueLabel('bounty-other-close'),
      });
      cleanup.registerBountyClose(users.teacher.client, bounty.id);

      await expectApiError(
        adminClient.post(`/bounties/${bounty.id}/close`),
        403,
        '只有发布人可以关闭悬赏',
      );
      await expectApiError(
        users.labMember.client.post(`/bounties/${bounty.id}/close`),
        403,
      );
    });

    it('rejects non-UUID :id with 400 and missing UUID with 404 on claim and close', async () => {
      const missingId = crypto.randomUUID();
      await expectApiError(
        users.user.client.post('/bounties/bad-uuid/claim'),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/bounties/bad-uuid/close'),
        400,
      );
      await expectApiError(
        users.user.client.post(`/bounties/${missingId}/claim`),
        404,
      );
      await expectApiError(
        users.teacher.client.post(`/bounties/${missingId}/close`),
        404,
      );
    });
  });
});
