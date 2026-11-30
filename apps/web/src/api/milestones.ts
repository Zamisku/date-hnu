import { http } from './client';

export interface MilestoneView {
  id: string;
  name: string;
  dueDate: string | null;
  sortOrder: number;
  progress: number;
  overdue: boolean;
  taskCount: number;
}

export const milestonesApi = {
  list: (projectId: string) => http.get<MilestoneView[]>(`/projects/${projectId}/milestones`).then((r) => r.data),
  create: (projectId: string, input: { name: string; dueDate?: string }) =>
    http.post<MilestoneView>(`/projects/${projectId}/milestones`, input).then((r) => r.data),
  update: (id: string, patch: { name?: string; dueDate?: string | null }) =>
    http.patch<MilestoneView>(`/milestones/${id}`, patch).then((r) => r.data),
  remove: (id: string) => http.delete(`/milestones/${id}`),
};
