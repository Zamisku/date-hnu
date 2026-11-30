import { http } from './client';

export interface SearchResult {
  users: { id: string; username: string; email: string }[];
  projects: { id: string; name: string }[];
  tasks: { id: string; title: string; project: { id: string; name: string } }[];
  announcements: { id: string; title: string }[];
  approvals: { id: string; title: string }[];
  reports: { id: string; title: string }[];
  personalTasks: { id: string; title: string }[];
  messages: { conversationId: string; username: string; body: string }[];
  documents: { id: string; name: string; githubRepo: string }[];
}

export const searchApi = {
  query: (q: string) => http.get<SearchResult>('/search', { params: { q } }).then((r) => r.data),
};
