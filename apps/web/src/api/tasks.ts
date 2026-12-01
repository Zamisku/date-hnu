import { http } from './client';

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done' | 'closed';
export type TaskPriority = 'low' | 'mid' | 'high' | 'urgent';

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待办',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  closed: '已关闭',
};

/** 看板上展示的四列，已关闭单独收起 */
export const BOARD_COLUMNS: TaskStatus[] = ['todo', 'doing', 'review', 'done'];

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: '低',
  mid: '中',
  high: '高',
  urgent: '紧急',
};

export interface TaskView {
  id: string;
  projectId: string;
  parentId: string | null;
  milestoneId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  startDate?: string | null;
  dueDate: string | null;
  sortOrder: number;
  createdAt: string;
  overdue: boolean;
  assignee: { id: string; username: string } | null;
}

export interface TaskInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeId?: string | null;
  parentId?: string;
  milestoneId?: string | null;
}

export const tasksApi = {
  list: (projectId: string) => http.get<TaskView[]>(`/projects/${projectId}/tasks`).then((r) => r.data),
  create: (projectId: string, input: TaskInput) =>
    http.post<TaskView>(`/projects/${projectId}/tasks`, input).then((r) => r.data),
  update: (id: string, patch: Partial<TaskInput>) =>
    http.patch<TaskView>(`/tasks/${id}`, patch).then((r) => r.data),
  transition: (id: string, status: TaskStatus) => http.post<TaskView>(`/tasks/${id}/transition`, { status }),
};
