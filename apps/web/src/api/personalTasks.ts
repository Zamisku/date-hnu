import { http } from './client';

export type PersonalTaskStatus = 'todo' | 'doing' | 'done';

export const PERSONAL_STATUS_LABEL: Record<PersonalTaskStatus, string> = {
  todo: '待办',
  doing: '进行中',
  done: '已完成',
};

export interface PersonalTaskView {
  id: string;
  title: string;
  description: string;
  status: PersonalTaskStatus;
  dueDate: string | null;
  overdue: boolean;
  createdAt: string;
}

export const personalTasksApi = {
  list: () => http.get<PersonalTaskView[]>('/personal-tasks').then((r) => r.data),
  create: (input: { title: string; description?: string; dueDate?: string }) =>
    http.post<PersonalTaskView>('/personal-tasks', input).then((r) => r.data),
  update: (id: string, patch: { title?: string; status?: PersonalTaskStatus; dueDate?: string | null }) =>
    http.patch<PersonalTaskView>(`/personal-tasks/${id}`, patch).then((r) => r.data),
  remove: (id: string) => http.delete(`/personal-tasks/${id}`),
};
