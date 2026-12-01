import { http } from './client';

export interface ConversationMemberView {
  id: string;
  username: string;
  email?: string;
  role?: 'owner' | 'member';
}

export interface ConversationLastMessageView {
  id: string;
  body: string;
  senderId: string;
  createdAt: string;
}

export interface ConversationView {
  id: string;
  type?: 'direct' | 'group';
  name?: string | null;
  ownerId?: string | null;
  members?: ConversationMemberView[];
  lastMessage?: ConversationLastMessageView | null;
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

export interface ConversationUpdatedEvent {
  id?: string;
  conversationId?: string;
  type?: 'direct' | 'group';
  name?: string | null;
  ownerId?: string | null;
  members?: ConversationMemberView[];
  lastMessage?: ConversationLastMessageView | null;
  lastBody?: string;
  lastMessageAt?: string;
  unreadCount?: number;
  unread?: number;
  updatedAt?: string;
}

export interface CreateGroupPayload {
  name: string;
  memberIds: string[];
}

export const conversationsApi = {
  list: () => http.get<ConversationView[]>('/conversations').then((r) => r.data),
  open: (userId: string) => http.post<ConversationView>('/conversations', { userId }).then((r) => r.data),
  createGroup: (payload: CreateGroupPayload) =>
    http.post<ConversationView>('/conversations/group', payload).then((r) => r.data),
  messages: (id: string) => http.get<MessageView[]>(`/conversations/${id}/messages`).then((r) => r.data),
  send: (id: string, body: string) => http.post<MessageView>(`/conversations/${id}/messages`, { body }).then((r) => r.data),
  markRead: (id: string) => http.post<{ ok: boolean }>(`/conversations/${id}/read`).then((r) => r.data),
  addMembers: (id: string, userIds: string[]) =>
    http.post<ConversationView>(`/conversations/${id}/members`, { userIds }).then((r) => r.data),
  removeMember: (id: string, userId: string) =>
    http.delete<{ ok: boolean }>(`/conversations/${id}/members/${userId}`).then((r) => r.data),
};
