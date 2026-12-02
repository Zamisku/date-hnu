import { create } from 'zustand';
import { authApi } from '../api/auth';
import { tokenStore, type PublicUser } from '../api/client';
import { connectSocket, disconnectSocket } from '../lib/socket';

interface AuthState {
  user: PublicUser | null;
  ready: boolean;
  login: (studentNo: string, password: string) => Promise<void>;
  register: (username: string, email: string, studentNo: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loadMe: () => Promise<void>;
  changeUsername: (username: string) => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,

  async login(studentNo, password) {
    const res = await authApi.login(studentNo, password);
    tokenStore.set(res.accessToken, res.refreshToken);
    connectSocket(res.accessToken);
    set({ user: res.user });
  },

  async register(username, email, studentNo, password) {
    const res = await authApi.register(username, email, studentNo, password);
    tokenStore.set(res.accessToken, res.refreshToken);
    connectSocket(res.accessToken);
    set({ user: res.user });
  },

  async logout() {
    const refresh = tokenStore.refresh;
    disconnectSocket();
    tokenStore.clear();
    set({ user: null });
    if (refresh) await authApi.logout(refresh).catch(() => undefined);
  },

  async changeUsername(username) {
    const res = await authApi.changeUsername(username);
    tokenStore.set(res.accessToken, res.refreshToken);
    connectSocket(res.accessToken);
    set({ user: res.user });
  },

  async loadMe() {
    if (!tokenStore.access) {
      disconnectSocket();
      set({ ready: true });
      return;
    }
    try {
      const user = await authApi.me();
      connectSocket(tokenStore.access);
      set({ user, ready: true });
    } catch {
      disconnectSocket();
      tokenStore.clear();
      set({ user: null, ready: true });
    }
  },
}));

export const hasPermission = (user: PublicUser | null, code: string) =>
  !!user?.permissions.includes(code);
