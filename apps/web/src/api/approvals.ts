import { http } from './client';

export type ApprovalType = 'leave' | 'trip' | 'expense' | 'purchase' | 'seal' | 'borrow';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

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

export interface ApprovalView {
  id: string;
  type: ApprovalType;
  title: string;
  content: string;
  startDate: string | null;
  endDate: string | null;
  status: ApprovalStatus;
  comment: string;
  decidedAt: string | null;
  createdAt: string;
  applicant: { id: string; username: string };
  approver: { id: string; username: string };
}

export interface ApproverOption {
  id: string;
  username: string;
  department: { name: string } | null;
}

export interface CreateApprovalInput {
  type: ApprovalType;
  title: string;
  content?: string;
  startDate?: string;
  endDate?: string;
  approverId: string;
}

export const approvalsApi = {
  list: (scope: 'mine' | 'inbox') =>
    http.get<ApprovalView[]>('/approvals', { params: { scope } }).then((r) => r.data),
  get: (id: string) => http.get<ApprovalView>(`/approvals/${id}`).then((r) => r.data),
  approvers: () => http.get<ApproverOption[]>('/approvals/approvers').then((r) => r.data),
  create: (input: CreateApprovalInput) => http.post<ApprovalView>('/approvals', input).then((r) => r.data),
  approve: (id: string, comment?: string) =>
    http.post<ApprovalView>(`/approvals/${id}/approve`, { comment }).then((r) => r.data),
  reject: (id: string, comment: string) =>
    http.post<ApprovalView>(`/approvals/${id}/reject`, { comment }).then((r) => r.data),
  cancel: (id: string) => http.post<ApprovalView>(`/approvals/${id}/cancel`).then((r) => r.data),
};
