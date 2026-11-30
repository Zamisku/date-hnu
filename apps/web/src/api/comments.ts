import { http } from './client';

export interface CommentView {
  id: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string };
}

export const commentsApi = {
  list: (taskId: string) => http.get<CommentView[]>(`/tasks/${taskId}/comments`).then((r) => r.data),
  create: (taskId: string, content: string) =>
    http.post<CommentView>(`/tasks/${taskId}/comments`, { content }).then((r) => r.data),
};
