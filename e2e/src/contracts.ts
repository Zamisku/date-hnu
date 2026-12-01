export interface ApiErrorBody {
  statusCode: number;
  message: string;
}

export type UserStatus = 'active' | 'disabled';

export type RoleCode =
  | 'admin'
  | 'teacher'
  | 'lab_admin'
  | 'lab_member'
  | 'user';

export type PermissionCode =
  | 'user.manage'
  | 'role.manage'
  | 'project.create'
  | 'project.view_all'
  | 'audit.view'
  | 'announcement.publish'
  | 'approval.review'
  | 'approval.submit'
  | 'report.submit';

export interface RoleSummary {
  code: RoleCode | string;
  name: string;
}

export interface PermissionItem {
  code: PermissionCode | string;
  name: string;
}

export interface RoleDetail {
  code: RoleCode | string;
  name: string;
  permissions: PermissionItem[];
}

export interface DepartmentSummary {
  id: string;
  name: string;
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  status: UserStatus;
  phone: string | null;
  office: string | null;
  advisor: string | null;
  researchInterest: string | null;
  department: DepartmentSummary | null;
  roles: RoleSummary[];
  permissions: string[];
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

export interface RegisterInput {
  username: string;
  email: string;
  studentNo: string;
  password: string;
}

export interface UserView {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  status: UserStatus;
  department: DepartmentSummary | null;
  roles: RoleSummary[];
  createdAt: string;
}

export interface UserPickerItem {
  id: string;
  username: string;
  email: string;
}

export interface UpdateProfileResult {
  id: string;
  phone: string | null;
  office: string | null;
  advisor: string | null;
  researchInterest: string | null;
}

export interface DirectoryUser {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  phone: string | null;
  office: string | null;
  advisor: string | null;
  researchInterest: string | null;
  department: DepartmentSummary | null;
}

export interface DepartmentView {
  id: string;
  name: string;
  parentId: string | null;
  _count?: { users: number };
}

export interface CreateDepartmentInput {
  name: string;
  parentId?: string;
}

export type ProjectStatus =
  | 'planning'
  | 'active'
  | 'paused'
  | 'done'
  | 'archived';

export type ProjectRole = 'owner' | 'member' | 'viewer';

export interface ProjectSummary {
  id: string;
  name: string;
  status: ProjectStatus;
  endDate: string | null;
  memberCount: number;
  myRole: ProjectRole | null;
  progress: number;
  overdue: boolean;
}

export interface ProjectBase {
  id: string;
  name: string;
  description: string;
  githubRepo: string;
  status: ProjectStatus;
  startDate: string | null;
  endDate: string | null;
  ownerId: string;
  createdAt: string;
}

export interface ProjectMemberView {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  projectRole: ProjectRole;
}

export interface ProjectMemberMutationResult {
  projectRole: ProjectRole;
  user: {
    id: string;
    username: string;
    email: string;
    studentNo: string | null;
  };
}

export interface ProjectDetail extends ProjectBase {
  myRole: ProjectRole | null;
  progress: number;
  overdue: boolean;
  members: ProjectMemberView[];
}

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done' | 'closed';
export type TaskPriority = 'low' | 'mid' | 'high' | 'urgent';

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
  assignee: { id: string; username: string } | null;
  overdue: boolean;
}

export interface MilestoneView {
  id: string;
  name: string;
  startDate?: string | null;
  dueDate: string | null;
  sortOrder: number;
  progress: number;
  overdue: boolean;
  taskCount: number;
}

export interface CommentView {
  id: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string };
}

export type BountyStatus = 'open' | 'claimed' | 'closed';

export interface BountyView {
  id: string;
  title: string;
  description: string;
  deadline: string | null;
  status: BountyStatus;
  projectId: string | null;
  claimedAt: string | null;
  createdAt: string;
  poster: { id: string; username: string };
  claimedBy: { id: string; username: string } | null;
}

export type PersonalTaskStatus = 'todo' | 'doing' | 'done';

