import { http } from './client';

export interface AuditLogView {
  id: string;
  action: string;
  summary: string;
  createdAt: string;
  actor: { id: string; username: string } | null;
}

export const auditApi = {
  list: () => http.get<AuditLogView[]>('/audit-logs').then((r) => r.data),
};
