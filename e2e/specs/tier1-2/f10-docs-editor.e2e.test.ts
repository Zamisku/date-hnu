import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditLogView,
  LocalDocView,
  ProjectBase,
  SearchResult,
} from '../../src/contracts.js';
import {
  type BootstrappedUsers,
  CleanupRegistry,
  RUN_ID,
  bootstrapUsers,
  uniqueLabel,
} from '../../src/fixtures.js';
import { ApiClient, ApiError, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F10: Self-Built Docs Editor & Preserved GitHub Read-Only Docs', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;
  let users: BootstrappedUsers;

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

  beforeAll(async () => {
    const ctx = await ensureLiveStackReady();
    adminClient = ctx.adminClient;
    users = await bootstrapUsers(adminClient, cleanup);
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  describe('[Tier 1][F10] Happy Paths', () => {
    it('supports workspace-scoped local doc CRUD (POST/GET/PATCH/DELETE /local-docs)', async () => {
      const title = uniqueLabel('ws-doc');
      const content = '# Workspace Spec\n\nInitial markdown body.';
      const created = await users.user.client.post<LocalDocView>(
        '/local-docs',
        { title, content },
        { expectStatus: 201 },
      );
      registerDocCleanup(users.user.client, created.id);

      expect(created.title).toBe(title);
      expect(created.content).toBe(content);
      expect(created.projectId).toBeNull();
      expect(created.authorId).toBe(users.user.user.id);

      const list = await users.labMember.client.get<LocalDocView[]>('/local-docs');
      expect(list.some((d) => d.id === created.id && d.title === title)).toBe(
        true,
      );

      const detail = await users.labMember.client.get<LocalDocView>(
        `/local-docs/${created.id}`,
      );
      expect(detail.id).toBe(created.id);
      expect(detail.content).toBe(content);

      const updatedTitle = uniqueLabel('ws-doc-upd');
      const updatedContent = '## Updated Markdown\n\n- item 1';
      const patched = await users.user.client.patch<LocalDocView>(
        `/local-docs/${created.id}`,
        { title: updatedTitle, content: updatedContent },
      );
      expect(patched.title).toBe(updatedTitle);
      expect(patched.content).toBe(updatedContent);

      await users.user.client.delete(`/local-docs/${created.id}`);
      await expectApiError(
        users.user.client.get(`/local-docs/${created.id}`),
        404,
      );
    });

    it('supports project-scoped local doc CRUD by owner/member and read access by viewer & view_all', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('doc-proj'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });

      const ownerDoc = await users.teacher.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('pdoc-owner'),
          content: 'Owner project doc',
          projectId: project.id,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, ownerDoc.id);
      expect(ownerDoc.projectId).toBe(project.id);

      const memberDoc = await users.labMember.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('pdoc-member'),
          content: 'Member project doc',
          projectId: project.id,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, memberDoc.id);

      const memberEdited = await users.labMember.client.patch<LocalDocView>(
        `/local-docs/${ownerDoc.id}`,
        { content: 'Edited by member' },
      );
      expect(memberEdited.content).toBe('Edited by member');

      const projDocs = await users.user.client.get<LocalDocView[]>(
        `/local-docs?projectId=${project.id}`,
      );
      expect(projDocs.some((d) => d.id === ownerDoc.id)).toBe(true);
      expect(projDocs.some((d) => d.id === memberDoc.id)).toBe(true);
      expect(projDocs.every((d) => d.projectId === project.id)).toBe(true);

      const viewerRead = await users.user.client.get<LocalDocView>(
        `/local-docs/${memberDoc.id}`,
      );
      expect(viewerRead.id).toBe(memberDoc.id);

      // labAdmin holds project.view_all without project membership
      const viewAllRead = await users.labAdmin.client.get<LocalDocView>(
        `/local-docs/${ownerDoc.id}`,
      );
      expect(viewAllRead.id).toBe(ownerDoc.id);
    });

    it('writes AuditLog entries for local doc lifecycle and indexes local docs in GET /search?q=', async () => {
      const searchTag = `ldoc${RUN_ID}k1`;
      const doc = await users.labMember.client.post<LocalDocView>(
        '/local-docs',
        {
          title: `${searchTag} Architecture Notes`,
          content: `Details for ${searchTag}`,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(users.labMember.client, doc.id);

      await users.labMember.client.patch<LocalDocView>(
        `/local-docs/${doc.id}`,
        { content: `Updated details for ${searchTag}` },
      );

      const searchRes = await users.user.client.get<SearchResult>(
        `/search?q=${encodeURIComponent(searchTag)}`,
      );
      expect(
        searchRes.documents.some(
          (d) =>
            d.id === doc.id &&
            (d.title?.includes(searchTag) || d.name?.includes(searchTag)),
        ),
      ).toBe(true);

      await users.labMember.client.delete(`/local-docs/${doc.id}`);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=30');
      const docLogs = logs.filter((l) => l.entityId === doc.id);
      expect(docLogs.length).toBeGreaterThanOrEqual(2);
    });

    it('preserves GitHub read-only GET /docs listing scoped by membership and project.view_all', async () => {
      const linkedProj = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gh-linked') },
      );
      await users.labMember.client.patch(`/projects/${linkedProj.id}`, {
        githubRepo: 'octocat/Hello-World',
      });

      const unlinkedProj = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gh-unlinked') },
      );

      const memberDocs =
        await users.labMember.client.get<
          Array<{ id: string; name: string; githubRepo: string }>
        >('/docs');
      expect(
        memberDocs.some(
          (d) =>
            d.id === linkedProj.id && d.githubRepo === 'octocat/Hello-World',
        ),
      ).toBe(true);
      expect(memberDocs.some((d) => d.id === unlinkedProj.id)).toBe(false);

      const teacherDocs =
        await users.teacher.client.get<
          Array<{ id: string; name: string; githubRepo: string }>
        >('/docs');
      expect(teacherDocs.some((d) => d.id === linkedProj.id)).toBe(true);

      const outsiderDocs =
        await users.user.client.get<
          Array<{ id: string; name: string; githubRepo: string }>
        >('/docs');
      expect(outsiderDocs.some((d) => d.id === linkedProj.id)).toBe(false);
    });

    it('preserves GitHub readme/docs endpoints safely without 500 when githubRepo empty or GITHUB_TOKEN unset', async () => {
      const unlinked = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gh-empty') },
      );
      await expectApiError(
        users.labMember.client.get(`/projects/${unlinked.id}/readme`),
        404,
      );
      await expectApiError(
        users.labMember.client.get(`/projects/${unlinked.id}/docs`),
        404,
      );

      const linked = await users.labMember.client.post<ProjectBase>(
        '/projects',
        { name: uniqueLabel('gh-safe') },
      );
      await users.labMember.client.patch(`/projects/${linked.id}`, {
        githubRepo: 'octocat/Hello-World',
      });

      for (const path of [
        `/projects/${linked.id}/readme`,
        `/projects/${linked.id}/docs`,
        `/projects/${linked.id}/docs/file?path=README.md`,
      ]) {
        const res = await users.labMember.client.rawFetch(path);
        expect(res.status).not.toBe(500);
        expect([200, 404, 502, 503]).toContain(res.status);
        await res.body?.cancel().catch(() => {});
      }
    });
  });

  describe('[Tier 2][F10] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('forbids unauthorized non-member reading private project local docs (403)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('doc-priv'),
      });
      const doc = await users.teacher.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('priv-doc'),
          content: 'Restricted content',
          projectId: project.id,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, doc.id);

      await expectApiError(
        users.user.client.get(`/local-docs/${doc.id}`),
        403,
      );
      await expectApiError(
        users.labMember.client.get(`/local-docs/${doc.id}`),
        403,
      );
    });

    it('forbids project viewer and non-member (including project.view_all) from creating or editing project docs (403)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('doc-wguard'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });
      const doc = await users.teacher.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('wguard-doc'),
          content: 'Owner only',
          projectId: project.id,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, doc.id);

      for (const actor of [users.user.client, users.labAdmin.client]) {
        await expectApiError(
          actor.post('/local-docs', {
            title: 'unauthorized-create',
            content: 'no write',
            projectId: project.id,
          }),
          403,
        );
        await expectApiError(
          actor.patch(`/local-docs/${doc.id}`, { content: 'hijacked' }),
          403,
        );
      }
    });

    it('forbids non-author workspace edits/deletes and non-owner/non-author project doc deletes (403)', async () => {
      const wsDoc = await users.labMember.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('ws-own'),
          content: 'Author owned',
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, wsDoc.id);

      await expectApiError(
        users.user.client.patch(`/local-docs/${wsDoc.id}`, {
          title: 'tamper',
        }),
        403,
      );
      await expectApiError(
        users.user.client.delete(`/local-docs/${wsDoc.id}`),
        403,
      );

      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('doc-del-iso'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });
      const ownerDoc = await users.teacher.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('owner-del'),
          content: 'Protected delete',
          projectId: project.id,
        },
        { expectStatus: 201 },
      );
      registerDocCleanup(adminClient, ownerDoc.id);

      await expectApiError(
        users.labMember.client.delete(`/local-docs/${ownerDoc.id}`),
        403,
      );
      await expectApiError(
        users.user.client.delete(`/local-docs/${ownerDoc.id}`),
        403,
      );
    });

    it('rejects blank title, unknown DTO fields, non-UUID IDs (400), and missing doc/project (404)', async () => {
      await expectApiError(
        users.labMember.client.post('/local-docs', {
          title: '   ',
          content: 'body',
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/local-docs', {
          content: 'missing-title',
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/local-docs', {
          title: 'extra-field',
          content: 'body',
          unknownProp: 'nope',
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.post('/local-docs', {
          title: 'bad-project-uuid',
          content: 'body',
          projectId: 'not-a-uuid',
        }),
        400,
      );
      await expectApiError(
        users.labMember.client.get('/local-docs/not-a-uuid'),
        400,
      );
      await expectApiError(
        users.labMember.client.get(`/local-docs/${crypto.randomUUID()}`),
        404,
      );
      await expectApiError(
        users.labMember.client.post('/local-docs', {
          title: 'missing-project',
          content: 'body',
          projectId: crypto.randomUUID(),
        }),
        404,
      );
    });

    it('enforces RBAC (403) and deterministic path-traversal / extension rejection on preserved GitHub docs', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('gh-sec'),
      });
      await users.teacher.client.patch(`/projects/${project.id}`, {
        githubRepo: 'octocat/Hello-World',
      });

      await expectApiError(
        users.user.client.get(`/projects/${project.id}/readme`),
        403,
      );
      await expectApiError(
        users.user.client.get(`/projects/${project.id}/docs`),
        403,
      );
      await expectApiError(
        users.user.client.get(
          `/projects/${project.id}/docs/file?path=README.md`,
        ),
        403,
      );

      for (const badPath of [
        '../../etc/passwd',
        '/etc/passwd',
        'dir\\file.md',
        'script.js',
        '',
      ]) {
        const res = await users.teacher.client.rawFetch(
          `/projects/${project.id}/docs/file?path=${encodeURIComponent(badPath)}`,
        );
        expect([400, 404]).toContain(res.status);
        await res.body?.cancel().catch(() => {});
      }
    });
  });
});
