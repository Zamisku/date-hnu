import { http } from './client';

export type ProjectStatus = 'planning' | 'active' | 'paused' | 'done' | 'archived';
export type ProjectRole = 'owner' | 'member' | 'viewer';

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: '筹备中',
  active: '进行中',
  paused: '暂停',
  done: '已完成',
  archived: '已归档',
};

export const PROJECT_ROLE_LABEL: Record<ProjectRole, string> = {
  owner: '负责人',
  member: '成员',
  viewer: '观察者',
};

/** 与后端状态机保持一致 */
export const PROJECT_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  planning: ['active', 'archived'],
  active: ['paused', 'done'],
  paused: ['active'],
  done: ['archived'],
  archived: [],
};

export interface ProjectListItem {
  id: string;
  name: string;
  status: ProjectStatus;
  endDate: string | null;
  memberCount: number;
  myRole: ProjectRole | null;
  progress: number;
  overdue: boolean;
}

export interface ProjectMemberView {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  projectRole: ProjectRole;
}

export interface ProjectDetail {
  id: string;
  name: string;
  description: string;
  githubRepo: string;
  status: ProjectStatus;
  startDate: string | null;
  endDate: string | null;
  ownerId: string;
  myRole: ProjectRole | null;
  progress: number;
  overdue: boolean;
  members: ProjectMemberView[];
}

export interface ProjectInput {
  name: string;
  description?: string;
  githubRepo?: string;
  startDate?: string | null;
  endDate?: string | null;
}

export const projectsApi = {
  list: () => http.get<ProjectListItem[]>('/projects').then((r) => r.data),
  get: (id: string) => http.get<ProjectDetail>(`/projects/${id}`).then((r) => r.data),
  create: (input: ProjectInput) => http.post<ProjectDetail>('/projects', input).then((r) => r.data),
  update: (id: string, patch: Partial<ProjectInput>) =>
    http.patch<ProjectDetail>(`/projects/${id}`, patch).then((r) => r.data),
  changeStatus: (id: string, status: ProjectStatus) =>
    http.post(`/projects/${id}/status`, { status }).then((r) => r.data),
  readme: (id: string) => http.get<{ path: string; html: string }>(`/projects/${id}/readme`).then((r) => r.data),
  docs: (id: string) => http.get<{ repo: string; files: { path: string }[] }>(`/projects/${id}/docs`).then((r) => r.data),
  docFile: (id: string, path: string) =>
    http.get<{ path: string; html: string }>(`/projects/${id}/docs/file`, { params: { path } }).then((r) => r.data),
  docProjects: () => http.get<{ id: string; name: string; githubRepo: string }[]>('/docs').then((r) => r.data),
  addMember: (id: string, userId: string, projectRole: ProjectRole) =>
    http.post(`/projects/${id}/members`, { userId, projectRole }),
  updateMember: (id: string, userId: string, projectRole: ProjectRole) =>
    http.patch(`/projects/${id}/members/${userId}`, { projectRole }),
  removeMember: (id: string, userId: string) => http.delete(`/projects/${id}/members/${userId}`),
};
