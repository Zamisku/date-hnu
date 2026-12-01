import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalView,
  AttachmentView,
  AuditLogView,
  LocalDocView,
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
import { ApiClient, ApiError, expectApiError } from '../../src/http.js';
import { ensureLiveStackReady } from '../../src/preflight.js';

describe('F12: Local-Disk Attachment Upload, Download & RBAC', () => {
  const cleanup = new CleanupRegistry();
  let adminClient: ApiClient;
  let users: BootstrappedUsers;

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
    fd.append('file', new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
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
  });

  afterAll(async () => {
    await cleanup.runAll();
  });

  describe('[Tier 1][F12] Happy Paths', () => {
    it('uploads multipart file to task, lists metadata, and downloads byte-exact Buffer with Content-Disposition', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-task-p'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('att-task') },
      );

      const binaryPart = Buffer.from([0x00, 0x01, 0x89, 0x50, 0x4e, 0x47, 0xff]);
      const utf8Part = Buffer.from('实验室测试附件内容-UTF8-end', 'utf8');
      const payload = Buffer.concat([binaryPart, utf8Part]);

      const uploaded = await uploadAttachment(
        users.labMember.client,
        'task',
        task.id,
        payload,
        'lab-artifact.bin',
      );
      expect(uploaded.entityType).toBe('task');
      expect(uploaded.entityId).toBe(task.id);
      expect(uploaded.originalName).toContain('lab-artifact.bin');
      expect(uploaded.size).toBe(payload.length);
      expect(uploaded.uploaderId).toBe(users.labMember.user.id);

      const list = await users.teacher.client.get<AttachmentView[]>(
        `/attachments?entityType=task&entityId=${task.id}`,
      );
      expect(list.some((a) => a.id === uploaded.id)).toBe(true);

      const dl = await users.teacher.client.download(
        `/attachments/${uploaded.id}/download`,
      );
      expect(dl.status).toBe(200);
      expect(dl.headers.get('content-disposition')).toBeTruthy();
      expect(dl.buffer.equals(payload)).toBe(true);
    });

    it('supports upload and authorized download across project, document, report, and approval entity types', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-all-p'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });

      const projPayload = Buffer.from('project-spec-data', 'utf8');
      const projAtt = await uploadAttachment(
        users.labMember.client,
        'project',
        project.id,
        projPayload,
        'project-brief.txt',
        'text/plain',
      );
      const projDl = await users.teacher.client.download(
        `/attachments/${projAtt.id}/download`,
      );
      expect(projDl.buffer.equals(projPayload)).toBe(true);

      const doc = await users.labMember.client.post<LocalDocView>(
        '/local-docs',
        {
          title: uniqueLabel('att-doc'),
          content: 'Doc with attachment',
          projectId: project.id,
        },
      );
      registerDocCleanup(adminClient, doc.id);
      const docPayload = Buffer.from('doc-diagram-bytes', 'utf8');
      const docAtt = await uploadAttachment(
        users.labMember.client,
        'document',
        doc.id,
        docPayload,
        'diagram.txt',
        'text/plain',
      );
      const docDl = await users.teacher.client.download(
        `/attachments/${docAtt.id}/download`,
      );
      expect(docDl.buffer.equals(docPayload)).toBe(true);

      const report = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('att-rep'),
        content: 'Weekly report with attachment',
        recipientId: users.teacher.user.id,
      });
      const repPayload = Buffer.from('report-metrics-csv', 'utf8');
      const repAtt = await uploadAttachment(
        users.labMember.client,
        'report',
        report.id,
        repPayload,
        'metrics.csv',
        'text/csv',
      );
      const repDl = await users.teacher.client.download(
        `/attachments/${repAtt.id}/download`,
      );
      expect(repDl.buffer.equals(repPayload)).toBe(true);

      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'expense',
          title: uniqueLabel('att-appr'),
          approverId: users.teacher.user.id,
        },
      );
      cleanup.register(async () => {
        try {
          await users.labMember.client.post(`/approvals/${approval.id}/cancel`);
        } catch {
          // ignore if finalized
        }
      });
      const apprPayload = Buffer.from('receipt-invoice-pdf-bytes', 'utf8');
      const apprAtt = await uploadAttachment(
        users.labMember.client,
        'approval',
        approval.id,
        apprPayload,
        'receipt.pdf',
        'application/pdf',
      );
      const apprDl = await users.teacher.client.download(
        `/attachments/${apprAtt.id}/download`,
      );
      expect(apprDl.buffer.equals(apprPayload)).toBe(true);
    });

    it('deletes attachment metadata and disk file so subsequent download returns 404', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-del-p'),
      });
      const payload = Buffer.from('delete-me-bytes', 'utf8');
      const att = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        payload,
        'temp.txt',
        'text/plain',
      );

      await users.teacher.client.delete(`/attachments/${att.id}`);

      const listAfter = await users.teacher.client.get<AttachmentView[]>(
        `/attachments?entityType=project&entityId=${project.id}`,
      );
      expect(listAfter.some((a) => a.id === att.id)).toBe(false);

      await expectApiError(
        users.teacher.client.download(`/attachments/${att.id}/download`),
        404,
      );
    });

    it('records AuditLog entries on attachment upload and delete', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-audit-p'),
      });
      const att = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        Buffer.from('audit-file', 'utf8'),
        'audit.txt',
        'text/plain',
      );
      await users.teacher.client.delete(`/attachments/${att.id}`);

      const logs = await adminClient.get<AuditLogView[]>('/audit-logs?take=30');
      const matching = logs.filter((l) => l.entityId === att.id);
      expect(matching.length).toBeGreaterThanOrEqual(2);
    });

    it('allows project viewer to list and download project, task, and project-doc attachments', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-viewer-p'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('att-viewer-t') },
      );
      const doc = await users.teacher.client.post<LocalDocView>('/local-docs', {
        title: uniqueLabel('att-viewer-d'),
        content: 'Viewer accessible doc',
        projectId: project.id,
      });
      registerDocCleanup(adminClient, doc.id);

      const pBytes = Buffer.from('viewer-proj', 'utf8');
      const tBytes = Buffer.from('viewer-task', 'utf8');
      const dBytes = Buffer.from('viewer-doc', 'utf8');

      const pAtt = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        pBytes,
        'vp.txt',
      );
      const tAtt = await uploadAttachment(
        users.teacher.client,
        'task',
        task.id,
        tBytes,
        'vt.txt',
      );
      const dAtt = await uploadAttachment(
        users.teacher.client,
        'document',
        doc.id,
        dBytes,
        'vd.txt',
      );

      for (const [type, eid, attId, expected] of [
        ['project', project.id, pAtt.id, pBytes],
        ['task', task.id, tAtt.id, tBytes],
        ['document', doc.id, dAtt.id, dBytes],
      ] as const) {
        const list = await users.user.client.get<AttachmentView[]>(
          `/attachments?entityType=${type}&entityId=${eid}`,
        );
        expect(list.some((a) => a.id === attId)).toBe(true);

        const dl = await users.user.client.download(
          `/attachments/${attId}/download`,
        );
        expect(dl.buffer.equals(expected)).toBe(true);
      }
    });
  });

  describe('[Tier 2][F12] Boundary, Invalid Input & AuthZ Rejection', () => {
    it('rejects unauthenticated upload, list, download, and delete with 401', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-401-p'),
      });
      const att = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        Buffer.from('auth-only', 'utf8'),
        'secret.txt',
      );

      const dlRes = await adminClient.rawFetch(
        `/attachments/${att.id}/download`,
        { token: null },
      );
      expect(dlRes.status).toBe(401);
      await dlRes.body?.cancel().catch(() => {});

      const anon = adminClient.fork();
      await expectApiError(
        anon.get(`/attachments?entityType=project&entityId=${project.id}`),
        401,
      );
      await expectApiError(anon.delete(`/attachments/${att.id}`), 401);

      const fd = new FormData();
      fd.append('entityType', 'project');
      fd.append('entityId', project.id);
      fd.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'anon.bin');
      await expectApiError(anon.upload('/attachments', fd), 401);
    });

    it('rejects unauthorized users across project/task/document/report/approval attachments (403)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-403-p'),
      });
      const task = await users.teacher.client.post<TaskView>(
        `/projects/${project.id}/tasks`,
        { title: uniqueLabel('att-403-t') },
      );
      const doc = await users.teacher.client.post<LocalDocView>('/local-docs', {
        title: uniqueLabel('att-403-d'),
        content: 'Private project doc',
        projectId: project.id,
      });
      registerDocCleanup(adminClient, doc.id);

      const pAtt = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        Buffer.from('p'),
        'p.txt',
      );
      const tAtt = await uploadAttachment(
        users.teacher.client,
        'task',
        task.id,
        Buffer.from('t'),
        't.txt',
      );
      const dAtt = await uploadAttachment(
        users.teacher.client,
        'document',
        doc.id,
        Buffer.from('d'),
        'd.txt',
      );

      for (const [type, eid, attId] of [
        ['project', project.id, pAtt.id],
        ['task', task.id, tAtt.id],
        ['document', doc.id, dAtt.id],
      ] as const) {
        await expectApiError(
          users.user.client.get(
            `/attachments?entityType=${type}&entityId=${eid}`,
          ),
          403,
        );
        await expectApiError(
          users.user.client.download(`/attachments/${attId}/download`),
          403,
        );
        const fd = new FormData();
        fd.append('entityType', type);
        fd.append('entityId', eid);
        fd.append('file', new Blob([new Uint8Array([1])]), 'intruder.txt');
        await expectApiError(users.user.client.upload('/attachments', fd), 403);
      }

      const report = await users.labMember.client.post<ReportView>('/reports', {
        title: uniqueLabel('att-rep-priv'),
        content: 'Private report',
        recipientId: users.teacher.user.id,
      });
      const rAtt = await uploadAttachment(
        users.labMember.client,
        'report',
        report.id,
        Buffer.from('r'),
        'r.txt',
      );
      await expectApiError(
        users.labAdmin.client.get(
          `/attachments?entityType=report&entityId=${report.id}`,
        ),
        403,
      );
      await expectApiError(
        users.labAdmin.client.download(`/attachments/${rAtt.id}/download`),
        403,
      );

      const approval = await users.labMember.client.post<ApprovalView>(
        '/approvals',
        {
          type: 'leave',
          title: uniqueLabel('att-appr-priv'),
          approverId: users.teacher.user.id,
        },
      );
      cleanup.register(async () => {
        try {
          await users.labMember.client.post(`/approvals/${approval.id}/cancel`);
        } catch {
          // ignore if finalized
        }
      });
      const aAtt = await uploadAttachment(
        users.labMember.client,
        'approval',
        approval.id,
        Buffer.from('a'),
        'a.txt',
      );
      await expectApiError(
        users.labAdmin.client.get(
          `/attachments?entityType=approval&entityId=${approval.id}`,
        ),
        403,
      );
      await expectApiError(
        users.labAdmin.client.download(`/attachments/${aAtt.id}/download`),
        403,
      );
    });

    it('rejects project viewer upload and non-uploader/non-owner delete (403)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-del-rbac'),
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.labMember.user.id,
        projectRole: 'member',
      });
      await users.teacher.client.post(`/projects/${project.id}/members`, {
        userId: users.user.user.id,
        projectRole: 'viewer',
      });

      const fd = new FormData();
      fd.append('entityType', 'project');
      fd.append('entityId', project.id);
      fd.append('file', new Blob([new Uint8Array([1, 2])]), 'viewer-deny.txt');
      await expectApiError(users.user.client.upload('/attachments', fd), 403);

      const ownerAtt = await uploadAttachment(
        users.teacher.client,
        'project',
        project.id,
        Buffer.from('owner-att'),
        'owner.txt',
      );

      await expectApiError(
        users.user.client.delete(`/attachments/${ownerAtt.id}`),
        403,
      );
      await expectApiError(
        users.labMember.client.delete(`/attachments/${ownerAtt.id}`),
        403,
      );
    });

    it('sanitizes or rejects path-traversal filenames on upload and Content-Disposition', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-trav'),
      });

      const fd = new FormData();
      fd.append('entityType', 'project');
      fd.append('entityId', project.id);
      fd.append(
        'file',
        new Blob([new Uint8Array(Buffer.from('safe-payload'))]),
        '../../evil.txt',
      );

      let uploaded: AttachmentView | null = null;
      try {
        uploaded = await users.teacher.client.upload<AttachmentView>(
          '/attachments',
          fd,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).status).toBe(400);
        return;
      }

      registerAttachmentCleanup(adminClient, uploaded.id);
      expect(uploaded.originalName).not.toContain('..');
      expect(uploaded.originalName).not.toContain('/');
      expect(uploaded.originalName).not.toContain('\\');

      const dl = await users.teacher.client.download(
        `/attachments/${uploaded.id}/download`,
      );
      const disp = dl.headers.get('content-disposition') ?? '';
      expect(disp).not.toContain('..');
      expect(disp).not.toContain('/');
      expect(disp).not.toContain('\\');
    });

    it('rejects missing file, invalid entityType, non-UUID IDs (400), and missing attachment/entity (404)', async () => {
      const project = await users.teacher.client.post<ProjectBase>('/projects', {
        name: uniqueLabel('att-bad-input'),
      });

      const noFileFd = new FormData();
      noFileFd.append('entityType', 'project');
      noFileFd.append('entityId', project.id);
      await expectApiError(
        users.teacher.client.upload('/attachments', noFileFd),
        400,
      );

      const badTypeFd = new FormData();
      badTypeFd.append('entityType', 'invalid_entity');
      badTypeFd.append('entityId', project.id);
      badTypeFd.append('file', new Blob([new Uint8Array([1])]), 'a.txt');
      await expectApiError(
        users.teacher.client.upload('/attachments', badTypeFd),
        400,
      );

      const badUuidFd = new FormData();
      badUuidFd.append('entityType', 'project');
      badUuidFd.append('entityId', 'not-a-uuid');
      badUuidFd.append('file', new Blob([new Uint8Array([1])]), 'a.txt');
      await expectApiError(
        users.teacher.client.upload('/attachments', badUuidFd),
        400,
      );

      await expectApiError(
        users.teacher.client.get(
          `/attachments?entityType=invalid_entity&entityId=${project.id}`,
        ),
        400,
      );
      await expectApiError(
        users.teacher.client.download('/attachments/not-a-uuid/download'),
        400,
      );
      await expectApiError(
        users.teacher.client.download(
          `/attachments/${crypto.randomUUID()}/download`,
        ),
        404,
      );
      await expectApiError(
        users.teacher.client.delete(`/attachments/${crypto.randomUUID()}`),
        404,
      );

      const missingEntityFd = new FormData();
      missingEntityFd.append('entityType', 'document');
      missingEntityFd.append('entityId', crypto.randomUUID());
      missingEntityFd.append('file', new Blob([new Uint8Array([1])]), 'a.txt');
      await expectApiError(
        users.teacher.client.upload('/attachments', missingEntityFd),
        404,
      );
    });
  });
});
