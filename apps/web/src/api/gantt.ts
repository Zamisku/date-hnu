import { http } from './client';
import type { MilestoneView } from './milestones';
import type { ProjectStatus } from './projects';
import type { TaskView } from './tasks';

export interface GanttProject {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  status: ProjectStatus;
  progress: number;
}

export type GanttMilestone = MilestoneView & {
  isOverdue?: boolean;
};

export type GanttTask = TaskView & {
  progress?: number;
  isOverdue?: boolean;
};

export interface GanttResponse {
  project: GanttProject;
  milestones: GanttMilestone[];
  tasks: GanttTask[];
}

export const ganttApi = {
  get: (projectId: string) =>
    http.get<GanttResponse>(`/projects/${projectId}/gantt`).then((r) => r.data),
};
