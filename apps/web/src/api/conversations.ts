import { http } from './client';

export interface ConversationView {
  id: string;
  other: { id: string; username: string };
  lastBody: string;
  lastMessageAt: string;
  unread: number;
}

export interface MessageView {
  id: string;
  senderId: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export const conversationsApi = {
  list: () => http.get<ConversationView[]>('/conversations').then((r) => r.data),
  open: (userId: string) => http.post<ConversationView>('/conversations', { userId }).then((r) => r.data),
  messages: (id: string) => http.get<MessageView[]>(`/conversations/${id}/messages`).then((r) => r.data),
  send: (id: string, body: string) => http.post<MessageView>(`/conversations/${id}/messages`, { body }).then((r) => r.data),
};
