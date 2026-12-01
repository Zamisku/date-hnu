import axios from 'axios';
import { http } from './client';

export type AttachmentEntityType = 'task' | 'project' | 'approval' | 'report' | 'document';

export interface AttachmentView {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  entityType: AttachmentEntityType;
  entityId: string;
  uploaderId: string;
  uploader?: { id: string; username: string };
  createdAt: string;
}

export const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024;

export const attachmentsApi = {
  list: (entityType: AttachmentEntityType, entityId: string) =>
    http
      .get<AttachmentView[]>('/attachments', { params: { entityType, entityId } })
      .then((r) => r.data),

  upload: (entityType: AttachmentEntityType, entityId: string, file: File) => {
    const formData = new FormData();
    formData.append('entityType', entityType);
    formData.append('entityId', entityId);
    formData.append('file', file);
    return http.post<AttachmentView>('/attachments', formData).then((r) => r.data);
  },

  async download(id: string, originalName: string): Promise<void> {
    try {
      const res = await http.get<Blob>(`/attachments/${id}/download`, {
        responseType: 'blob',
      });
      const contentType =
        typeof res.headers['content-type'] === 'string'
          ? res.headers['content-type']
          : 'application/octet-stream';
      const blob =
        res.data instanceof Blob ? res.data : new Blob([res.data], { type: contentType });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = originalName || 'file';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
      }
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
        const blob = error.response.data;
        if (blob.type.includes('application/json')) {
          try {
            const parsed: unknown = JSON.parse(await blob.text());
            error.response.data = parsed;
          } catch {
            // Keep original blob error payload when JSON parsing fails.
          }
        }
      }
      throw error;
    }
  },

  remove: (id: string) => http.delete(`/attachments/${id}`).then(() => undefined),
};
