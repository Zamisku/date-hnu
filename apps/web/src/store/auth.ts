import { create } from 'zustand';
import { authApi } from '../api/auth';
import { tokenStore, type PublicUser } from '../api/client';

interface AuthState {
  user: PublicUser | null;
  ready: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, email: string, studentNo: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loadMe: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,

  async login(username, password) {
    const res = await authApi.login(username, password);
    tokenStore.set(res.accessToken, res.refreshToken);
    set({ user: res.user });
  },

  async register(username, email, studentNo, password) {
    const res = await authApi.register(username, email, studentNo, password);
    tokenStore.set(res.accessToken, res.refreshToken);
    set({ user: res.user });
  },

  async logout() {
    const refresh = tokenStore.refresh;
    tokenStore.clear();
    set({ user: null });
    if (refresh) await authApi.logout(refresh).catch(() => undefined);
  },

  async loadMe() {
    if (!tokenStore.access) {
      set({ ready: true });
      return;
    }
    try {
      set({ user: await authApi.me(), ready: true });
    } catch {
      tokenStore.clear();
      set({ user: null, ready: true });
    }
  },
}));

export const hasPermission = (user: PublicUser | null, code: string) =>
  !!user?.permissions.includes(code);
