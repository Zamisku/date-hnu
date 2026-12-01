import { http } from './client';

export interface LocalDocView {
  id: string;
  title: string;
  content: string;
  projectId: string | null;
  authorId: string;
  author?: { id: string; username: string };
  project?: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateLocalDocInput {
  title: string;
  content?: string;
  projectId?: string;
}

export interface UpdateLocalDocInput {
  title?: string;
  content?: string;
}

export const localDocsApi = {
  list: (projectId?: string) =>
    http
      .get<LocalDocView[]>('/local-docs', {
        params: projectId ? { projectId } : undefined,
      })
      .then((r) => r.data),
  get: (id: string) => http.get<LocalDocView>(`/local-docs/${id}`).then((r) => r.data),
  create: (input: CreateLocalDocInput) => {
    const payload: CreateLocalDocInput = {
      title: input.title,
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    };
    return http.post<LocalDocView>('/local-docs', payload).then((r) => r.data);
  },
  update: (id: string, patch: UpdateLocalDocInput) => {
    const payload: UpdateLocalDocInput = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.content !== undefined ? { content: patch.content } : {}),
    };
    return http.patch<LocalDocView>(`/local-docs/${id}`, payload).then((r) => r.data);
  },
  remove: (id: string) => http.delete<void>(`/local-docs/${id}`).then((r) => r.data),
};
