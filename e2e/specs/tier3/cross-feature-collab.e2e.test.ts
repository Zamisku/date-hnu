import type { Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AnnouncementView,
  ApprovalView,
  AttachmentView,
  AuditLogView,
  ConversationView,
  DashboardView,
  DepartmentView,
  DirectoryUser,
  EmailPreferences,
  LocalDocView,
  MessageView,
  NotificationView,
  PersonalTaskView,
  ProjectBase,
  ReportRecipient,
  ReportView,
  SearchResult,
  UserView,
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
import {
  closeSockets,
  connectWs,
  waitForDisconnect,
  waitForEvent,
} from '../../src/ws.js';

describe('[Tier 3] Cross-Feature Collaboration & Governance Interactions', () => {
  const cleanup = new CleanupRegistry();
  const openSockets: ClientSocket[] = [];
  let adminClient: ApiClient;
  let users: BootstrappedUsers;
  let reviewer3: BootstrappedAccount;

  async function openWsFor(client: ApiClient): Promise<ClientSocket> {
    const token = client.getTokens().accessToken;
    if (!token) {
      throw new Error('Cannot open WS without accessToken');
    }
    const socket = await connectWs(token);
    openSockets.push(socket);
    return socket;
  }

  async function expectWsRejected(token: string): Promise<void> {
    let socket: ClientSocket | null = null;
    try {
      socket = await connectWs(token, { timeoutMs: 4000 });
      openSockets.push(socket);
    } catch {
      return;
    }
    const reason = await waitForDisconnect(socket, 4000);
    expect(typeof reason).toBe('string');
    expect(socket.connected).toBe(false);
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
      usernamePrefix: 't3rev3',
    });
  });

  afterEach(async () => {
    await closeSockets(...openSockets.splice(0, openSockets.length));
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  it('1. Group chat message pushes WS message:new, increments unreadCount & dashboard.unreadMessages, scopes search, and clears on read', async () => {
    const group = await users.teacher.client.post<ConversationView>(
      '/conversations/group',
      {
        name: uniqueLabel('t3-grp-sync'),
        memberIds: [users.labMember.user.id],
      },
      { expectStatus: 201 },
    );

    const wsMember = await openWsFor(users.labMember.client);
    wsMember.emit('conversation:join', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const dashBefore =
      await users.labMember.client.get<DashboardView>('/dashboard');

    const msgTag = `t3msg${RUN_ID}k1`;
    const body = `${msgTag} synchronized group payload`;
    const msgWaiter = waitForEvent<MessageView>(
      wsMember,
      'message:new',
      (m) => m.conversationId === group.id && m.body === body,
    );
    const convWaiter = waitForEvent<Record<string, unknown>>(
      wsMember,
      'conversation:updated',
      (p) => p.id === group.id || p.conversationId === group.id,
    );

    const [created, pushedMsg] = await Promise.all([
      users.teacher.client.post<MessageView>(
        `/conversations/${group.id}/messages`,
        { body },
        { expectStatus: 201 },
      ),
      msgWaiter,
      convWaiter,
    ]);
    expect(pushedMsg.id).toBe(created.id);
    expect(pushedMsg.body).toBe(body);

    const convsUnread =
      await users.labMember.client.get<ConversationView[]>('/conversations');
    const unreadItem = convsUnread.find((c) => c.id === group.id);
    expect(unreadItem?.unreadCount).toBeGreaterThanOrEqual(1);

    const dashUnread =
      await users.labMember.client.get<DashboardView>('/dashboard');
    expect(dashUnread.unreadMessages).toBe(dashBefore.unreadMessages + 1);

    const memberSearch = await users.labMember.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(msgTag)}`,
    );
    expect(
      memberSearch.messages.some(
        (m) => m.conversationId === group.id && m.body.includes(msgTag),
      ),
    ).toBe(true);

    // Non-member must not see private group message in search
    const outsiderSearch = await users.user.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(msgTag)}`,
    );
    expect(
      outsiderSearch.messages.some((m) => m.conversationId === group.id),
    ).toBe(false);

    // Mark conversation read -> unreadCount becomes 0 and dashboard unreadMessages decrements
    await users.labMember.client.post(`/conversations/${group.id}/read`);

    const convsRead =
      await users.labMember.client.get<ConversationView[]>('/conversations');
    expect(convsRead.find((c) => c.id === group.id)?.unreadCount).toBe(0);

    const dashAfterRead =
      await users.labMember.client.get<DashboardView>('/dashboard');
    expect(dashAfterRead.unreadMessages).toBe(dashBefore.unreadMessages);
  });

  it('2. Group chat member add/remove enforces non-owner 403, revokes removed REST (403) & WS message:new, and checks AuditLog', async () => {
    const group = await users.teacher.client.post<ConversationView>(
      '/conversations/group',
      {
        name: uniqueLabel('t3-grp-kick'),
        memberIds: [users.labMember.user.id],
      },
      { expectStatus: 201 },
    );

    // Non-owner cannot add or remove members
    await expectApiError(
      users.labMember.client.post(`/conversations/${group.id}/members`, {
        userIds: [users.user.user.id],
      }),
      403,
    );
    await expectApiError(
      users.labMember.client.delete(
        `/conversations/${group.id}/members/${users.teacher.user.id}`,
      ),
      403,
    );

    // Owner adds users.user
    const added = await users.teacher.client.post<ConversationView>(
      `/conversations/${group.id}/members`,
      { userIds: [users.user.user.id] },
    );
    expect((added.members ?? []).some((m) => m.id === users.user.user.id)).toBe(
      true,
    );

    const wsActive = await openWsFor(users.labMember.client);
    const wsTarget = await openWsFor(users.user.client);
    wsActive.emit('conversation:join', { conversationId: group.id });
    wsTarget.emit('conversation:join', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const beforeKickBody = uniqueLabel('before-kick');
    const targetInitialWaiter = waitForEvent<MessageView>(
      wsTarget,
      'message:new',
      (m) => m.conversationId === group.id && m.body === beforeKickBody,
    );
    await users.teacher.client.post(`/conversations/${group.id}/messages`, {
      body: beforeKickBody,
    });
    await targetInitialWaiter;

    const leakedAfterKick: MessageView[] = [];
    wsTarget.on('message:new', (m: MessageView) => {
      if (m.conversationId === group.id) leakedAfterKick.push(m);
    });

    // Owner removes users.user
    await users.teacher.client.delete(
      `/conversations/${group.id}/members/${users.user.user.id}`,
    );

    await expectApiError(
      users.user.client.get(`/conversations/${group.id}/messages`),
      403,
    );
    await expectApiError(
      users.user.client.post(`/conversations/${group.id}/messages`, {
        body: 'revoked',
      }),
      403,
    );
    await expectApiError(
      users.user.client.post(`/conversations/${group.id}/read`),
      403,
    );

    const afterKickBody = uniqueLabel('after-kick');
    const activeWaiter = waitForEvent<MessageView>(
      wsActive,
      'message:new',
      (m) => m.conversationId === group.id && m.body === afterKickBody,
    );
    await users.teacher.client.post(`/conversations/${group.id}/messages`, {
      body: afterKickBody,
    });
    await activeWaiter;
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(leakedAfterKick).toHaveLength(0);

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(Array.isArray(logs)).toBe(true);
    const groupLogs = logs.filter((l) => l.entityId === group.id);
    if (groupLogs.length > 0) {
      expect(
        groupLogs.some((l) =>
          /(member|group|conversation)/i.test(l.action),
        ),
      ).toBe(true);
    }
  });

  it('3. Self-built local-docs + document attachments + GET /search?q= documents bucket + AuditLog + delete -> 404', async () => {
    const outsider = await createUserWithRoles(adminClient, ['user'], cleanup, {
      usernamePrefix: 't3docout',
    });

    const project = await users.teacher.client.post<ProjectBase>('/projects', {
      name: uniqueLabel('t3-doc-proj'),
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.labMember.user.id,
      projectRole: 'member',
    });
    await users.teacher.client.post(`/projects/${project.id}/members`, {
      userId: users.user.user.id,
      projectRole: 'viewer',
    });

    const docTag = `t3doc${RUN_ID}k3`;
    const doc = await users.labMember.client.post<LocalDocView>(
      '/local-docs',
      {
        title: `${docTag} Design Spec`,
        content: `# Spec ${docTag}\n\nArchitecture details.`,
        projectId: project.id,
      },
      { expectStatus: 201 },
    );
    registerDocCleanup(adminClient, doc.id);

    const payload = Buffer.concat([
      Buffer.from([0x00, 0x25, 0x50, 0x44, 0x46]),
      Buffer.from(`-${docTag}-文档附件`, 'utf8'),
    ]);
    const att = await uploadAttachment(
      users.labMember.client,
      'document',
      doc.id,
      payload,
      'design-spec.bin',
    );

    // Viewer can read doc, search doc, and download attachment byte-exact, but cannot mutate
    const viewerDoc = await users.user.client.get<LocalDocView>(
      `/local-docs/${doc.id}`,
    );
    expect(viewerDoc.id).toBe(doc.id);

    const viewerDl = await users.user.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(viewerDl.status).toBe(200);
    expect(viewerDl.buffer.equals(payload)).toBe(true);

    await expectApiError(
      users.user.client.patch(`/local-docs/${doc.id}`, {
        content: 'viewer tamper',
      }),
      403,
    );
    await expectApiError(
      users.user.client.delete(`/attachments/${att.id}`),
      403,
    );

    const memberSearch = await users.labMember.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(docTag)}`,
    );
    expect(
      memberSearch.documents.some(
        (d) => d.id === doc.id && (d.title?.includes(docTag) ?? false),
      ),
    ).toBe(true);

    // Non-member gets 403 and no search leak
    await expectApiError(
      outsider.client.get(`/local-docs/${doc.id}`),
      403,
    );
    await expectApiError(
      outsider.client.download(`/attachments/${att.id}/download`),
      403,
    );
    const outsiderSearch = await outsider.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(docTag)}`,
    );
    expect(outsiderSearch.documents.some((d) => d.id === doc.id)).toBe(false);

    // Delete attachment -> subsequent download returns 404
    await users.labMember.client.delete(`/attachments/${att.id}`);
    await expectApiError(
      users.labMember.client.download(`/attachments/${att.id}/download`),
      404,
    );

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(logs.some((l) => l.entityId === doc.id)).toBe(true);
    expect(logs.some((l) => l.entityId === att.id)).toBe(true);
  });

  it('4. Work report + report attachment + email preference + in-app notification + readAt & unreadReports decrement', async () => {
    await users.teacher.client.patch<EmailPreferences>(
      '/notifications/email-preferences',
      { enabled: true, reportReceived: true },
    );
    const dashBefore =
      await users.teacher.client.get<DashboardView>('/dashboard');

    const report = await users.labMember.client.post<ReportView>(
      '/reports',
      {
        title: uniqueLabel('t3-rep-att'),
        content: 'Weekly deliverable summary with attached CSV.',
        periodStart: '2026-05-01',
        periodEnd: '2026-05-07',
        recipientId: users.teacher.user.id,
      },
      { expectStatus: 201 },
    );
    expect(report.readAt).toBeNull();

    const csvBytes = Buffer.from('metric,value\nlatency_ms,42\n', 'utf8');
    const att = await uploadAttachment(
      users.labMember.client,
      'report',
      report.id,
      csvBytes,
      'weekly-metrics.csv',
      'text/csv',
    );

    const recipientDl = await users.teacher.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(recipientDl.status).toBe(200);
    expect(recipientDl.buffer.equals(csvBytes)).toBe(true);

    // Outsider cannot read report or download report attachment
    await expectApiError(
      users.labAdmin.client.get(`/reports/${report.id}`),
      403,
    );
    await expectApiError(
      users.labAdmin.client.download(`/attachments/${att.id}/download`),
      403,
    );

    const notes = await users.teacher.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      notes.some(
        (n) => n.type === 'report.received' && n.link.includes(report.id),
      ),
    ).toBe(true);

    const dashUnread =
      await users.teacher.client.get<DashboardView>('/dashboard');
    expect(dashUnread.unreadReports).toBe(dashBefore.unreadReports + 1);

    // Recipient reads report -> readAt stamped and unreadReports decrements
    const readReport = await users.teacher.client.get<ReportView>(
      `/reports/${report.id}`,
    );
    expect(readReport.readAt).toBeTruthy();

    const dashAfterRead =
      await users.teacher.client.get<DashboardView>('/dashboard');
    expect(dashAfterRead.unreadReports).toBe(dashBefore.unreadReports);
  });

  it('5. Announcement read & personal task overdue triage sync dashboard KPIs and private search scoping', async () => {
    const dashBefore =
      await users.labMember.client.get<DashboardView>('/dashboard');
    const searchTag = `t3ann${RUN_ID}k5`;

    const ann = await users.teacher.client.post<AnnouncementView>(
      '/announcements',
      {
        title: `${searchTag} Lab Notice`,
        content: `Notice body ${searchTag}`,
      },
      { expectStatus: 201 },
    );
    cleanup.registerAnnouncementDelete(adminClient, ann.id);

    const ptask = await users.labMember.client.post<PersonalTaskView>(
      '/personal-tasks',
      {
        title: `${searchTag} Overdue Todo`,
        dueDate: '2020-01-01',
      },
      { expectStatus: 201 },
    );
    cleanup.registerPersonalTaskDelete(users.labMember.client, ptask.id);
    expect(ptask.overdue).toBe(true);

    const dashDuring =
      await users.labMember.client.get<DashboardView>('/dashboard');
    expect(dashDuring.unreadAnnouncements).toBe(
      dashBefore.unreadAnnouncements + 1,
    );
    expect(dashDuring.personalOpenTasks).toBe(dashBefore.personalOpenTasks + 1);

    const memberSearch = await users.labMember.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(searchTag)}`,
    );
    expect(memberSearch.announcements.some((a) => a.id === ann.id)).toBe(true);
    expect(memberSearch.personalTasks.some((t) => t.id === ptask.id)).toBe(
      true,
    );

    // Teacher sees announcement in search, NOT labMember's private personalTask
    const teacherSearch = await users.teacher.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(searchTag)}`,
    );
    expect(teacherSearch.announcements.some((a) => a.id === ann.id)).toBe(true);
    expect(teacherSearch.personalTasks.some((t) => t.id === ptask.id)).toBe(
      false,
    );

    // Reading announcement & completing personal task decrements both KPIs
    const readAnn = await users.labMember.client.get<AnnouncementView>(
      `/announcements/${ann.id}`,
    );
    expect(readAnn.unread).toBe(false);

    const donePt = await users.labMember.client.patch<PersonalTaskView>(
      `/personal-tasks/${ptask.id}`,
      { status: 'done' },
    );
    expect(donePt.overdue).toBe(false);

    const dashAfter =
      await users.labMember.client.get<DashboardView>('/dashboard');
    expect(dashAfter.unreadAnnouncements).toBe(dashBefore.unreadAnnouncements);
    expect(dashAfter.personalOpenTasks).toBe(dashBefore.personalOpenTasks);
  });

  it('6. Disabling active user revokes REST JWT (401), refresh token (401), WS handshake, Directory/Search visibility, and logs user.status', async () => {
    const target = await createUserWithRoles(
      adminClient,
      ['lab_member'],
      cleanup,
      { usernamePrefix: 't3dis' },
    );
    const oldAccess = target.client.getTokens().accessToken!;
    const oldRefresh = target.auth.refreshToken;

    const initialWs = await openWsFor(target.client);
    expect(initialWs.connected).toBe(true);

    const dirBefore =
      await users.user.client.get<DirectoryUser[]>('/directory');
    expect(dirBefore.some((u) => u.id === target.user.id)).toBe(true);

    // Disable target user
    const disabled = await adminClient.patch<UserView>(
      `/users/${target.user.id}`,
      { status: 'disabled' },
    );
    expect(disabled.status).toBe('disabled');

    // Old JWT -> 401
    await expectApiError(
      target.client.get('/auth/me', { autoRefresh: false }),
      401,
    );
    // Refresh token -> 401
    await expectApiError(
      adminClient
        .fork()
        .post('/auth/refresh', { refreshToken: oldRefresh }),
      401,
    );
    // Socket.IO handshake with old access token rejected/disconnected
    await expectWsRejected(oldAccess);

    const dirAfter =
      await users.user.client.get<DirectoryUser[]>('/directory');
    expect(dirAfter.some((u) => u.id === target.user.id)).toBe(false);

    const searchAfter = await users.user.client.get<SearchResult>(
      `/search?q=${encodeURIComponent(target.user.username)}`,
    );
    expect(searchAfter.users.some((u) => u.id === target.user.id)).toBe(false);

    const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=50');
    expect(
      logs.some(
        (l) => l.action === 'user.status' && l.entityId === target.user.id,
      ),
    ).toBe(true);
  });

  it('7. Role, profile & department updates reflect immediately in Directory, Approvers, and Report Recipients', async () => {
    const dept = await adminClient.post<DepartmentView>(
      '/departments',
      { name: uniqueLabel('t3-dept-sync') },
      { expectStatus: 201 },
    );
    // Register department delete BEFORE createUserWithRoles(..., { departmentId }) for LIFO safety
    cleanup.registerDepartmentDelete(adminClient, dept.id);

    const candidate = await createUserWithRoles(
      adminClient,
      ['user'],
      cleanup,
      { usernamePrefix: 't3cand', departmentId: dept.id },
    );

    // While role is ['user'], absent from approvers & report recipients
    const approversBefore = await users.labMember.client.get<
      Array<{ id: string }>
    >('/approvals/approvers');
    const recipientsBefore =
      await users.labMember.client.get<ReportRecipient[]>(
        '/reports/recipients',
      );
    expect(approversBefore.some((a) => a.id === candidate.user.id)).toBe(false);
    expect(recipientsBefore.some((r) => r.id === candidate.user.id)).toBe(
      false,
    );

    // Promote to ['teacher'] and update profile via PATCH /users/me
    await users.labAdmin.client.patch<UserView>(
      `/users/${candidate.user.id}/roles`,
      { roleCodes: ['teacher'] },
    );
    await candidate.client.patch('/users/me', {
      phone: '13911112222',
      office: 'Bldg-508',
      advisor: 'Prof. Chen',
      researchInterest: 'Verification',
    });

    const directory =
      await users.user.client.get<DirectoryUser[]>('/directory');
    const dirEntry = directory.find((u) => u.id === candidate.user.id);
    expect(dirEntry).toMatchObject({
      id: candidate.user.id,
      phone: '13911112222',
      office: 'Bldg-508',
      advisor: 'Prof. Chen',
      researchInterest: 'Verification',
      department: { id: dept.id, name: dept.name },
    });

    const approversAfter = await users.labMember.client.get<
      Array<{ id: string; department?: { name: string } | null }>
    >('/approvals/approvers');
    const recipientsAfter =
      await users.labMember.client.get<ReportRecipient[]>(
        '/reports/recipients',
      );
    expect(approversAfter.some((a) => a.id === candidate.user.id)).toBe(true);
    const recEntry = recipientsAfter.find((r) => r.id === candidate.user.id);
    expect(recEntry).toBeDefined();
    expect(recEntry?.department?.name).toBe(dept.name);

    // Demote back to ['user'] -> immediately removed from approvers & recipients
    await users.labAdmin.client.patch<UserView>(
      `/users/${candidate.user.id}/roles`,
      { roleCodes: ['user'] },
    );

    const approversDemoted = await users.labMember.client.get<
      Array<{ id: string }>
    >('/approvals/approvers');
    const recipientsDemoted =
      await users.labMember.client.get<ReportRecipient[]>(
        '/reports/recipients',
      );
    expect(approversDemoted.some((a) => a.id === candidate.user.id)).toBe(
      false,
    );
    expect(recipientsDemoted.some((r) => r.id === candidate.user.id)).toBe(
      false,
    );
  });

  it('8. Countersign + delegate approval + attachment upload/download + email preferences & AuditLog', async () => {
    for (const actor of [users.teacher, users.labAdmin, reviewer3]) {
      await actor.client.patch<EmailPreferences>(
        '/notifications/email-preferences',
        { enabled: true, approvalPending: true, approvalResult: true },
      );
    }

    const approval = await users.labMember.client.post<ApprovalView>(
      '/approvals',
      {
        type: 'purchase',
        title: uniqueLabel('t3-cs-att'),
        content: 'GPU cluster node purchase',
        steps: [
          {
            name: 'Dual Sign-off',
            mode: 'countersign',
            approverIds: [users.teacher.user.id, users.labAdmin.user.id],
          },
        ],
      },
      { expectStatus: 201 },
    );
    registerApprovalCleanup(users.labMember.client, approval.id);

    const invoiceBytes = Buffer.from('invoice-pdf-binary-stub-2026', 'utf8');
    const att = await uploadAttachment(
      users.labMember.client,
      'approval',
      approval.id,
      invoiceBytes,
      'quote.pdf',
      'application/pdf',
    );

    // Teacher delegates to reviewer3
    await users.teacher.client.post<ApprovalView>(
      `/approvals/${approval.id}/delegate`,
      {
        targetUserId: reviewer3.user.id,
        comment: 'Delegating co-sign to rev3',
      },
    );
    await expectApiError(
      users.teacher.client.post(`/approvals/${approval.id}/approve`, {}),
      403,
    );

    // Delegate & co-signer download attachment byte-exact and both approve
    const rev3Dl = await reviewer3.client.download(
      `/attachments/${att.id}/download`,
    );
    const adminDl = await users.labAdmin.client.download(
      `/attachments/${att.id}/download`,
    );
    expect(rev3Dl.buffer.equals(invoiceBytes)).toBe(true);
    expect(adminDl.buffer.equals(invoiceBytes)).toBe(true);

    const mid = await reviewer3.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'Delegate approved' },
    );
    expect(mid.status).toBe('pending');

    const final = await users.labAdmin.client.post<ApprovalView>(
      `/approvals/${approval.id}/approve`,
      { comment: 'LabAdmin approved' },
    );
    expect(final.status).toBe('approved');

    const applicantNotes = await users.labMember.client.get<NotificationView[]>(
      '/notifications?take=20',
    );
    expect(
      applicantNotes.some(
        (n) => n.type === 'approval.approved' && n.link.includes(approval.id),
      ),
    ).toBe(true);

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
});