export interface PersonalTaskView {
  id: string;
  title: string;
  description: string;
  status: PersonalTaskStatus;
  dueDate: string | null;
  overdue: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementView {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string };
  unread: boolean;
  authorId?: string;
}

export interface ReportRecipient {
  id: string;
  username: string;
  department: { name: string } | null;
}

export interface ReportView {
  id: string;
  title: string;
  content: string;
  periodStart: string | null;
  periodEnd: string | null;
  readAt: string | null;
  createdAt: string;
  author: { id: string; username: string };
  recipient: { id: string; username: string };
}

export type ApprovalType =
  | 'leave'
  | 'trip'
  | 'expense'
  | 'purchase'
  | 'seal'
  | 'borrow';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export type ApprovalStepMode = 'single' | 'countersign' | 'or_sign';
export type AddSignPosition = 'before' | 'after' | 'parallel';

export interface ApprovalView {
  id: string;
  type: ApprovalType;
  title: string;
  content: string;
  status: ApprovalStatus;
  startDate: string | null;
  endDate: string | null;
  comment?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  applicant: { id: string; username: string };
  approver?: { id: string; username: string } | null;
  steps?: Array<{
    id: string;
    stepOrder: number;
    name?: string | null;
    mode: ApprovalStepMode;
    status: string;
    assignees: Array<{
      id: string;
      userId: string;
      status: string;
      comment?: string | null;
      user: { id: string; username: string };
    }>;
  }>;
  actionLogs?: Array<{
    id: string;
    action: string;
    comment?: string | null;
    createdAt: string;
    actor: { id: string; username: string };
  }>;
}

export interface ConversationMemberView {
  id: string;
  username: string;
  email?: string;
}

export interface ConversationView {
  id: string;
  type?: 'direct' | 'group';
  name?: string | null;
  ownerId?: string | null;
  members?: ConversationMemberView[];
  lastMessage?: {
    id: string;
    body: string;
    senderId: string;
    createdAt: string;
  } | null;
  unreadCount?: number;
  updatedAt?: string;
  other?: { id: string; username: string };
  lastBody?: string;
  lastMessageAt?: string;
  unread?: number;
}

export interface MessageView {
  id: string;
  conversationId?: string;
  senderId: string;
  sender?: { id: string; username: string };
  body: string;
  readAt?: string | null;
  createdAt: string;
}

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

export interface DashboardTaskItem {
  id: string;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  overdue: boolean;
  project: { id: string; name: string };
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export interface AuditLogView {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
  actor: { id: string; username: string } | null;
}

export interface SearchResult {
  users: Array<{ id: string; username: string; email: string }>;
  projects: Array<{ id: string; name: string }>;
  tasks: Array<{
    id: string;
    title: string;
    project: { id: string; name: string };
  }>;
  announcements: Array<{ id: string; title: string }>;
  approvals: Array<{ id: string; title: string }>;
  reports: Array<{ id: string; title: string }>;
  personalTasks: Array<{ id: string; title: string }>;
  messages: Array<{
    conversationId: string;
    username: string;
    body: string;
  }>;
  documents: Array<{
    id: string;
    name?: string;
    githubRepo?: string;
    title?: string;
    projectId?: string | null;
  }>;
}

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

export interface GanttResponse {
  project: {
    id: string;
    name: string;
    startDate: string | null;
    endDate: string | null;
    status: ProjectStatus;
    progress: number;
  };
  milestones: Array<
    MilestoneView & {
      isOverdue?: boolean;
    }
  >;
  tasks: Array<
    TaskView & {
      isOverdue?: boolean;
    }
  >;
}

export interface AttachmentView {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  entityType: 'task' | 'project' | 'approval' | 'report' | 'document';
  entityId: string;
  uploaderId: string;
  uploader?: { id: string; username: string };
  createdAt: string;
}

export interface EmailPreferences {
  enabled: boolean;
  taskAssigned: boolean;
  approvalPending: boolean;
  approvalResult: boolean;
  overdueReminder: boolean;
  reportReceived: boolean;
  announcement: boolean;
}

export interface EmailStatus {
  configured: boolean;
  host?: string;
  from?: string;
}

export interface EmailTestResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
}
