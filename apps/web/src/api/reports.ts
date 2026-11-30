import { http } from './client';

export interface ReportView {
  id: string;
  title: string;
  content: string;
  periodStart: string | null;
  periodEnd: string | null;
  readAt: string | null;
  createdAt: string;
  author: { id: string; username: string };
  recipient: { id: string; username: string };
}

export interface ReportRecipient {
  id: string;
  username: string;
  department: { name: string } | null;
}

export const reportsApi = {
  list: (scope: 'mine' | 'inbox') => http.get<ReportView[]>('/reports', { params: { scope } }).then((r) => r.data),
  get: (id: string) => http.get<ReportView>(`/reports/${id}`).then((r) => r.data),
  recipients: () => http.get<ReportRecipient[]>('/reports/recipients').then((r) => r.data),
  create: (input: { title: string; content: string; periodStart?: string; periodEnd?: string; recipientId: string }) =>
    http.post<ReportView>('/reports', input).then((r) => r.data),
};
