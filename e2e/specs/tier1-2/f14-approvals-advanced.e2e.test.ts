import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalView,
  AuditLogView,
  NotificationView,
} from '../../src/contracts.js';
import {
  type BootstrappedAccount,
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  createUserWithRoles,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F14: Multi-level / Countersign / Or-sign / Add-sign / Delegate Approvals', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;
  let users: BootstrappedUsers;
  let reviewer3: BootstrappedAccount;

  function registerApprovalCleanup(
    applicantClient: ApiClient,
    approvalId: string,
  ): void {
    cleanup.register(async () => {
      try {
        await applicantClient.post(`/approvals/${approvalId}/cancel`);
      } catch {
        // Ignore if already approved/rejected/cancelled
      }
    });
  }

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
    reviewer3 = await createUserWithRoles(adminClient, ['teacher'], cleanup, {
      usernamePrefix: 'rev3',
    });
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  describe('[Tier 1][F14] Happy Paths', () => {
    it('preserves legacy 1-step approverId creation, approval, AuditLog, and applicant notification', async () => {
      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-legacy'),
          content: 'Legacy 1-step request',
          startDate: '2026-06-01',
          endDate: '2026-06-02',
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);
      expect(approval.status).toBe('pending');

      const approved = await users.teacher.client.post<ApprovalView>(
        `/approvals/${approval.id}/approve`,
        { comment: 'Legacy approved' },
      );
      expect(approved.status).toBe('approved');
      expect(approved.decidedAt).toBeTruthy();

      const notes = await users.labMember.client.get<NotificationView[]>(
        '/notifications?take=20',
      );
      expect(
        notes.some(
          (n) => n.type === 'approval.approved' && n.link.includes(approval.id),
        ),
      ).toBe(true);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=30');
      expect(logs.some((l) => l.entityId === approval.id)).toBe(true);
    });

    it('executes sequential multi-level approval (step 1 -> step 2 -> approved) with inbox visibility & actionLogs', async () => {
      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'purchase',
          title: uniqueLabel('appr-multistep'),
          content: '2-level approval',
          steps: [
            {
              name: 'Mentor Review',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
            {
              name: 'Lab Admin Final',
              mode: 'single',
              approverIds: [users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);
      expect(approval.steps?.length).toBe(2);

      const inbox1Tchr = await users.teacher.client.get<ApprovalView[]>(
        '/approvals?scope=inbox',
      );
      const inbox1Admin = await users.labAdmin.client.get<ApprovalView[]>(
        '/approvals?scope=inbox',
      );
      expect(inbox1Tchr.some((a) => a.id === approval.id)).toBe(true);
      expect(inbox1Admin.some((a) => a.id === approval.id)).toBe(false);

      const afterStep1 = await users.teacher.client.post<ApprovalView>(
        `/approvals/${approval.id}/approve`,
        { comment: 'Step 1 OK' },
      );
      expect(afterStep1.status).toBe('pending');

      const inbox2Admin = await users.labAdmin.client.get<ApprovalView[]>(
        '/approvals?scope=inbox',
      );
      expect(inbox2Admin.some((a) => a.id === approval.id)).toBe(true);

      const afterStep2 = await users.labAdmin.client.post<ApprovalView>(
        `/approvals/${approval.id}/approve`,
        { comment: 'Step 2 OK' },
      );
      expect(afterStep2.status).toBe('approved');
      expect(afterStep2.decidedAt).toBeTruthy();

      const detail = await users.labMember.client.get<ApprovalView>(
        `/approvals/${approval.id}`,
      );
      expect((detail.actionLogs ?? []).length).toBeGreaterThanOrEqual(2);
    });

    it('enforces countersign (会签): requires all assignees to approve, and single reject rejects immediately', async () => {
      const csApprove = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'trip',
          title: uniqueLabel('appr-cs-ok'),
          steps: [
            {
              name: 'Dual Sign',
              mode: 'countersign',
              approverIds: [users.teacher.user.id, users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, csApprove.id);

      const mid = await users.teacher.client.post<ApprovalView>(
        `/approvals/${csApprove.id}/approve`,
        { comment: 'First co-sign' },
      );
      expect(mid.status).toBe('pending');

      const done = await users.labAdmin.client.post<ApprovalView>(
        `/approvals/${csApprove.id}/approve`,
        { comment: 'Second co-sign' },
      );
      expect(done.status).toBe('approved');

      // Separate countersign where 1st reject rejects entire approval
      const csReject = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'expense',
          title: uniqueLabel('appr-cs-rej'),
          steps: [
            {
              name: 'Dual Reject Check',
              mode: 'countersign',
              approverIds: [users.teacher.user.id, users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, csReject.id);

      const rejected = await users.teacher.client.post<ApprovalView>(
        `/approvals/${csReject.id}/reject`,
        { comment: 'Insufficient justification' },
      );
      expect(rejected.status).toBe('rejected');
      expect(rejected.decidedAt).toBeTruthy();
    });

    it('enforces or_sign (或签): 1 approve advances & marks sibling skipped; all reject rejects approval', async () => {
      const orApprove = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'borrow',
          title: uniqueLabel('appr-or-ok'),
          steps: [
            {
              name: 'Either Sign',
              mode: 'or_sign',
              approverIds: [users.teacher.user.id, users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, orApprove.id);

      const approved = await users.teacher.client.post<ApprovalView>(
        `/approvals/${orApprove.id}/approve`,
        { comment: 'Fast or-sign approval' },
      );
      expect(approved.status).toBe('approved');
      const sibling = approved.steps?.[0]?.assignees.find(
        (a) => a.userId === users.labAdmin.user.id,
      );
      expect(sibling?.status).toBe('skipped');

      // Separate or_sign where 1st reject keeps pending, 2nd reject rejects
      const orReject = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'seal',
          title: uniqueLabel('appr-or-rej'),
          steps: [
            {
              name: 'Either Reject Check',
              mode: 'or_sign',
              approverIds: [users.teacher.user.id, users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, orReject.id);

      const afterFirstReject = await users.teacher.client.post<ApprovalView>(
        `/approvals/${orReject.id}/reject`,
        { comment: 'First decline' },
      );
      expect(afterFirstReject.status).toBe('pending');

      const afterSecondReject = await users.labAdmin.client.post<ApprovalView>(
        `/approvals/${orReject.id}/reject`,
        { comment: 'Final decline' },
      );
      expect(afterSecondReject.status).toBe('rejected');
    });

    it('supports add-sign in before, after, and parallel positions', async () => {
      // 1) before: teacher adds reviewer3 before current step, reviewer3 approves -> teacher approves -> approved
      const apprBefore = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'purchase',
          title: uniqueLabel('appr-add-before'),
          steps: [
            {
              name: 'Primary',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, apprBefore.id);

      const withBefore = await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprBefore.id}/add-sign`,
        {
          position: 'before',
          approverIds: [reviewer3.user.id],
          mode: 'single',
          comment: 'Pre-check by rev3',
        },
      );
      expect(withBefore.status).toBe('pending');

      const afterPre = await reviewer3.client.post<ApprovalView>(
        `/approvals/${apprBefore.id}/approve`,
        { comment: 'Pre-check passed' },
      );
      expect(afterPre.status).toBe('pending');

      const afterPrimary = await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprBefore.id}/approve`,
        { comment: 'Primary passed' },
      );
      expect(afterPrimary.status).toBe('approved');

      // 2) after: teacher adds labAdmin after current step, teacher approves -> stays pending -> labAdmin approves -> approved
      const apprAfter = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'trip',
          title: uniqueLabel('appr-add-after'),
          steps: [
            {
              name: 'First',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, apprAfter.id);

      await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprAfter.id}/add-sign`,
        {
          position: 'after',
          approverIds: [users.labAdmin.user.id],
          mode: 'single',
          comment: 'Need labAdmin countersign after me',
        },
      );

      const afterFirst = await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprAfter.id}/approve`,
      );
      expect(afterFirst.status).toBe('pending');

      const afterNext = await users.labAdmin.client.post<ApprovalView>(
        `/approvals/${apprAfter.id}/approve`,
      );
      expect(afterNext.status).toBe('approved');

      // 3) parallel: teacher adds reviewer3 to active step, teacher approves -> stays pending -> reviewer3 approves -> approved
      const apprParallel = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-add-par'),
          steps: [
            {
              name: 'Parallel',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, apprParallel.id);

      await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprParallel.id}/add-sign`,
        {
          position: 'parallel',
          approverIds: [reviewer3.user.id],
          mode: 'countersign',
          comment: 'Co-approve with rev3',
        },
      );

      const par1 = await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprParallel.id}/approve`,
      );
      expect(par1.status).toBe('pending');

      const par2 = await reviewer3.client.post<ApprovalView>(
        `/approvals/${apprParallel.id}/approve`,
      );
      expect(par2.status).toBe('approved');
    });

    it('supports delegate (代批) and applicant cancel while pending with actionLogs', async () => {
      const apprDelegate = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'seal',
          title: uniqueLabel('appr-delegate'),
          steps: [
            {
              name: 'Delegatable',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, apprDelegate.id);

      const delegated = await users.teacher.client.post<ApprovalView>(
        `/approvals/${apprDelegate.id}/delegate`,
        {
          targetUserId: users.labAdmin.user.id,
          comment: 'Out of office, delegating to labAdmin',
        },
      );
      expect(delegated.status).toBe('pending');

      const adminInbox = await users.labAdmin.client.get<ApprovalView[]>(
        '/approvals?scope=inbox',
      );
      expect(adminInbox.some((a) => a.id === apprDelegate.id)).toBe(true);

      const completed = await users.labAdmin.client.post<ApprovalView>(
        `/approvals/${apprDelegate.id}/approve`,
        { comment: 'Approved on behalf of teacher' },
      );
      expect(completed.status).toBe('approved');

      const detail = await users.labMember.client.get<ApprovalView>(
        `/approvals/${apprDelegate.id}`,
      );
      expect(
        (detail.actionLogs ?? []).some((l) =>
          l.action.toLowerCase().includes('delegate'),
        ),
      ).toBe(true);

      // Applicant cancel while pending
      const toCancel = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-cancel'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      const cancelled = await users.labMember.client.post<ApprovalView>(
        `/approvals/${toCancel.id}/cancel`,
      );
      expect(cancelled.status).toBe('cancelled');
    });
  });

  describe('[Tier 2][F14] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('forbids user lacking approval.submit from /approvals endpoints (403)', async () => {
      await expectApiError(users.user.client.get('/approvals'), 403);
      await expectApiError(users.user.client.get('/approvals/approvers'), 403);
      await expectApiError(
        users.user.client.post('/approvals', {
          type: 'leave',
          title: 'no-perm',
          approverId: users.teacher.user.id,
        }),
        403,
      );
      await expectApiError(
        users.user.client.post(`/approvals/${crypto.randomUUID()}/approve`, {}),
        403,
      );
    });

    it('rejects non-active-step assignee, unrelated reviewer, and original approver after delegating (403)', async () => {
      const twoStep = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'purchase',
          title: uniqueLabel('appr-step-guard'),
          steps: [
            {
              name: 'Step 1',
              mode: 'single',
              approverIds: [users.teacher.user.id],
            },
            {
              name: 'Step 2',
              mode: 'single',
              approverIds: [users.labAdmin.user.id],
            },
          ],
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, twoStep.id);

      // Step-2 assignee cannot act while Step 1 is active; unrelated reviewer3 cannot act
      for (const actor of [users.labAdmin.client, reviewer3.client]) {
        await expectApiError(
          actor.post(`/approvals/${twoStep.id}/approve`, {}),
          403,
        );
        await expectApiError(
          actor.post(`/approvals/${twoStep.id}/reject`, { comment: 'no' }),
          403,
        );
        await expectApiError(
          actor.post(`/approvals/${twoStep.id}/add-sign`, {
            position: 'parallel',
            approverIds: [reviewer3.user.id],
          }),
          403,
        );
        await expectApiError(
          actor.post(`/approvals/${twoStep.id}/delegate`, {
            targetUserId: reviewer3.user.id,
          }),
          403,
        );
      }

      // After teacher delegates Step 1 to reviewer3, teacher can no longer approve Step 1
      await users.teacher.client.post(`/approvals/${twoStep.id}/delegate`, {
        targetUserId: reviewer3.user.id,
      });
      await expectApiError(
        users.teacher.client.post(`/approvals/${twoStep.id}/approve`, {}),
        403,
      );
    });

    it('rejects empty or whitespace-only reject comment (400)', async () => {
      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-rej-empty'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);

      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/reject`, {
          comment: '   ',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/reject`, {}),
        400,
      );
    });

    it('rejects self-approval, self-delegation, and non-reviewer (lab_member) targets across steps/add-sign/delegate (400)', async () => {
      await expectApiError(
        users.teacher.client.post('/approvals', {
          type: 'leave',
          title: 'self-legacy',
          approverId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/approvals', {
          type: 'leave',
          title: 'self-step',
          steps: [{ mode: 'single', approverIds: [users.teacher.user.id] }],
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/approvals', {
          type: 'leave',
          title: 'non-reviewer-step',
          steps: [{ mode: 'single', approverIds: [users.labMember.user.id] }],
        }),
        400,
      );

      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-bad-target'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);

      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/delegate`, {
          targetUserId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/delegate`, {
          targetUserId: users.labMember.user.id,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/add-sign`, {
          position: 'parallel',
          approverIds: [users.labMember.user.id],
        }),
        400,
      );
    });

    it('rejects invalid dates, blank title, empty steps/approverIds, and unknown DTO keys (400)', async () => {
      await expectApiError(
        users.labMember.client.post('/approvals', {
          type: 'trip',
          title: 'bad-dates',
          startDate: '2026-08-10',
          endDate: '2026-08-05',
          approverId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/approvals', {
          type: 'leave',
          title: '   ',
          approverId: users.teacher.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/approvals', {
          type: 'leave',
          title: 'empty-steps',
          steps: [],
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/approvals', {
          type: 'leave',
          title: 'extra-dto',
          approverId: users.teacher.user.id,
          unexpectedKey: 'forbidNonWhitelisted',
        }),
        400,
      );

      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-addsign-empty'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);

      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/add-sign`, {
          position: 'after',
          approverIds: [],
        }),
        400,
      );
    });

    it('forbids non-applicant cancel (403) and rejects actions on terminal approvals (400)', async () => {
      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('appr-term'),
          approverId: users.teacher.user.id,
        },
        { expectStatus: 201 },
      );
      registerApprovalCleanup(users.labMember.client, approval.id);

      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/cancel`),
        403,
      );

      await users.teacher.client.post(`/approvals/${approval.id}/approve`, {
        comment: 'Done',
      });

      await expectApiError(
        users.labMember.client.post(`/approvals/${approval.id}/cancel`),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/add-sign`, {
          position: 'after',
          approverIds: [users.labAdmin.user.id],
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/approvals/${approval.id}/delegate`, {
          targetUserId: users.labAdmin.user.id,
        }),
        400,
      );
    });
  });
});
