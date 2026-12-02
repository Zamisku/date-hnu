import { http, type AuthResult, type PublicUser } from './client';

export const authApi = {
  login: (studentNo: string, password: string) =>
    http.post<AuthResult>('/auth/login', { studentNo, password }).then((r) => r.data),
  register: (username: string, email: string, studentNo: string, password: string) =>
    http
      .post<AuthResult>('/auth/register', { username, email, studentNo, password })
      .then((r) => r.data),
  me: () => http.get<PublicUser>('/auth/me').then((r) => r.data),
  changePassword: (oldPassword: string, newPassword: string) =>
    http.post('/auth/change-password', { oldPassword, newPassword }),
  changeUsername: (username: string) =>
    http.post<AuthResult>('/auth/change-username', { username }).then((r) => r.data),
  logout: (refreshToken: string) => http.post('/auth/logout', { refreshToken }),
};
