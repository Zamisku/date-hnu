import { http } from './client';

export type ApprovalType = 'leave' | 'trip' | 'expense' | 'purchase' | 'seal' | 'borrow';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type ApprovalStepMode = 'single' | 'countersign' | 'or_sign';
export type ApprovalStepStatus = 'waiting' | 'pending' | 'approved' | 'rejected' | 'cancelled';
export type ApprovalAssigneeStatus = 'pending' | 'approved' | 'rejected' | 'delegated' | 'skipped';
export type AddSignPosition = 'before' | 'after' | 'parallel';

export const APPROVAL_TYPE_LABEL: Record<ApprovalType, string> = {
  leave: '请假',
  trip: '出差',
  expense: '报销',
  purchase: '采购',
  seal: '用印',
  borrow: '设备借用',
};

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: '待审批',
  approved: '已通过',
  rejected: '已退回',
  cancelled: '已撤回',
};

export const APPROVAL_STEP_MODE_LABEL: Record<ApprovalStepMode, string> = {
  single: '单签',
  countersign: '会签',
  or_sign: '或签',
};

export const APPROVAL_STEP_STATUS_LABEL: Record<ApprovalStepStatus, string> = {
  waiting: '待流转',
  pending: '审批中',
  approved: '已通过',
  rejected: '已退回',
  cancelled: '已取消',
};

export const APPROVAL_ASSIGNEE_STATUS_LABEL: Record<ApprovalAssigneeStatus, string> = {
  pending: '待处理',
  approved: '已通过',
  rejected: '已退回',
  delegated: '已转交',
  skipped: '已跳过',
};

export const ADD_SIGN_POSITION_LABEL: Record<AddSignPosition, string> = {
  before: '前加签',
  after: '后加签',
  parallel: '并行加签',
};

export const APPROVAL_ACTION_LABEL: Record<string, string> = {
  submit: '提交申请',
  create: '提交申请',
  approve: '通过',
  reject: '退回',
  add_sign: '加签',
  delegate: '代批',
  cancel: '撤回',
};

export interface ApprovalAssigneeView {
  id: string;
  userId: string;
  delegatedFromId?: string | null;
  delegatedFrom?: { id: string; username: string } | null;
  status: ApprovalAssigneeStatus;
  comment?: string | null;
  decidedAt?: string | null;
  user: { id: string; username: string };
}

export interface ApprovalStepView {
  id: string;
  stepOrder: number;
  name?: string | null;
  mode: ApprovalStepMode;
  status: ApprovalStepStatus;
  assignees: ApprovalAssigneeView[];
}

export interface ApprovalActionLogView {
  id: string;
  stepId?: string | null;
  action: string;
  comment?: string | null;
  meta?: string | null;
  createdAt: string;
  actor: { id: string; username: string };
}

export interface ApprovalView {
  id: string;
  type: ApprovalType;
  title: string;
  content: string;
  startDate: string | null;
  endDate: string | null;
  status: ApprovalStatus;
  comment?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  currentStepOrder?: number;
  applicant: { id: string; username: string };
  approver?: { id: string; username: string } | null;
  steps?: ApprovalStepView[];
  actionLogs?: ApprovalActionLogView[];
}

export interface ApproverOption {
  id: string;
  username: string;
  department: { name: string } | null;
}

export interface CreateApprovalStepInput {
  name?: string;
  mode: ApprovalStepMode;
  approverIds: string[];
}

export interface CreateApprovalInput {
  type: ApprovalType;
  title: string;
  content?: string;
  startDate?: string;
  endDate?: string;
  approverId?: string;
  steps?: CreateApprovalStepInput[];
}

export interface AddSignInput {
  position: AddSignPosition;
  approverIds: string[];
  mode?: ApprovalStepMode;
  comment?: string;
}

export interface DelegateApprovalInput {
  targetUserId: string;
  comment?: string;
}

export const approvalsApi = {
  list: (scope: 'mine' | 'inbox') =>
    http.get<ApprovalView[]>('/approvals', { params: { scope } }).then((r) => r.data),
  get: (id: string) => http.get<ApprovalView>(`/approvals/${id}`).then((r) => r.data),
  approvers: () => http.get<ApproverOption[]>('/approvals/approvers').then((r) => r.data),
  create: (input: CreateApprovalInput) => http.post<ApprovalView>('/approvals', input).then((r) => r.data),
  approve: (id: string, comment?: string) =>
    http.post<ApprovalView>(`/approvals/${id}/approve`, comment !== undefined ? { comment } : {}).then((r) => r.data),
  reject: (id: string, comment: string) =>
    http.post<ApprovalView>(`/approvals/${id}/reject`, { comment }).then((r) => r.data),
  addSign: (id: string, input: AddSignInput) =>
    http.post<ApprovalView>(`/approvals/${id}/add-sign`, input).then((r) => r.data),
  delegate: (id: string, input: DelegateApprovalInput) =>
    http.post<ApprovalView>(`/approvals/${id}/delegate`, input).then((r) => r.data),
  cancel: (id: string) => http.post<ApprovalView>(`/approvals/${id}/cancel`).then((r) => r.data),
};
