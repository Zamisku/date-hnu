import type { Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AnnouncementView,
  ApprovalView,
  AttachmentView,
  AuditLogView,
  BountyView,
  CommentView,
  ConversationView,
  DashboardView,
  DepartmentView,
  DirectoryUser,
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
  UserView,
} from '../../src/contracts.js';
import {
  type BootstrappedAccount,
  type BootstrappedUsers,
  CleanupRegistry,
  RUN_ID,
  bootstrapUsers,
  createUserWithRoles,
  defaultPassword,
  uniqueEmail,
  uniqueLabel,
  uniqueUsername,
} from '../../src/fixtures.js';
import { ApiClient, ApiError, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';
import { closeSockets, connectWs, waitForEvent } from '../../src/ws.js';

function isoDateOffset(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

describe('[Tier 4] End-to-End Team Lifecycle Scenarios (Scenarios 1–6)', () => {
  const cleanup = new CleanupRegistry();
  const openSockets: ClientSocket[] = [];
  let adminClient: ApiClient;
  let users: BootstrappedUsers;
  let reviewer3: BootstrappedAccount;
  let reviewer4: BootstrappedAccount;
  let reviewer5: BootstrappedAccount;

  async function openWsFor(client: ApiClient): Promise<ClientSocket> {
    const token = client.getTokens().accessToken;
    if (!token) {
      throw new Error('Cannot open WS without accessToken');
    }
    const socket = await connectWs(token);
    openSockets.push(socket);
    return socket;
  }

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
      usernamePrefix: 't4rev3',
    });
    reviewer4 = await createUserWithRoles(adminClient, ['teacher'], cleanup, {
      usernamePrefix: 't4rev4',
    });
    reviewer5 = await createUserWithRoles(adminClient, ['teacher'], cleanup, {
      usernamePrefix: 't4rev5',
    });
  });

  afterEach(async () => {
    await closeSockets(...openSockets.splice(0, openSockets.length));
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  it('Scenario 1: Member Onboarding, Department Setup, Role Assignment, Profile & Password Rotation', async () => {
    // 1) Admin creates parent & child departments (register parent before child so LIFO deletes child first)
    const parentDept = await adminClient.post<DepartmentView>(
      '/departments',
      { name: uniqueLabel('t4-parent-dept') },
      { expectStatus: 201 },
    );
    cleanup.registerDepartmentDelete(adminClient, parentDept.id);

    const childDept = await adminClient.post<DepartmentView>(
      '/departments',
      { name: uniqueLabel('t4-child-dept'), parentId: parentDept.id },
      { expectStatus: 201 },
    );
    cleanup.registerDepartmentDelete(adminClient, childDept.id);
    expect(childDept.parentId).toBe(parentDept.id);

    // 2) lab_admin provisions member via POST /users without studentNo
    const username = uniqueUsername('onboard');
    const email = uniqueEmail('onboard');
    const initPwd = defaultPassword();
    const created = await users.labAdmin.client.post<UserView>(
      '/users',
      {
        username,
        email,
        password: initPwd,
        roleCodes: ['user'],
        departmentId: childDept.id,
      },
      { expectStatus: 201 },
    );
    cleanup.registerUserDisable(adminClient, created.id);
    cleanup.registerUnassignDepartment(adminClient, created.id);
    expect(created.studentNo).toBeNull();
    expect(created.department?.id).toBe(childDept.id);

    // 3) New member logs in, updates self-service profile, and verifies GET /directory
    const memberClient = adminClient.fork();
    const initAuth = await memberClient.login(username, initPwd);
    const oldRefresh = initAuth.refreshToken;

    await memberClient.patch('/users/me', {
      phone: '13700008888',
      office: 'Lab-201',
      advisor: 'Prof. Zhao',
      researchInterest: 'Systems Security',
    });

    const directory =
      await users.user.client.get<DirectoryUser[]>('/directory');
    const dirEntry = directory.find((u) => u.id === created.id);
    expect(dirEntry).toMatchObject({
      id: created.id,
      username,
      phone: '13700008888',
      office: 'Lab-201',
      advisor: 'Prof. Zhao',
      researchInterest: 'Systems Security',
      department: { id: childDept.id, name: childDept.name },
    });

    // 4) lab_admin promotes member to lab_member
    const promoted = await users.labAdmin.client.patch<UserView>(
      `/users/${created.id}/roles`,
      { roleCodes: ['lab_member'] },
    );
    expect(promoted.roles.map((r) => r.code)).toEqual(['lab_member']);

    const refreshedMe = await memberClient.me();
    expect(refreshedMe.permissions).toEqual(
      expect.arrayContaining(['approval.submit', 'report.submit']),
    );

    // 5) Password rotation revokes old refresh token & old password, allows new login
    const newPwd = `${initPwd}Rot9`;
    await memberClient.post<{ ok: true }>('/auth/change-password', {
      oldPassword: initPwd,
      newPassword: newPwd,
    });

    await expectApiError(
      adminClient
        .fork()
        .post('/auth/refresh', { refreshToken: oldRefresh }),
      401,
    );
    await expectApiError(adminClient.fork().login(username, initPwd), 401);

    const newAuth = await adminClient.fork().login(username, newPwd);
    expect(newAuth.user.id).toBe(created.id);

    // 6) Verify audit trail
    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(
      logs.some(
        (l) => l.action === 'department.create' && l.entityId === parentDept.id,
      ),
    ).toBe(true);
    expect(
      logs.some(
        (l) => l.action === 'department.create' && l.entityId === childDept.id,
      ),
    ).toBe(true);
    expect(
      logs.some(
        (l) => l.action === 'user.roles' && l.entityId === created.id,
      ),
    ).toBe(true);
  });

  it('Scenario 2: Bounty Publish -> Claim -> Project Conversion -> Milestones & Tasks with startDate -> Gantt Overdue/Progress -> Completion', async () => {
    const bounty = await users.teacher.client.post<BountyView>(
      '/bounties',
      {
        title: uniqueLabel('t4-bounty'),
        description: 'Build automated telemetry collector',
        deadline: isoDateOffset(15),
      },
      { expectStatus: 201 },
    );
    cleanup.registerBountyClose(users.teacher.client, bounty.id);

    const claim = await users.labMember.client.post<{ projectId: string }>(
      `/bounties/${bounty.id}/claim`,
      undefined,
      { expectStatus: 201 },
    );
    const projectId = claim.projectId;
    const claimedProject = await users.labMember.client.get<ProjectDetail>(
      `/projects/${projectId}`,
    );
    expect(
      claimedProject.members.find((m) => m.id === users.labMember.user.id)
        ?.projectRole,
    ).toBe('owner');
    expect(
      claimedProject.members.find((m) => m.id === users.teacher.user.id)
        ?.projectRole,
    ).toBe('viewer');

    // Claimer (owner) configures project dates, activates project, and adds team member
    await users.labMember.client.patch(`/projects/${projectId}`, {
      startDate: isoDateOffset(-10),
      endDate: isoDateOffset(15),
    });
    const activated = await users.labMember.client.post<ProjectBase>(
      `/projects/${projectId}/status`,
      { status: 'active' },
      { expectStatus: 201 },
    );
    expect(activated.status).toBe('active');

    await users.labMember.client.post(`/projects/${projectId}/members`, {
      userId: users.user.user.id,
      projectRole: 'member',
    });

    // Two milestones: one overdue, one active
    const msOverdue = await users.labMember.client.post<MilestoneView>(
      `/projects/${projectId}/milestones`,
      {
        name: uniqueLabel('t4-ms-ov'),
        startDate: isoDateOffset(-9),
        dueDate: isoDateOffset(-4),
      },
      { expectStatus: 201 },
    );
    cleanup.registerMilestoneDelete(users.labMember.client, msOverdue.id);

    const msActive = await users.labMember.client.post<MilestoneView>(
      `/projects/${projectId}/milestones`,
      {
        name: uniqueLabel('t4-ms-act'),
        startDate: isoDateOffset(-2),
        dueDate: isoDateOffset(10),
      },
      { expectStatus: 201 },
    );
    cleanup.registerMilestoneDelete(users.labMember.client, msActive.id);

    const tOverdueParent = await users.labMember.client.post<TaskView>(
      `/projects/${projectId}/tasks`,
      {
        title: uniqueLabel('t4-ov-parent'),
        milestoneId: msOverdue.id,
        assigneeId: users.user.user.id,
        startDate: isoDateOffset(-8),
        dueDate: isoDateOffset(-4),
      },
      { expectStatus: 201 },
    );
    const tSubtask = await users.user.client.post<TaskView>(
      `/projects/${projectId}/tasks`,
      {
        title: uniqueLabel('t4-sub'),
        milestoneId: msOverdue.id,
        parentId: tOverdueParent.id,
        assigneeId: users.user.user.id,
        startDate: isoDateOffset(-1),
        dueDate: isoDateOffset(5),
      },
      { expectStatus: 201 },
    );
    const tClosed = await users.labMember.client.post<TaskView>(
      `/projects/${projectId}/tasks`,
      {
        title: uniqueLabel('t4-closed'),
        milestoneId: msOverdue.id,
      },
      { expectStatus: 201 },
    );
    await users.labMember.client.post(`/tasks/${tClosed.id}/transition`, {
      status: 'closed',
    });

    const tFuture = await users.labMember.client.post<TaskView>(
      `/projects/${projectId}/tasks`,
      {
        title: uniqueLabel('t4-fut'),
        milestoneId: msActive.id,
        assigneeId: users.user.user.id,
        startDate: isoDateOffset(1),
        dueDate: isoDateOffset(8),
      },
      { expectStatus: 201 },
    );

    // Check Gantt initial overdue & progress
    const ganttBefore = await users.teacher.client.get<GanttResponse>(
      `/projects/${projectId}/gantt`,
    );
    const gMsOv = ganttBefore.milestones.find((m) => m.id === msOverdue.id);
    const gMsAct = ganttBefore.milestones.find((m) => m.id === msActive.id);
    const gTOv = ganttBefore.tasks.find((t) => t.id === tOverdueParent.id);
    const gTFut = ganttBefore.tasks.find((t) => t.id === tFuture.id);
    expect(gMsOv?.isOverdue ?? gMsOv?.overdue).toBe(true);
    expect(gMsAct?.isOverdue ?? gMsAct?.overdue).toBe(false);
    expect(gTOv?.isOverdue ?? gTOv?.overdue).toBe(true);
    expect(gTFut?.isOverdue ?? gTFut?.overdue).toBe(false);
    expect(ganttBefore.project.progress).toBe(0);

    // Member moves all 3 active tasks -> doing -> review; owner accepts -> done
    for (const tid of [tOverdueParent.id, tSubtask.id, tFuture.id]) {
      await users.user.client.post(`/tasks/${tid}/transition`, {
        status: 'doing',
      });
      await users.user.client.post(`/tasks/${tid}/transition`, {
        status: 'review',
      });
    }

    const ownerDash =
      await users.labMember.client.get<DashboardView>('/dashboard');
    expect(ownerDash.awaitingMyAcceptance).toBeGreaterThanOrEqual(3);

    for (const tid of [tOverdueParent.id, tSubtask.id, tFuture.id]) {
      await users.labMember.client.post(`/tasks/${tid}/transition`, {
        status: 'done',
      });
    }

    const ganttAfter = await users.labMember.client.get<GanttResponse>(
      `/projects/${projectId}/gantt`,
    );
    expect(ganttAfter.project.progress).toBe(100);
    expect(
      ganttAfter.milestones.find((m) => m.id === msOverdue.id)?.progress,
    ).toBe(100);
    expect(
      ganttAfter.milestones.find((m) => m.id === msActive.id)?.progress,
    ).toBe(100);
    const gTOvDone = ganttAfter.tasks.find((t) => t.id === tOverdueParent.id);
    expect(gTOvDone?.isOverdue ?? gTOvDone?.overdue).toBe(false);

    // Transition project active -> done
    const completed = await users.labMember.client.post<ProjectBase>(
      `/projects/${projectId}/status`,
      { status: 'done' },
      { expectStatus: 201 },
    );
    expect(completed.status).toBe('done');
  });

  it('Scenario 3: Project Collaboration (Local Markdown Docs + GitHub Fallback + @mention Comments + Attachments + Audit Trail)', async () => {
    const outsider = await createUserWithRoles(adminClient, ['user'], cleanup, {
      usernamePrefix: 't4s3out',
    });

    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t4-collab-proj'),
    });
    await users.teacher.client.patch(`/projects/${project.id}`, {
      githubRepo: 'octocat/Hello-World',
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.user.user.id,
      projectRole: 'viewer',
    });

    // Owner creates & edits local-doc + uploads spec attachment
    const doc = await users.teacher.client.post<LocalDocView>(
      '/local-docs',
      {
        title: uniqueLabel('t4-spec-doc'),
        content: '# V1\nDraft notes',
        projectId: project.id,
      },
      { expectStatus: 201 },
    );
    registerDocCleanup(adminClient, doc.id);

    const editedDoc = await users.teacher.client.patch<LocalDocView>(
      `/local-docs/${doc.id}`,
      { content: '# V2\nFinalized collaboration notes' },
    );
    expect(editedDoc.content).toContain('V2');

    const specBytes = Buffer.from('spec-attachment-payload-v2', 'utf8');
    const docAtt = await uploadAttachment(
      users.teacher.client,
      'document',
      doc.id,
      specBytes,
      'spec-v2.md',
      'text/markdown',
    );

    // Member creates task, uploads deliverable attachment, and @mentions owner
    const task = await users.labMember.client.post<TaskView>(
      `/projects/${project.id}/tasks`,
      { title: uniqueLabel('t4-collab-task') },
      { expectStatus: 201 },
    );
    const taskBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]);
    const taskAtt = await uploadAttachment(
      users.labMember.client,
      'task',
      task.id,
      taskBytes,
      'artifact.png',
      'image/png',
    );
    const comment = await users.labMember.client.post<CommentView>(
      `/tasks/${task.id}/comments`,
      { content: `Uploaded artifact for @${users.teacher.user.username}` },
      { expectStatus: 201 },
    );

    const ownerNotes = await users.teacher.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      ownerNotes.some(
        (n) => n.type === 'comment.mention' && n.link.includes(task.id),
      ),
    ).toBe(true);

    // Viewer reads doc & downloads both attachments byte-exact; outsider receives 403
    const viewerDoc = await users.user.client.get<LocalDocView>(
      `/local-docs/${doc.id}`,
    );
    expect(viewerDoc.content).toContain('V2');

    const dlDocAtt = await users.user.client.download(
      `/attachments/${docAtt.id}/download`,
    );
    const dlTaskAtt = await users.user.client.download(
      `/attachments/${taskAtt.id}/download`,
    );
    expect(dlDocAtt.buffer.equals(specBytes)).toBe(true);
    expect(dlTaskAtt.buffer.equals(taskBytes)).toBe(true);

    await expectApiError(
      outsider.client.get(`/local-docs/${doc.id}`),
      403,
    );
    await expectApiError(
      outsider.client.download(`/attachments/${taskAtt.id}/download`),
      403,
    );

    // Preserved GitHub fallback endpoints must not crash with 500
    for (const ghPath of [
      `/projects/${project.id}/readme`,
      `/projects/${project.id}/docs`,
    ]) {
      const res = await users.labMember.client.rawFetch(ghPath);
      expect(res.status).not.toBe(500);
      expect([200, 404, 502, 503]).toContain(res.status);
      await res.body?.cancel().catch(() => {});
    }

    // Full AuditLog trail
    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=80');
    expect(
      logs.some(
        (l) => l.action === 'project.create' && l.entityId === project.id,
      ),
    ).toBe(true);
    expect(
      logs.some((l) => l.action === 'task.create' && l.entityId === task.id),
    ).toBe(true);
    expect(
      logs.some(
        (l) => l.action === 'comment.create' && l.entityId === comment.id,
      ),
    ).toBe(true);
    expect(logs.some((l) => l.entityId === doc.id)).toBe(true);
    expect(logs.some((l) => l.entityId === docAtt.id)).toBe(true);
    expect(logs.some((l) => l.entityId === taskAtt.id)).toBe(true);
  });

  it('Scenario 4: Real-Time Group Chat Room (Group Creation, Multi-User Socket.IO Push, Read Sync, Member Add/Remove, Global Search)', async () => {
    const roomTag = `t4room${RUN_ID}s4`;
    const group = await users.teacher.client.post<ConversationView>(
      '/conversations/group',
      {
        name: uniqueLabel('t4-team-room'),
        memberIds: [users.labMember.user.id, users.labAdmin.user.id],
      },
      { expectStatus: 201 },
    );

    const wsOwner = await openWsFor(users.teacher.client);
    const wsMember = await openWsFor(users.labMember.client);
    const wsAdmin = await openWsFor(users.labAdmin.client);

    wsOwner.emit('conversation:join', { conversationId: group.id });
    wsMember.emit('conversation:join', { conversationId: group.id });
    wsAdmin.emit('conversation:join', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Owner emits WS message:send -> member & admin receive message:new + conversation:updated
    const firstMsg = `${roomTag} kickoff sync`;
    const memberMsgWait = waitForEvent<MessageView>(
      wsMember,
      'message:new',
      (m) => m.conversationId === group.id && m.body === firstMsg,
    );
    const adminMsgWait = waitForEvent<MessageView>(
      wsAdmin,
      'message:new',
      (m) => m.conversationId === group.id && m.body === firstMsg,
    );
    const memberConvWait = waitForEvent<Record<string, unknown>>(
      wsMember,
      'conversation:updated',
      (p) => p.id === group.id || p.conversationId === group.id,
    );

    wsOwner.emit('message:send', {
      conversationId: group.id,
      body: firstMsg,
    });

    await Promise.all([memberMsgWait, adminMsgWait, memberConvWait]);

    // labMember marks read via WS conversation:read; labAdmin stays unread
    wsMember.emit('conversation:read', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 150));

    const memberConvs =
      await users.labMember.client.get<ConversationView[]>('/conversations');
    const adminConvs =
      await users.labAdmin.client.get<ConversationView[]>('/conversations');
    expect(memberConvs.find((c) => c.id === group.id)?.unreadCount).toBe(0);
    expect(
      adminConvs.find((c) => c.id === group.id)?.unreadCount,
    ).toBeGreaterThanOrEqual(1);

    // Owner adds users.user, user joins WS, receives searchable message & finds it via GET /search?q=
    await users.teacher.client.post(`/conversations/${group.id}/members`, {
      userIds: [users.user.user.id],
    });
    const wsAdded = await openWsFor(users.user.client);
    wsAdded.emit('conversation:join', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const searchableBody = `${roomTag} sprint milestone ready`;
    const addedWaiter = waitForEvent<MessageView>(
      wsAdded,
      'message:new',
      (m) => m.conversationId === group.id && m.body === searchableBody,
    );
    await users.teacher.client.post<MessageView>(
      `/conversations/${group.id}/messages`,
      { body: searchableBody },
      { expectStatus: 201 },
    );
    await addedWaiter;

    const userSearch = await users.user.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(roomTag)}`,
    );
    expect(
      userSearch.messages.some(
        (m) => m.conversationId === group.id && m.body.includes(roomTag),
      ),
    ).toBe(true);

    // Owner removes users.user -> 403 on REST and 0 further WS messages
    const postRemoveLeaks: MessageView[] = [];
    wsAdded.on('message:new', (m: MessageView) => {
      if (m.conversationId === group.id) postRemoveLeaks.push(m);
    });

    await users.teacher.client.delete(
      `/conversations/${group.id}/members/${users.user.user.id}`,
    );
    await expectApiError(
      users.user.client.get(`/conversations/${group.id}/messages`),
      403,
    );

    const postRemoveBody = `${roomTag} private follow-up`;
    const memberFollowWaiter = waitForEvent<MessageView>(
      wsMember,
      'message:new',
      (m) => m.conversationId === group.id && m.body === postRemoveBody,
    );
    await users.teacher.client.post(`/conversations/${group.id}/messages`, {
      body: postRemoveBody,
    });
    await memberFollowWaiter;
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(postRemoveLeaks).toHaveLength(0);
  });

  it('Scenario 5: Multi-Stage Governance (Multi-Level Countersign + Before/Parallel Add-Sign + Delegation + Attachment + Email Fallback + Audit Trail)', async () => {
    const emailStatus = await users.labAdmin.client.get<EmailStatus>(
      '/notifications/email-status',
    );
    const emailTest = await users.labAdmin.client.post<EmailTestResult>(
      '/notifications/email-test',
      { to: 'governance@e2e.local' },
    );
    expect(typeof emailTest.sent).toBe('boolean');
    if (!emailStatus.configured) {
      expect(emailTest.sent).toBe(false);
      expect(emailTest.skipped).toBe(true);
    }

    for (const actor of [
      users.labMember,
      users.teacher,
      users.labAdmin,
      reviewer3,
      reviewer4,
      reviewer5,
    ]) {
      await actor.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { enabled: true, approvalPending: true, approvalResult: true },
      );
    }

    const approval = await users.labMember.client.post<ApprovalView>(
      '/approvals',
      {
        type: 'purchase',
        title: uniqueLabel('t4-gov-appr'),
        content: 'Multi-stage equipment governance workflow',
        steps: [
          {
            name: 'Stage 1 Committee',
            mode: 'countersign',
            approverIds: [users.teacher.user.id, users.labAdmin.user.id],
          },
          {
            name: 'Stage 2 Final',
            mode: 'single',
            approverIds: [reviewer3.user.id],
          },
        ],
      },
      { expectStatus: 201 },
    );
    registerApprovalCleanup(users.labMember.client, approval.id);

    const receipt = Buffer.from('t4-governance-budget-sheet', 'utf8');
    const att = await uploadAttachment(
      users.labMember.client,
      'approval',
      approval.id,
      receipt,
      'budget.pdf',
      'application/pdf',
    );

    // 1) Before add-sign by teacher -> reviewer4 pre-approves
    await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/add-sign`,
      {
        position: 'before',
        approverIds: [reviewer4.user.id],
        mode: 'single',
        comment: 'Compliance pre-check',
      },
    );
    const afterPre = await reviewer4.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Compliance OK' },
    );
    expect(afterPre.status).toBe('pending');

    // 2) Parallel add-sign (mode: 'countersign') adds reviewer5 to active Stage 1
    await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/add-sign`,
      {
        position: 'parallel',
        approverIds: [reviewer5.user.id],
        mode: 'countersign',
        comment: 'Add parallel safety co-signer',
      },
    );

    // 3) Teacher delegates their Stage 1 slot to reviewer4
    await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/delegate`,
      { targetUserId: reviewer4.user.id, comment: 'Delegating Stage 1' },
    );

    // All 3 Stage 1 assignees (reviewer4, labAdmin, reviewer5) approve
    await reviewer4.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Delegate co-sign OK' },
    );
    await users.labAdmin.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'LabAdmin co-sign OK' },
    );
    const afterStage1 = await reviewer5.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Parallel co-sign OK' },
    );
    expect(afterStage1.status).toBe('pending');

    // 4) Stage 2 reviewer3 downloads attachment byte-exact and finalizes approval
    const rev3Dl = await reviewer3.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(rev3Dl.buffer.equals(receipt)).toBe(true);

    const finalized = await reviewer3.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Final stage approved' },
    );
    expect(finalized.status).toBe('approved');
    expect(finalized.decidedAt).toBeTruthy();

    const detail = await users.labMember.client.get<ApprovalView>(
      `/approvals/${approval.id}`,
    );
    expect((detail.actionLogs ?? []).length).toBeGreaterThanOrEqual(6);

    const applicantNotes = await users.labMember.client.get<NotificationView[]>(
      '/notifications?take=30',
    );
    expect(
      applicantNotes.some(
        (n) => n.type === 'approval.approved' && n.link.includes(approval.id),
      ),
    ).toBe(true);

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=100');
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

  it('Scenario 6: Weekly Reporting, Announcement Broadcast & Private Personal Task Triage across Roles', async () => {
    const memberDash0 =
      await users.labMember.client.get<DashboardView>('/dashboard');
    const userDash0 = await users.user.client.get<DashboardView>('/dashboard');
    const teacherDash0 =
      await users.teacher.client.get<DashboardView>('/dashboard');

    // 1) Teacher publishes announcement -> both labMember & user see unreadAnnouncements +1
    const ann = await users.teacher.client.post<AnnouncementView>(
      '/announcements',
      {
        title: uniqueLabel('t4-ann'),
        content: 'Weekly lab all-hands Friday 15:00.',
      },
      { expectStatus: 201 },
    );
    cleanup.registerAnnouncementDelete(adminClient, ann.id);

    const memberDashAnn =
      await users.labMember.client.get<DashboardView>('/dashboard');
    const userDashAnn =
      await users.user.client.get<DashboardView>('/dashboard');
    expect(memberDashAnn.unreadAnnouncements).toBe(
      memberDash0.unreadAnnouncements + 1,
    );
    expect(userDashAnn.unreadAnnouncements).toBe(
      userDash0.unreadAnnouncements + 1,
    );

    // labMember reads announcement -> unreadAnnouncements decrements; user stays unread
    const readAnn = await users.labMember.client.get<AnnouncementView>(
      `/announcements/${ann.id}`,
    );
    expect(readAnn.unread).toBe(false);

    // 2) labMember triages personal tasks (1 overdue -> done, 1 future) & user creates private task
    const ptOverdue = await users.labMember.client.post<PersonalTaskView>(
      '/personal-tasks',
      {
        title: uniqueLabel('t4-pt-ov'),
        dueDate: '2020-01-01',
      },
      { expectStatus: 201 },
    );
    cleanup.registerPersonalTaskDelete(users.labMember.client, ptOverdue.id);
    expect(ptOverdue.overdue).toBe(true);

    const ptFuture = await users.labMember.client.post<PersonalTaskView>(
      '/personal-tasks',
      {
        title: uniqueLabel('t4-pt-fut'),
        dueDate: '2099-12-31',
      },
      { expectStatus: 201 },
    );
    cleanup.registerPersonalTaskDelete(users.labMember.client, ptFuture.id);

    const userPtTag = `t4upt${RUN_ID}s6`;
    const userPt = await users.user.client.post<PersonalTaskView>(
      '/personal-tasks',
      { title: `${userPtTag} private` },
      { expectStatus: 201 },
    );
    cleanup.registerPersonalTaskDelete(users.user.client, userPt.id);

    await users.labMember.client.patch<PersonalTaskView>(
      `/personal-tasks/${ptOverdue.id}`,
      { status: 'doing' },
    );
    const ptDone = await users.labMember.client.patch<PersonalTaskView>(
      `/personal-tasks/${ptOverdue.id}`,
      { status: 'done' },
    );
    expect(ptDone.overdue).toBe(false);

    // Personal tasks remain strictly isolated per owner
    const memberSearch = await users.labMember.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(userPtTag)}`,
    );
    expect(memberSearch.personalTasks.some((t) => t.id === userPt.id)).toBe(
      false,
    );

    // 3) Weekly report submission & recipient read tracking
    await users.teacher.client.patch<EmailPreferences>(
      '/notifications/email-preferences',
      { enabled: true, reportReceived: true },
    );

    const report = await users.labMember.client.post<ReportView>(
      '/reports',
      {
        title: uniqueLabel('t4-weekly-rep'),
        content: 'Completed triage and sprint milestones.',
        periodStart: isoDateOffset(-7),
        periodEnd: isoDateOffset(0),
        recipientId: users.teacher.user.id,
      },
      { expectStatus: 201 },
    );
    expect(report.readAt).toBeNull();

    const teacherNotes = await users.teacher.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      teacherNotes.some(
        (n) => n.type === 'report.received' && n.link.includes(report.id),
      ),
    ).toBe(true);

    const teacherDashUnread =
      await users.teacher.client.get<DashboardView>('/dashboard');
    expect(teacherDashUnread.unreadReports).toBe(
      teacherDash0.unreadReports + 1,
    );

    const readReport = await users.teacher.client.get<ReportView>(
      `/reports/${report.id}`,
    );
    expect(readReport.readAt).toBeTruthy();

    const teacherDashAfter =
      await users.teacher.client.get<DashboardView>('/dashboard');
    expect(teacherDashAfter.unreadReports).toBe(teacherDash0.unreadReports);

    // 4) lab_admin cleans up announcement
    const delAnn = await users.labAdmin.client.delete<{ ok: true }>(
      `/announcements/${ann.id}`,
    );
    expect(delAnn).toEqual({ ok: true });
  });
});
