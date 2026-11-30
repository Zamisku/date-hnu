import { http } from './client';

export interface UserView {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  status: 'active' | 'disabled';
  department: { id: string; name: string } | null;
  roles: { code: string; name: string }[];
  createdAt: string;
}

export interface RoleView {
  code: string;
  name: string;
  permissions: { code: string; name: string }[];
}

export interface CreateUserInput {
  username: string;
  email: string;
  password: string;
  roleCodes: string[];
}

export const usersApi = {
  list: () => http.get<UserView[]>('/users').then((r) => r.data),
  create: (input: CreateUserInput) => http.post<UserView>('/users', input).then((r) => r.data),
  update: (id: string, patch: { email?: string; status?: 'active' | 'disabled'; departmentId?: string | null }) =>
    http.patch<UserView>(`/users/${id}`, patch).then((r) => r.data),
  picker: (q: string) => http.get<{ id: string; username: string; email: string }[]>('/users/picker', { params: { q } }).then((r) => r.data),
  updateMe: (patch: { phone?: string; office?: string; advisor?: string; researchInterest?: string }) =>
    http.patch('/users/me', patch).then((r) => r.data),
  resetPassword: (id: string, password: string) =>
    http.post(`/users/${id}/reset-password`, { password }),
  setRoles: (id: string, roleCodes: string[]) =>
    http.patch<UserView>(`/users/${id}/roles`, { roleCodes }).then((r) => r.data),
};

export const rolesApi = {
  list: () => http.get<RoleView[]>('/roles').then((r) => r.data),
};
