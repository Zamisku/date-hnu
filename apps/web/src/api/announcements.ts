import { http } from './client';

export interface AnnouncementView {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  unread: boolean;
  author: { id: string; username: string };
}

export const announcementsApi = {
  list: () => http.get<AnnouncementView[]>('/announcements').then((r) => r.data),
  get: (id: string) => http.get<AnnouncementView>(`/announcements/${id}`).then((r) => r.data),
  create: (input: { title: string; content?: string }) =>
    http.post<AnnouncementView>('/announcements', input).then((r) => r.data),
  remove: (id: string) => http.delete(`/announcements/${id}`),
};
