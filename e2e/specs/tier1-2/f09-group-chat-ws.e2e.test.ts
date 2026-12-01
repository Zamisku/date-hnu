import crypto from 'node:crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  ConversationView,
  MessageView,
  NotificationView,
  ReportView,
  SearchResult,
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
import {
  closeSockets,
  connectWs,
  waitForDisconnect,
  waitForEvent,
} from '../../src/ws.js';

describe('F9: Group Chat & Socket.IO WebSocket Push', () => {
  const cleanup = new CleanupRegistry();
  const openSockets: ClientSocket[] = [];
  let adminClient: ApiClient;
  let users: BootstrappedUsers;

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

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
  });

  afterEach(async () => {
    await closeSockets(...openSockets.splice(0, openSockets.length));
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  describe('[Tier 1][F9] Happy Paths', () => {
    it('opens direct conversation idempotently and sends/lists messages over REST', async () => {
      const c1 = await users.labMember.client.post<ConversationView>(
        '/conversations',
        { userId: users.teacher.user.id },
      );
      const c2 = await users.teacher.client.post<ConversationView>(
        '/conversations',
        { userId: users.labMember.user.id },
      );
      expect(c1.id).toBe(c2.id);
      if (c1.type !== undefined) {
        expect(c1.type).toBe('direct');
      }

      const body = uniqueLabel('dm-rest');
      const sent = await users.labMember.client.post<MessageView>(
        `/conversations/${c1.id}/messages`,
        { body },
        { expectStatus: 201 },
      );
      expect(sent.body).toBe(body);
      expect(sent.senderId).toBe(users.labMember.user.id);

      const history = await users.teacher.client.get<MessageView[]>(
        `/conversations/${c1.id}/messages`,
      );
      expect(history.some((m) => m.id === sent.id && m.body === body)).toBe(
        true,
      );

      const list =
        await users.teacher.client.get<ConversationView[]>('/conversations');
      const item = list.find((c) => c.id === c1.id);
      expect(item).toBeDefined();
      if (item?.type !== undefined) {
        expect(item.type).toBe('direct');
      }
      expect(item?.lastMessage?.body ?? item?.lastBody).toBe(body);
    });

    it('creates a group conversation (201) with ownerId, members, lastMessage, and unreadCount across members', async () => {
      const groupName = uniqueLabel('grp-create');
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: groupName,
          memberIds: [users.labMember.user.id, users.labAdmin.user.id],
        },
        { expectStatus: 201 },
      );

      expect(group.type).toBe('group');
      expect(group.name).toBe(groupName);
      expect(group.ownerId).toBe(users.teacher.user.id);
      expect(Array.isArray(group.members)).toBe(true);
      const memberIds = (group.members ?? []).map((m) => m.id);
      expect(memberIds).toContain(users.teacher.user.id);
      expect(memberIds).toContain(users.labMember.user.id);
      expect(memberIds).toContain(users.labAdmin.user.id);
      if (group.unreadCount !== undefined) {
        expect(typeof group.unreadCount).toBe('number');
      }

      const memberConvs =
        await users.labMember.client.get<ConversationView[]>('/conversations');
      const found = memberConvs.find((c) => c.id === group.id);
      expect(found).toBeDefined();
      expect(found?.type).toBe('group');
      expect(found?.name).toBe(groupName);
      expect(found?.ownerId).toBe(users.teacher.user.id);
      expect(typeof found?.unreadCount).toBe('number');
    });

    it('pushes real-time message:new and conversation:updated over Socket.IO when sending via REST', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-ws-push'),
          memberIds: [users.labMember.user.id],
        },
        { expectStatus: 201 },
      );

      const wsMember = await openWsFor(users.labMember.client);
      wsMember.emit('conversation:join', { conversationId: group.id });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const text = uniqueLabel('ws-rest-msg');
      const msgWaiter = waitForEvent<MessageView>(
        wsMember,
        'message:new',
        (m) => m.conversationId === group.id && m.body === text,
      );
      const convWaiter = waitForEvent<Record<string, unknown>>(
        wsMember,
        'conversation:updated',
        (p) => p.id === group.id || p.conversationId === group.id,
      );

      const [created, pushedMsg, pushedConv] = await Promise.all([
        users.teacher.client.post<MessageView>(
          `/conversations/${group.id}/messages`,
          { body: text },
          { expectStatus: 201 },
        ),
        msgWaiter,
        convWaiter,
      ]);

      expect(pushedMsg.id).toBe(created.id);
      expect(pushedMsg.body).toBe(text);
      expect(pushedMsg.senderId).toBe(users.teacher.user.id);
      expect(pushedConv.id ?? pushedConv.conversationId).toBe(group.id);
    });

    it('supports WS conversation:join + message:send and persists message in GET /conversations/:id/messages', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-ws-send'),
          memberIds: [users.labMember.user.id],
        },
        { expectStatus: 201 },
      );

      const wsSender = await openWsFor(users.labMember.client);
      const wsReceiver = await openWsFor(users.teacher.client);
      wsSender.emit('conversation:join', { conversationId: group.id });
      wsReceiver.emit('conversation:join', { conversationId: group.id });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const wsBody = uniqueLabel('ws-client-emit');
      const recvWaiter = waitForEvent<MessageView>(
        wsReceiver,
        'message:new',
        (m) => m.conversationId === group.id && m.body === wsBody,
      );

      wsSender.emit('message:send', {
        conversationId: group.id,
        body: wsBody,
      });

      const delivered = await recvWaiter;
      expect(delivered.body).toBe(wsBody);
      expect(delivered.senderId).toBe(users.labMember.user.id);

      const messages = await users.teacher.client.get<MessageView[]>(
        `/conversations/${group.id}/messages`,
      );
      expect(messages.some((m) => m.body === wsBody)).toBe(true);
    });

    it('tracks per-member read state via REST & WS conversation:read and pushes notification:new', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-read'),
          memberIds: [users.labMember.user.id, users.labAdmin.user.id],
        },
        { expectStatus: 201 },
      );

      await users.teacher.client.post<MessageView>(
        `/conversations/${group.id}/messages`,
        { body: uniqueLabel('unread-1') },
      );

      const memberListBefore =
        await users.labMember.client.get<ConversationView[]>('/conversations');
      const adminListBefore =
        await users.labAdmin.client.get<ConversationView[]>('/conversations');
      expect(
        memberListBefore.find((c) => c.id === group.id)?.unreadCount,
      ).toBeGreaterThanOrEqual(1);
      expect(
        adminListBefore.find((c) => c.id === group.id)?.unreadCount,
      ).toBeGreaterThanOrEqual(1);

      // labMember marks read via REST; labAdmin remains unread
      await users.labMember.client.post(`/conversations/${group.id}/read`);

      const memberListAfter =
        await users.labMember.client.get<ConversationView[]>('/conversations');
      const adminListStillUnread =
        await users.labAdmin.client.get<ConversationView[]>('/conversations');
      expect(
        memberListAfter.find((c) => c.id === group.id)?.unreadCount,
      ).toBe(0);
      expect(
        adminListStillUnread.find((c) => c.id === group.id)?.unreadCount,
      ).toBeGreaterThanOrEqual(1);

      // labAdmin marks read via WS conversation:read
      const wsAdmin = await openWsFor(users.labAdmin.client);
      wsAdmin.emit('conversation:read', { conversationId: group.id });
      await new Promise((resolve) => setTimeout(resolve, 150));

      const adminListAfterWs =
        await users.labAdmin.client.get<ConversationView[]>('/conversations');
      expect(
        adminListAfterWs.find((c) => c.id === group.id)?.unreadCount,
      ).toBe(0);

      // Online member receives notification:new push on NotificationsService.notify
      const notifWaiter = waitForEvent<NotificationView>(
        wsAdmin,
        'notification:new',
        (n) => n.type === 'report.received',
      );
      const [report, pushedNotif] = await Promise.all([
        users.labMember.client.post<ReportView>('/reports', {
          title: uniqueLabel('ws-notif-rep'),
          content: 'Verify WS notification:new push',
          recipientId: users.labAdmin.user.id,
        }),
        notifWaiter,
      ]);
      expect(pushedNotif.type).toBe('report.received');
      expect(pushedNotif.link).toContain(report.id);
    });

    it('supports owner adding/removing members, member self-leave, and GET /search?q= indexing', async () => {
      const searchTag = `gchat${RUN_ID}s1`;
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-mgmt'),
          memberIds: [users.labMember.user.id],
        },
        { expectStatus: 201 },
      );

      const added = await users.teacher.client.post<ConversationView>(
        `/conversations/${group.id}/members`,
        { userIds: [users.user.user.id, users.labAdmin.user.id] },
      );
      const addedIds = (added.members ?? []).map((m) => m.id);
      expect(addedIds).toContain(users.user.user.id);
      expect(addedIds).toContain(users.labAdmin.user.id);

      const userMsg = await users.user.client.post<MessageView>(
        `/conversations/${group.id}/messages`,
        { body: `${searchTag} group search hit` },
        { expectStatus: 201 },
      );
      expect(userMsg.senderId).toBe(users.user.user.id);

      const searchRes = await users.labAdmin.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(searchTag)}`,
      );
      expect(
        searchRes.messages.some(
          (m) =>
            m.conversationId === group.id && m.body.includes(searchTag),
        ),
      ).toBe(true);

      // Owner removes users.user
      await users.teacher.client.delete(
        `/conversations/${group.id}/members/${users.user.user.id}`,
      );

      // Self-leave by users.labAdmin
      await users.labAdmin.client.delete(
        `/conversations/${group.id}/members/${users.labAdmin.user.id}`,
      );

      const ownerConvs =
        await users.teacher.client.get<ConversationView[]>('/conversations');
      const remaining =
        ownerConvs
          .find((c) => c.id === group.id)
          ?.members?.map((m) => m.id) ?? [];
      expect(remaining).toContain(users.teacher.user.id);
      expect(remaining).toContain(users.labMember.user.id);
      expect(remaining).not.toContain(users.user.user.id);
      expect(remaining).not.toContain(users.labAdmin.user.id);
    });
  });

  describe('[Tier 2][F9] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('rejects unauthenticated and invalid-JWT WebSocket handshakes', async () => {
      await expectWsRejected('');
      await expectWsRejected('not.a.valid.jwt');
    });

    it('rejects WebSocket handshake for disabled users', async () => {
      const victim = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: 'wsdis' },
      );
      const token = victim.client.getTokens().accessToken!;
      await adminClient.patch(`/users/${victim.user.id}`, {
        status: 'disabled',
      });

      await expectWsRejected(token);
    });

    it('rejects non-member HTTP access (403) and blocks non-member WS conversation:join from receiving message:new', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-iso'),
          memberIds: [users.labMember.user.id],
        },
        { expectStatus: 201 },
      );

      await expectApiError(
        users.user.client.get(`/conversations/${group.id}/messages`),
        403,
      );
      await expectApiError(
        users.user.client.post(`/conversations/${group.id}/messages`, {
          body: 'intruder',
        }),
        403,
      );
      await expectApiError(
        users.user.client.post(`/conversations/${group.id}/read`),
        403,
      );

      const wsMember = await openWsFor(users.labMember.client);
      const wsOutsider = await openWsFor(users.user.client);

      const leaked: MessageView[] = [];
      wsOutsider.on('message:new', (msg: MessageView) => {
        if (msg.conversationId === group.id) {
          leaked.push(msg);
        }
      });

      wsOutsider.emit('conversation:join', { conversationId: group.id });
      wsMember.emit('conversation:join', { conversationId: group.id });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const secretBody = uniqueLabel('secret-msg');
      const memberWaiter = waitForEvent<MessageView>(
        wsMember,
        'message:new',
        (m) => m.conversationId === group.id && m.body === secretBody,
      );
      await users.teacher.client.post(`/conversations/${group.id}/messages`, {
        body: secretBody,
      });
      await memberWaiter;
      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(leaked).toHaveLength(0);
    });

    it('rejects non-owner adding members or removing another member (403)', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-owner-rbac'),
          memberIds: [users.labMember.user.id, users.labAdmin.user.id],
        },
        { expectStatus: 201 },
      );

      await expectApiError(
        users.labMember.client.post(`/conversations/${group.id}/members`, {
          userIds: [users.user.user.id],
        }),
        403,
      );

      await expectApiError(
        users.labMember.client.delete(
          `/conversations/${group.id}/members/${users.labAdmin.user.id}`,
        ),
        403,
      );

      await expectApiError(
        users.user.client.post(`/conversations/${group.id}/members`, {
          userIds: [users.user.user.id],
        }),
        403,
      );
    });

    it('rejects invalid message bodies, invalid group DTOs, unknown DTO keys, and non-UUID :id (400)', async () => {
      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-val'),
          memberIds: [users.labMember.user.id],
        },
        { expectStatus: 201 },
      );

      await expectApiError(
        users.teacher.client.post(`/conversations/${group.id}/messages`, {
          body: '   ',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/conversations/${group.id}/messages`, {
          body: 'x'.repeat(2001),
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post(`/conversations/${group.id}/messages`, {
          body: 'ok',
          extraField: 'forbidNonWhitelisted',
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/conversations/group', {
          name: '   ',
          memberIds: [users.labMember.user.id],
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/conversations/group', {
          name: 'empty-members',
          memberIds: [],
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.post('/conversations/group', {
          name: 'extra-prop',
          memberIds: [users.labMember.user.id],
          unexpected: true,
        }),
        400,
      );
      await expectApiError(
        users.teacher.client.get('/conversations/not-a-uuid/messages'),
        400,
      );
    });

    it('rejects self-direct chat (400), missing/disabled target user (404), and revokes removed member access & WS pushes', async () => {
      await expectApiError(
        users.labMember.client.post('/conversations', {
          userId: users.labMember.user.id,
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/conversations', {
          userId: crypto.randomUUID(),
        }),
        404,
      );

      const disabledTarget = await createUserWithRoles(
        adminClient,
        ['user'],
        cleanup,
        { usernamePrefix: 'chatdis' },
      );
      await adminClient.patch(`/users/${disabledTarget.user.id}`, {
        status: 'disabled',
      });
      await expectApiError(
        users.labMember.client.post('/conversations', {
          userId: disabledTarget.user.id,
        }),
        404,
      );

      const group = await users.teacher.client.post<ConversationView>(
        '/conversations/group',
        {
          name: uniqueLabel('grp-remove-ws'),
          memberIds: [users.labMember.user.id, users.user.user.id],
        },
        { expectStatus: 201 },
      );

      const wsRemoved = await openWsFor(users.user.client);
      const wsActive = await openWsFor(users.labMember.client);
      wsRemoved.emit('conversation:join', { conversationId: group.id });
      wsActive.emit('conversation:join', { conversationId: group.id });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const receivedAfterRemoval: MessageView[] = [];
      wsRemoved.on('message:new', (msg: MessageView) => {
        if (msg.conversationId === group.id) {
          receivedAfterRemoval.push(msg);
        }
      });

      await users.teacher.client.delete(
        `/conversations/${group.id}/members/${users.user.user.id}`,
      );

      await expectApiError(
        users.user.client.get(`/conversations/${group.id}/messages`),
        403,
      );
      await expectApiError(
        users.user.client.post(`/conversations/${group.id}/messages`, {
          body: 'still-here?',
        }),
        403,
      );

      const postRemovalMsg = uniqueLabel('after-kick');
      const activeWaiter = waitForEvent<MessageView>(
        wsActive,
        'message:new',
        (m) => m.conversationId === group.id && m.body === postRemovalMsg,
      );
      await users.teacher.client.post(`/conversations/${group.id}/messages`, {
        body: postRemovalMsg,
      });
      await activeWaiter;
      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(receivedAfterRemoval).toHaveLength(0);
    });
  });
});
