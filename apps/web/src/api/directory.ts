import { http } from './client';

export interface DirectoryPerson {
  id: string;
  username: string;
  email: string;
  studentNo: string | null;
  phone: string;
  office: string;
  advisor: string;
  researchInterest: string;
  department: { id: string; name: string } | null;
}

export interface DepartmentView {
  id: string;
  name: string;
  parentId: string | null;
  _count: { users: number };
}

export const directoryApi = {
  list: () => http.get<DirectoryPerson[]>('/directory').then((r) => r.data),
};

export const departmentsApi = {
  list: () => http.get<DepartmentView[]>('/departments').then((r) => r.data),
  create: (name: string) => http.post<DepartmentView>('/departments', { name }).then((r) => r.data),
  remove: (id: string) => http.delete(`/departments/${id}`),
};
