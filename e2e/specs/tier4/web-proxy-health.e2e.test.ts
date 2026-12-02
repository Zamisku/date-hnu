import type { Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { E2E_CONFIG, apiRootUrl } from '../../src/config.js';
import type {
  ConversationView,
  MessageView,
  ProjectSummary,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  bootstrapUsers,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';
import { closeSockets, connectWs, waitForEvent } from '../../src/ws.js';

describe('[Tier 4][Scenario 7] Frontend Dev/Proxy & Health Check', () => {
  const cleanup = new CleanupRegistry();
  const openSockets: ClientSocket[] = [];
  let adminClient: ApiClient;
  let users: BootstrappedUsers;

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady({ requireWeb: true });
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
  });

  afterEach(async () => {
    await closeSockets(...openSockets.splice(0, openSockets.length));
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  it('1. verifies backend root health (GET /) and Swagger UI (/docs & /docs-json)', async () => {
    const rootRes = await adminClient.rawFetch(`${apiRootUrl()}/`, {
      token: null,
    });
    const rootBody = await rootRes.text();
    expect(rootRes.status).toBe(200);
    expect(rootBody).toContain('Hello World!');

    const docsHtmlRes = await adminClient.rawFetch(
      `${E2E_CONFIG.apiBaseUrl}/docs`,
      { token: null },
    );
    const docsHtmlType = docsHtmlRes.headers.get('content-type') ?? '';
    const docsHtml = await docsHtmlRes.text();
    expect(docsHtmlRes.status).toBe(200);
    expect(docsHtmlType).toContain('text/html');
    expect(docsHtml.toLowerCase()).toContain('swagger');

    const docsJsonRes = await adminClient.rawFetch(
      `${E2E_CONFIG.apiBaseUrl}/docs-json`,
      { token: null },
    );
    const docsJson = (await docsJsonRes.json()) as {
      openapi?: string;
      paths?: Record<string, unknown>;
    };
    expect(docsJsonRes.status).toBe(200);
    expect(typeof docsJson.openapi).toBe('string');
    expect(docsJson.paths && typeof docsJson.paths).toBe('object');
  });

  it('2. verifies WEB_URL serves SPA HTML on / and /login with <div id="root"></div>', async () => {
    for (const spaPath of ['/', '/login']) {
      const res = await adminClient.rawFetch(`${E2E_CONFIG.webUrl}${spaPath}`, {
        token: null,
      });
      const contentType = res.headers.get('content-type') ?? '';
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(contentType).toContain('text/html');
      expect(html).toContain('<div id="root"></div>');
    }
  });

  it('3. verifies Vite /api proxy forwards unauthenticated 401 and authenticated 200 REST requests', async () => {
    const webApi = new ApiClient(`${E2E_CONFIG.webUrl}/api`);

    await expectApiError(webApi.get('/auth/me'), 401);

    const auth = await webApi.login(
      users.labMember.user.studentNo ?? users.labMember.user.username,
      users.labMember.password,
    );
    expect(auth.user.id).toBe(users.labMember.user.id);

    const projects = await webApi.get<ProjectSummary[]>('/projects');
    expect(Array.isArray(projects)).toBe(true);

    const docsJsonRes = await webApi.rawFetch('/docs-json', { token: null });
    const docsJson = (await docsJsonRes.json()) as {
      openapi?: string;
      paths?: Record<string, unknown>;
    };
    expect(docsJsonRes.status).toBe(200);
    expect(typeof docsJson.openapi).toBe('string');
    expect(docsJson.paths && typeof docsJson.paths).toBe('object');
  });

  it('4. verifies Vite /socket.io WS proxy forwards live Socket.IO connection and real-time message:new push', async () => {
    const webTeacherApi = new ApiClient(`${E2E_CONFIG.webUrl}/api`);
    await webTeacherApi.login(
      users.teacher.user.studentNo ?? users.teacher.user.username,
      users.teacher.password,
    );

    const webMemberApi = new ApiClient(`${E2E_CONFIG.webUrl}/api`);
    const memberAuth = await webMemberApi.login(
      users.labMember.user.studentNo ?? users.labMember.user.username,
      users.labMember.password,
    );

    const group = await webTeacherApi.post<ConversationView>(
      '/conversations/group',
      {
        name: uniqueLabel('t4-web-ws-proxy'),
        memberIds: [users.labMember.user.id],
      },
      { expectStatus: 201 },
    );

    const proxiedSocket = await connectWs(memberAuth.accessToken, {
      url: E2E_CONFIG.webUrl,
    });
    openSockets.push(proxiedSocket);
    proxiedSocket.emit('conversation:join', { conversationId: group.id });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const body = uniqueLabel('web-proxy-msg');
    const msgWaiter = waitForEvent<MessageView>(
      proxiedSocket,
      'message:new',
      (m) => m.conversationId === group.id && m.body === body,
    );

    const [created, pushed] = await Promise.all([
      webTeacherApi.post<MessageView>(
        `/conversations/${group.id}/messages`,
        { body },
        { expectStatus: 201 },
      ),
      msgWaiter,
    ]);

    expect(pushed.id).toBe(created.id);
    expect(pushed.conversationId).toBe(group.id);
    expect(pushed.body).toBe(body);
  });
});
