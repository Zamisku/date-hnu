import { http } from './client';

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export interface EmailPreferences {
  enabled: boolean;
  taskAssigned: boolean;
  approvalPending: boolean;
  approvalResult: boolean;
  overdueReminder: boolean;
  reportReceived: boolean;
  announcement: boolean;
}

export interface EmailStatus {
  configured: boolean;
  host?: string;
  from?: string;
}

export interface EmailTestResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
}

export const notificationsApi = {
  list: (take = 10) => http.get<NotificationView[]>('/notifications', { params: { take } }).then((r) => r.data),
  unreadCount: () => http.get<{ count: number }>('/notifications/unread-count').then((r) => r.data.count),
  markRead: (id: string) => http.post(`/notifications/${id}/read`),
  markAllRead: () => http.post('/notifications/read-all'),
  getEmailPreferences: () =>
    http.get<EmailPreferences>('/notifications/email-preferences').then((r) => r.data),
  updateEmailPreferences: (patch: Partial<EmailPreferences>) =>
    http.patch<EmailPreferences>('/notifications/email-preferences', patch).then((r) => r.data),
  getEmailStatus: () =>
    http.get<EmailStatus>('/notifications/email-status').then((r) => r.data),
  testEmail: (to?: string) => {
    const trimmed = to?.trim();
    return http
      .post<EmailTestResult>('/notifications/email-test', trimmed ? { to: trimmed } : {})
      .then((r) => r.data);
  },
};
