import { http } from './client';

export interface DashboardView {
  myOpenTasks: number;
  myOverdueTasks: number;
  awaitingMyAcceptance: number;
  unreadAnnouncements: number;
  pendingApprovals: number;
  personalOpenTasks: number;
  unreadMessages: number;
  unreadReports: number;
  activeProjects?: number;
  overdueProjects?: number;
  openBounties?: number;
}

export interface DashboardTask {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
  overdue: boolean;
  project: { id: string; name: string };
}

export type TaskBucket = 'open' | 'overdue' | 'acceptance';

export const dashboardApi = {
  get: () => http.get<DashboardView>('/dashboard').then((r) => r.data),
  tasks: (bucket: TaskBucket) =>
    http.get<DashboardTask[]>('/dashboard/tasks', { params: { bucket } }).then((r) => r.data),
};
