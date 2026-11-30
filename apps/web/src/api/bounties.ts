import { http } from './client';

export type BountyStatus = 'open' | 'claimed' | 'closed';

export const BOUNTY_STATUS_LABEL: Record<BountyStatus, string> = {
  open: '招募中',
  claimed: '已认领',
  closed: '已关闭',
};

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

export interface BountyInput {
  title: string;
  description?: string;
  deadline?: string;
}

export const bountiesApi = {
  list: () => http.get<BountyView[]>('/bounties').then((r) => r.data),
  create: (input: BountyInput) => http.post<BountyView>('/bounties', input).then((r) => r.data),
  claim: (id: string) => http.post<{ projectId: string }>(`/bounties/${id}/claim`).then((r) => r.data),
  close: (id: string) => http.post<BountyView>(`/bounties/${id}/close`).then((r) => r.data),
};
