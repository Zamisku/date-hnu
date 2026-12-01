import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AnnouncementView,
  ApprovalView,
  AttachmentView,
  AuditLogView,
  BountyView,
  CommentView,
  ConversationView,
  DashboardTaskItem,
  DashboardView,
  EmailPreferences,
  EmailStatus,
  EmailTestResult,
  GanttResponse,
  LocalDocView,
  MessageView,
  MilestoneView,
  NotificationView,
  PersonalTaskView,
  ProjectBase,
  ProjectDetail,
  ReportView,
  SearchResult,
  TaskView,
} from '../../src/contracts.js';
import {
  type BootstrappedAccount,
  type BootstrappedUsers,
  CleanupRegistry,
  RUN_ID,
  bootstrapUsers,
  createUserWithRoles,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, ApiError, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

function isoDateOffset(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

describe('[Tier 3] Cross-Feature PM Workflow & Approval Interactions', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;
  let users: BootstrappedUsers;
  let reviewer3: BootstrappedAccount;

  function registerDocCleanup(client: ApiClient, docId: string): void {
    cleanup.register(async () => {
      try {
        await client.delete(`/local-docs/${docId}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  function registerAttachmentCleanup(
    client: ApiClient,
    attachmentId: string,
  ): void {
    cleanup.register(async () => {
      try {
        await client.delete(`/attachments/${attachmentId}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  function registerApprovalCleanup(
    applicantClient: ApiClient,
    approvalId: string,
  ): void {
    cleanup.register(async () => {
      try {
        await applicantClient.post(`/approvals/${approvalId}/cancel`);
      } catch {
        // Ignore if already finalized
      }
    });
  }

  async function uploadAttachment(
    client: ApiClient,
    entityType: AttachmentView['entityType'],
    entityId: string,
    bytes: Buffer,
    filename: string,
    mimeType = 'application/octet-stream',
  ): Promise<AttachmentView> {
    const fd = new FormData();
    fd.append('entityType', entityType);
    fd.append('entityId', entityId);
    fd.append(
      'file',
      new Blob([new Uint8Array(bytes)], { type: mimeType }),
      filename,
    );
    const uploaded = await client.upload<AttachmentView>('/attachments', fd, {
      expectStatus: 201,
    });
    registerAttachmentCleanup(adminClient, uploaded.id);
    return uploaded;
  }

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
    reviewer3 = await createUserWithRoles(adminClient, ['teacher'], cleanup, {
      usernamePrefix: 't3pmrev',
    });
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  it('1. Bounty publish -> atomic claim-to-project -> milestones (startDate/dueDate) -> Gantt & owner/viewer RBAC + AuditLog', async () => {
    const bounty = await users.teacher.client.post<BountyView>(
      '/bounties',
      {
        title: uniqueLabel('t3-bounty-gantt'),
        description: 'Claim to initialize milestone schedule',
        deadline: isoDateOffset(14),
      },
      { expectStatus: 201 },
    );
    cleanup.registerBountyClose(users.teacher.client, bounty.id);

    const claimRes = await users.labMember.client.post<{ projectId: string }>(
      `/bounties/${bounty.id}/claim`,
      undefined,
      { expectStatus: 201 },
    );
    const projectId = claimRes.projectId;
    expect(projectId).toBeTruthy();

    const detail = await users.labMember.client.get<ProjectDetail>(
      `/projects/${projectId}`,
    );
    expect(
      detail.members.find((m) => m.id === users.labMember.user.id)?.projectRole,
    ).toBe('owner');
    expect(
      detail.members.find((m) => m.id === users.teacher.user.id)?.projectRole,
    ).toBe('viewer');

    // Claimer (owner) can create milestone with startDate/dueDate and tasks
    const mStart = isoDateOffset(-2);
    const mDue = isoDateOffset(10);
    const ms = await users.labMember.client.post<MilestoneView>(
      `/projects/${projectId}/milestones`,
      {
        name: uniqueLabel('t3-bounty-ms'),
        startDate: mStart,
        dueDate: mDue,
      },
      { expectStatus: 201 },
    );
    cleanup.registerMilestoneDelete(users.labMember.client, ms.id);
    expect(ms.startDate?.slice(0, 10)).toBe(mStart);
    expect(ms.dueDate?.slice(0, 10)).toBe(mDue);

    await users.labMember.client.post<TaskView>(
      `/projects/${projectId}/tasks`,
      { title: uniqueLabel('t3-bounty-task'), milestoneId: ms.id },
      { expectStatus: 201 },
    );

    // Poster (viewer) gets 403 on milestone/task creation & PATCH, but 200 on GET /gantt
    await expectApiError(
      users.teacher.client.post(`/projects/${projectId}/milestones`, {
        name: 'viewer-denied-ms',
      }),
      403,
    );
    await expectApiError(
      users.teacher.client.post(`/projects/${projectId}/tasks`, {
        title: 'viewer-denied-task',
      }),
      403,
    );
    await expectApiError(
      users.teacher.client.patch(`/projects/${projectId}`, {
        description: 'viewer-denied-patch',
      }),
      403,
    );

    const posterGantt = await users.teacher.client.get<GanttResponse>(
      `/projects/${projectId}/gantt`,
    );
    const gMs = posterGantt.milestones.find((m) => m.id === ms.id);
    expect(gMs).toBeDefined();
    expect(gMs?.startDate?.slice(0, 10)).toBe(mStart);
    expect(gMs?.dueDate?.slice(0, 10)).toBe(mDue);

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(
      logs.some(
        (l) => l.action === 'bounty.claim' && l.entityId === bounty.id,
      ),
    ).toBe(true);
  });

  it('2. Project tasks (startDate/dueDate, subtask, closed exclusion) -> Gantt progress & Dashboard task buckets sync', async () => {
    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t3-gantt-dash'),
    });
    await users.teacher.client.patch(`/projects/${project.id}`, {
      startDate: isoDateOffset(-10),
      endDate: isoDateOffset(20),
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });

    const ms = await users.teacher.client.post<MilestoneView>(
      `/projects/${project.id}/milestones`,
      {
        name: uniqueLabel('t3-gd-ms'),
        startDate: isoDateOffset(-5),
        dueDate: isoDateOffset(12),
      },
      { expectStatus: 201 },
    );
    cleanup.registerMilestoneDelete(users.teacher.client, ms.id);

    // Invalid date range: dueDate < startDate -> 400
    await expectApiError(
      users.teacher.client.post(`/projects/${project.id}/tasks`, {
        title: 'invalid-dates',
        startDate: isoDateOffset(5),
        dueDate: isoDateOffset(2),
      }),
      400,
    );

    const parent = await users.teacher.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      {
        title: uniqueLabel('t3-gd-parent'),
        milestoneId: ms.id,
        assigneeId: users.labMember.user.id,
        startDate: isoDateOffset(-4),
        dueDate: isoDateOffset(8),
      },
      { expectStatus: 201 },
    );
    const subtask = await users.labMember.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      {
        title: uniqueLabel('t3-gd-sub'),
        milestoneId: ms.id,
        parentId: parent.id,
        assigneeId: users.labMember.user.id,
        startDate: isoDateOffset(-2),
        dueDate: isoDateOffset(6),
      },
      { expectStatus: 201 },
    );
    const closedTask = await users.teacher.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      {
        title: uniqueLabel('t3-gd-closed'),
        milestoneId: ms.id,
        assigneeId: users.labMember.user.id,
      },
      { expectStatus: 201 },
    );
    await users.teacher.client.post(`/tasks/${closedTask.id}/transition`, {
      status: 'closed',
    });

    const openBucket = await users.labMember.client.get<DashboardTaskItem[]>(
      '/dashboard/tasks?bucket=open',
    );
    expect(openBucket.some((t) => t.id === parent.id)).toBe(true);
    expect(openBucket.some((t) => t.id === subtask.id)).toBe(true);
    expect(openBucket.some((t) => t.id === closedTask.id)).toBe(false);

    // Transition parent and subtask -> doing -> review
    for (const tid of [parent.id, subtask.id]) {
      await users.labMember.client.post(`/tasks/${tid}/transition`, {
        status: 'doing',
      });
      await users.labMember.client.post(`/tasks/${tid}/transition`, {
        status: 'review',
      });
    }

    const ownerAcceptance = await users.teacher.client.get<DashboardTaskItem[]>(
      '/dashboard/tasks?bucket=acceptance',
    );
    expect(ownerAcceptance.some((t) => t.id === parent.id)).toBe(true);
    expect(ownerAcceptance.some((t) => t.id === subtask.id)).toBe(true);

    const ownerDashReview =
      await users.teacher.client.get<DashboardView>('/dashboard');
    expect(ownerDashReview.awaitingMyAcceptance).toBeGreaterThanOrEqual(2);

    // Owner accepts both -> done
    for (const tid of [parent.id, subtask.id]) {
      await users.teacher.client.post(`/tasks/${tid}/transition`, {
        status: 'done',
      });
    }

    const openAfter = await users.labMember.client.get<DashboardTaskItem[]>(
      '/dashboard/tasks?bucket=open',
    );
    const acceptanceAfter = await users.teacher.client.get<DashboardTaskItem[]>(
      '/dashboard/tasks?bucket=acceptance',
    );
    expect(openAfter.some((t) => t.id === parent.id || t.id === subtask.id)).toBe(
      false,
    );
    expect(
      acceptanceAfter.some((t) => t.id === parent.id || t.id === subtask.id),
    ).toBe(false);

    const ganttDone = await users.teacher.client.get<GanttResponse>(
      `/projects/${project.id}/gantt`,
    );
    expect(ganttDone.milestones.find((m) => m.id === ms.id)?.progress).toBe(
      100,
    );
    expect(ganttDone.project.progress).toBe(100);
  });

  it('3. Task @mention comment + task attachment + comment.mention notifications (no outsider leak) + AuditLog', async () => {
    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t3-cmt-att'),
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });
    const task = await users.teacher.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      { title: uniqueLabel('t3-cmt-task') },
      { expectStatus: 201 },
    );

    const artifact = Buffer.from('task-deliverable-binary-01', 'utf8');
    const att = await uploadAttachment(
      users.labMember.client,
      'task',
      task.id,
      artifact,
      'deliverable.txt',
      'text/plain',
    );

    const comment = await users.labMember.client.post<CommentView>(
      `/tasks/${task.id}/comments`,
      {
        content: `Ready for @${users.teacher.user.username} (ignoring non-member @${users.user.user.username})`,
      },
      { expectStatus: 201 },
    );

    const ownerDl = await users.teacher.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(ownerDl.status).toBe(200);
    expect(ownerDl.buffer.equals(artifact)).toBe(true);

    const teacherNotes = await users.teacher.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      teacherNotes.some(
        (n) => n.type === 'comment.mention' && n.link.includes(task.id),
      ),
    ).toBe(true);

    // Non-member mentioned in comment must NOT receive comment.mention
    const outsiderNotes = await users.user.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      outsiderNotes.some(
        (n) => n.type === 'comment.mention' && n.link.includes(task.id),
      ),
    ).toBe(false);

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(
      logs.some((l) => l.action === 'task.create' && l.entityId === task.id),
    ).toBe(true);
    expect(
      logs.some(
        (l) => l.action === 'comment.create' && l.entityId === comment.id,
      ),
    ).toBe(true);
    expect(logs.some((l) => l.entityId === att.id)).toBe(true);
  });

  it('4. Project local-docs + viewer vs member vs non-member RBAC consistency across tasks, local-docs, and attachments', async () => {
    const outsider = await createUserWithRoles(adminClient, ['user'], cleanup, {
      usernamePrefix: 't3pmout',
    });

    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t3-rbac-tri'),
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.user.user.id,
      projectRole: 'viewer',
    });

    await users.teacher.client.post<TaskView>(`/projects/${project.id}/tasks`, {
      title: uniqueLabel('t3-rbac-t'),
    });
    const doc = await users.teacher.client.post<LocalDocView>(
      '/local-docs',
      {
        title: uniqueLabel('t3-rbac-d'),
        content: 'Shared project notes',
        projectId: project.id,
      },
      { expectStatus: 201 },
    );
    registerDocCleanup(adminClient, doc.id);

    const projBytes = Buffer.from('project-shared-attachment', 'utf8');
    const att = await uploadAttachment(
      users.teacher.client,
      'project',
      project.id,
      projBytes,
      'shared.txt',
      'text/plain',
    );

    // Viewer can READ all three
    const vTasks = await users.user.client.get<TaskView[]>(
      `/projects/${project.id}/tasks`,
    );
    expect(vTasks.length).toBeGreaterThanOrEqual(1);
    const vDoc = await users.user.client.get<LocalDocView>(
      `/local-docs/${doc.id}`,
    );
    expect(vDoc.id).toBe(doc.id);
    const vAtts = await users.user.client.get<AttachmentView[]>(
      `/attachments?entityType=project&entityId=${project.id}`,
    );
    expect(vAtts.some((a) => a.id === att.id)).toBe(true);
    const vDl = await users.user.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(vDl.buffer.equals(projBytes)).toBe(true);

    // Viewer gets 403 on all mutations across tasks, local-docs, attachments
    await expectApiError(
      users.user.client.post(`/projects/${project.id}/tasks`, {
        title: 'viewer-task-403',
      }),
      403,
    );
    await expectApiError(
      users.user.client.post('/local-docs', {
        title: 'viewer-doc-403',
        content: 'no',
        projectId: project.id,
      }),
      403,
    );
    await expectApiError(
      users.user.client.patch(`/local-docs/${doc.id}`, {
        content: 'viewer-patch-403',
      }),
      403,
    );
    const viewerFd = new FormData();
    viewerFd.append('entityType', 'project');
    viewerFd.append('entityId', project.id);
    viewerFd.append('file', new Blob([new Uint8Array([1, 2])]), 'v.txt');
    await expectApiError(users.user.client.upload('/attachments', viewerFd), 403);
    await expectApiError(
      users.user.client.delete(`/attachments/${att.id}`),
      403,
    );

    // Member can create tasks, local-docs, and attachments
    const mTask = await users.labMember.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      { title: uniqueLabel('member-task-ok') },
      { expectStatus: 201 },
    );
    expect(mTask.id).toBeTruthy();

    const mDoc = await users.labMember.client.post<LocalDocView>(
      '/local-docs',
      {
        title: uniqueLabel('member-doc-ok'),
        content: 'Member created',
        projectId: project.id,
      },
      { expectStatus: 201 },
    );
    registerDocCleanup(adminClient, mDoc.id);
    expect(mDoc.id).toBeTruthy();

    const mAtt = await uploadAttachment(
      users.labMember.client,
      'project',
      project.id,
      Buffer.from('member-att', 'utf8'),
      'member.txt',
    );
    expect(mAtt.id).toBeTruthy();

    // Non-member outsider gets 403 across all three
    await expectApiError(
      outsider.client.get(`/projects/${project.id}/tasks`),
      403,
    );
    await expectApiError(outsider.client.get(`/local-docs/${doc.id}`), 403);
    await expectApiError(
      outsider.client.get(
        `/attachments?entityType=project&entityId=${project.id}`,
      ),
      403,
    );
    await expectApiError(
      outsider.client.download(`/attachments/${att.id}/download`),
      403,
    );
  });

  it('5. Multi-step approval + approval attachment + sequential approver download vs outsider 403 + AuditLog', async () => {
    const approval = await users.labMember.client.post<ApprovalView>(
      '/approvals',
      {
        type: 'expense',
        title: uniqueLabel('t3-2step-att'),
        content: 'Two-stage reimbursement with receipt',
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

    const receiptBytes = Buffer.from('reimbursement-receipt-bytes', 'utf8');
    const att = await uploadAttachment(
      users.labMember.client,
      'approval',
      approval.id,
      receiptBytes,
      'receipt.pdf',
      'application/pdf',
    );

    // Step 1 teacher lists & downloads byte-exact; outsider (user & unrelated reviewer3) gets 403
    const tchrList = await users.teacher.client.get<AttachmentView[]>(
      `/attachments?entityType=approval&entityId=${approval.id}`,
    );
    expect(tchrList.some((a) => a.id === att.id)).toBe(true);
    const tchrDl = await users.teacher.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(tchrDl.buffer.equals(receiptBytes)).toBe(true);

    await expectApiError(
      users.user.client.download(`/attachments/${att.id}/download`),
      403,
    );
    await expectApiError(
      reviewer3.client.download(`/attachments/${att.id}/download`),
      403,
    );

    // Step 1 approves -> Step 2 labAdmin lists & downloads byte-exact, cannot delete applicant's attachment
    const afterStep1 = await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Step 1 verified' },
    );
    expect(afterStep1.status).toBe('pending');

    const admList = await users.labAdmin.client.get<AttachmentView[]>(
      `/attachments?entityType=approval&entityId=${approval.id}`,
    );
    expect(admList.some((a) => a.id === att.id)).toBe(true);
    const admDl = await users.labAdmin.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(admDl.buffer.equals(receiptBytes)).toBe(true);

    await expectApiError(
      users.labAdmin.client.delete(`/attachments/${att.id}`),
      403,
    );

    const afterStep2 = await users.labAdmin.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Step 2 approved' },
    );
    expect(afterStep2.status).toBe('approved');

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=60');
    expect(
      logs.some(
        (l) => l.action === 'approval.create' && l.entityId === approval.id,
      ),
    ).toBe(true);
    expect(
      logs.some(
        (l) => l.action === 'approval.approve' && l.entityId === approval.id,
      ),
    ).toBe(true);
    expect(logs.some((l) => l.entityId === att.id)).toBe(true);
  });

  it('6. Countersign/delegate approval + notifications + email preferences & email-test safe SMTP fallback', async () => {
    for (const actor of [
      users.labMember,
      users.teacher,
      users.labAdmin,
      reviewer3,
    ]) {
      await actor.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { enabled: true, approvalPending: true, approvalResult: true },
      );
    }

    const emailStatus = await users.labAdmin.client.get<EmailStatus>(
      '/notifications/email-status',
    );
    const emailTest = await users.labAdmin.client.post<EmailTestResult>(
      '/notifications/email-test',
      { to: 'pm-workflow@e2e.local' },
    );
    expect(typeof emailTest.sent).toBe('boolean');
    if (!emailStatus.configured) {
      expect(emailTest.sent).toBe(false);
      expect(emailTest.skipped).toBe(true);
    }

    const approval = await users.labMember.client.post<ApprovalView>(
      '/approvals',
      {
        type: 'trip',
        title: uniqueLabel('t3-cs-email'),
        content: 'Conference travel request',
        steps: [
          {
            name: 'Dual Reviewers',
            mode: 'countersign',
            approverIds: [users.teacher.user.id, users.labAdmin.user.id],
          },
        ],
      },
      { expectStatus: 201 },
    );
    registerApprovalCleanup(users.labMember.client, approval.id);

    const tchrNotes = await users.teacher.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    const admNotes = await users.labAdmin.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      tchrNotes.some(
        (n) => n.type === 'approval.pending' && n.link.includes(approval.id),
      ),
    ).toBe(true);
    expect(
      admNotes.some(
        (n) => n.type === 'approval.pending' && n.link.includes(approval.id),
      ),
    ).toBe(true);

    // Teacher delegates to reviewer3
    await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/delegate`,
      { targetUserId: reviewer3.user.id, comment: 'Delegated to rev3' },
    );

    const rev3Inbox = await reviewer3.client.get<ApprovalView[]>(
      '/approvals?scope=inbox',
    );
    expect(rev3Inbox.some((a) => a.id === approval.id)).toBe(true);

    const mid = await reviewer3.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Delegate OK' },
    );
    expect(mid.status).toBe('pending');

    const done = await users.labAdmin.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Final countersign OK' },
    );
    expect(done.status).toBe('approved');

    const applicantNotes = await users.labMember.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      applicantNotes.some(
        (n) => n.type === 'approval.approved' && n.link.includes(approval.id),
      ),
    ).toBe(true);
  });

  it('7. Global GET /search?q= permission-scoped filtering across all 8 entity buckets', async () => {
    const outsider = await createUserWithRoles(adminClient, ['user'], cleanup, {
      usernamePrefix: 't3srchout',
    });
    const kw = `kw${RUN_ID}pm7`;

    const project = await users.labMember.client.post<ProjectBase>(
      '/projects',
      { name: `${kw}-project` },
    );
    const task = await users.labMember.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      { title: `${kw}-task` },
    );
    const doc = await users.labMember.client.post<LocalDocView>('/local-docs', {
      title: `${kw}-localdoc`,
      content: `Document content for ${kw}`,
      projectId: project.id,
    });
    registerDocCleanup(adminClient, doc.id);

    const ann = await users.teacher.client.post<AnnouncementView>(
      '/announcements',
      { title: `${kw}-announcement`, content: `Broadcast ${kw}` },
    );
    cleanup.registerAnnouncementDelete(adminClient, ann.id);

    const approval = await users.labMember.client.post<ApprovalView>(
      '/approvals',
      {
        type: 'leave',
        title: `${kw}-approval`,
        approverId: users.teacher.user.id,
      },
    );
    registerApprovalCleanup(users.labMember.client, approval.id);

    const report = await users.labMember.client.post<ReportView>('/reports', {
      title: `${kw}-report`,
      content: `Report ${kw}`,
      recipientId: users.teacher.user.id,
    });

    const ptask = await users.labMember.client.post<PersonalTaskView>(
      '/personal-tasks',
      { title: `${kw}-personal` },
    );
    cleanup.registerPersonalTaskDelete(users.labMember.client, ptask.id);

    const group = await users.labMember.client.post<ConversationView>(
      '/conversations/group',
      {
        name: `${kw}-room`,
        memberIds: [users.teacher.user.id],
      },
      { expectStatus: 201 },
    );
    await users.labMember.client.post<MessageView>(
      `/conversations/${group.id}/messages`,
      { body: `${kw}-message` },
    );

    const memberRes = await users.labMember.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(kw)}`,
    );
    expect(memberRes.projects.some((p) => p.id === project.id)).toBe(true);
    expect(memberRes.tasks.some((t) => t.id === task.id)).toBe(true);
    expect(memberRes.documents.some((d) => d.id === doc.id)).toBe(true);
    expect(memberRes.announcements.some((a) => a.id === ann.id)).toBe(true);
    expect(memberRes.approvals.some((a) => a.id === approval.id)).toBe(true);
    expect(memberRes.reports.some((r) => r.id === report.id)).toBe(true);
    expect(memberRes.personalTasks.some((t) => t.id === ptask.id)).toBe(true);
    expect(
      memberRes.messages.some(
        (m) => m.conversationId === group.id && m.body.includes(kw),
      ),
    ).toBe(true);

    // Unprivileged outsider sees public announcement, NOT private buckets
    const outsiderRes = await outsider.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(kw)}`,
    );
    expect(outsiderRes.announcements.some((a) => a.id === ann.id)).toBe(true);
    expect(outsiderRes.projects).toHaveLength(0);
    expect(outsiderRes.tasks).toHaveLength(0);
    expect(outsiderRes.documents).toHaveLength(0);
    expect(outsiderRes.approvals).toHaveLength(0);
    expect(outsiderRes.reports).toHaveLength(0);
    expect(outsiderRes.personalTasks).toHaveLength(0);
    expect(outsiderRes.messages).toHaveLength(0);
  });

  it('8. Project member removal revokes tasks, comments, local-docs, attachments, and Gantt access + AuditLog (member.remove)', async () => {
    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t3-mem-revoke'),
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });

    const task = await users.labMember.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      { title: uniqueLabel('t3-rev-t') },
      { expectStatus: 201 },
    );
    await users.labMember.client.post<CommentView>(
      `/tasks/${task.id}/comments`,
      { content: 'Initial member note' },
      { expectStatus: 201 },
    );
    const doc = await users.labMember.client.post<LocalDocView>(
      '/local-docs',
      {
        title: uniqueLabel('t3-rev-d'),
        content: 'Member doc before removal',
        projectId: project.id,
      },
      { expectStatus: 201 },
    );
    registerDocCleanup(adminClient, doc.id);

    const att = await uploadAttachment(
      users.labMember.client,
      'project',
      project.id,
      Buffer.from('member-upload-before-kick', 'utf8'),
      'before-kick.txt',
    );

    // Remove labMember from project
    await users.teacher.client.delete(
      `/projects/${project.id}/members/${users.labMember.user.id}`,
    );

    await expectApiError(
      users.labMember.client.get(`/projects/${project.id}`),
      403,
    );
    await expectApiError(
      users.labMember.client.get(`/projects/${project.id}/gantt`),
      403,
    );
    await expectApiError(
      users.labMember.client.get(`/projects/${project.id}/tasks`),
      403,
    );
    await expectApiError(
      users.labMember.client.get(`/tasks/${task.id}/comments`),
      403,
    );
    await expectApiError(
      users.labMember.client.post(`/tasks/${task.id}/transition`, {
        status: 'doing',
      }),
      403,
    );
    await expectApiError(
      users.labMember.client.get(`/local-docs/${doc.id}`),
      403,
    );
    await expectApiError(
      users.labMember.client.patch(`/local-docs/${doc.id}`, {
        content: 'revoked',
      }),
      403,
    );
    await expectApiError(
      users.labMember.client.get(
        `/attachments?entityType=project&entityId=${project.id}`,
      ),
      403,
    );
    await expectApiError(
      users.labMember.client.download(`/attachments/${att.id}/download`),
      403,
    );

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(
      logs.some(
        (l) => l.action === 'member.remove' && l.entityId === project.id,
      ),
    ).toBe(true);
  });
});
