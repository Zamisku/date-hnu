import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { useMemo, useState } from 'react';
import { errorMessage } from '../api/client';
import { departmentsApi } from '../api/directory';
import { rolesApi, usersApi, type CreateUserInput, type UserView } from '../api/users';
import { PageShell } from '../components/PageShell';
import { StatusPill } from '../components/StatusPill';
import { useAuth } from '../store/auth';
import { USERNAME_MSG, USERNAME_RULE } from '../lib/username';

const STATUS_LABEL = { active: '正常', disabled: '已停用' } as const;

export function UsersPage() {
  const me = useAuth((s) => s.user);
  const canAssignRoles = !!me?.permissions.includes('role.manage');
  const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: usersApi.list });
  const roles = useQuery({ queryKey: ['roles'], queryFn: rolesApi.list });
  const departments = useQuery({ queryKey: ['departments'], queryFn: departmentsApi.list });

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserView | null>(null);
  const [resetting, setResetting] = useState<UserView | null>(null);
  const [keyword, setKeyword] = useState('');
  const [roleCode, setRoleCode] = useState<string>();

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['users'] });
  const fail = (e: unknown) => message.error(errorMessage(e));

  const createMut = useMutation({
    mutationFn: (input: CreateUserInput) => usersApi.create(input),
    onSuccess: () => {
      message.success('用户已创建');
      setCreating(false);
      void invalidate();
    },
    onError: fail,
  });
  const updateMut = useMutation({
    mutationFn: (v: { id: string; email: string; departmentId?: string | null }) => usersApi.update(v.id, v),
    onSuccess: () => {
      message.success('已保存');
      setEditing(null);
      void invalidate();
    },
    onError: fail,
  });
  const statusMut = useMutation({
    mutationFn: (v: { id: string; status: 'active' | 'disabled' }) => usersApi.update(v.id, v),
    onSuccess: () => void invalidate(),
    onError: fail,
  });
  const rolesMut = useMutation({
    mutationFn: (v: { id: string; roleCodes: string[] }) => usersApi.setRoles(v.id, v.roleCodes),
    onSuccess: () => {
      message.success('角色已更新');
      void invalidate();
    },
    onError: fail,
  });
  const resetMut = useMutation({
    mutationFn: (v: { id: string; password: string }) => usersApi.resetPassword(v.id, v.password),
    onSuccess: () => {
      message.success('密码已重置，该用户需重新登录');
      setResetting(null);
    },
    onError: fail,
  });

  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.code, label: r.name }));
  const rows = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return (users.data ?? []).filter((user) => {
      if (roleCode && !user.roles.some((role) => role.code === roleCode)) return false;
      if (!q) return true;
      return [user.username, user.email, user.studentNo ?? ''].join(' ').toLowerCase().includes(q);
    });
  }, [keyword, roleCode, users.data]);

  return (
    <PageShell
      title="用户管理"
      subtitle="账号、角色与启停"
      maxWidth={1120}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
          新建用户
        </Button>
      }
    >
      <Space style={{ marginBottom: 18 }} wrap>
        <Input.Search
          allowClear
          placeholder="搜索用户名、邮箱或学号"
          style={{ width: 260 }}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label="搜索用户"
        />
        <Select
          allowClear
          placeholder="全部角色"
          style={{ width: 180 }}
          value={roleCode}
          onChange={setRoleCode}
          options={roleOptions}
          aria-label="按角色筛选"
        />
      </Space>

      <Table<UserView>
        rowKey="id"
        loading={users.isLoading}
        dataSource={rows}
        pagination={false}
        scroll={{ x: 960 }}
        columns={[
          { title: '用户名', dataIndex: 'username' },
          {
            title: '邮箱',
            dataIndex: 'email',
            render: (value: string) => <span className="mono">{value}</span>,
          },
          {
            title: '学号',
            dataIndex: 'studentNo',
            render: (value: string | null) => <span className="mono tabular-nums">{value || '—'}</span>,
          },
          { title: '部门', render: (_, user) => user.department?.name ?? '—' },
          {
            title: '状态',
            dataIndex: 'status',
            render: (status: UserView['status']) => (
              <StatusPill tone={status === 'active' ? 'ok' : 'neutral'} dot>
                {STATUS_LABEL[status]}
              </StatusPill>
            ),
          },
          {
            title: '角色',
            render: (_, user) =>
              canAssignRoles ? (
                <Select
                  mode="multiple"
                  size="small"
                  style={{ minWidth: 180 }}
                  options={roleOptions}
                  value={user.roles.map((role) => role.code)}
                  onChange={(codes: string[]) => rolesMut.mutate({ id: user.id, roleCodes: codes })}
                />
              ) : (
                <Space size={4} wrap>
                  {user.roles.map((role) => (
                    <StatusPill key={role.code} tone="info">
                      {role.name}
                    </StatusPill>
                  ))}
                </Space>
              ),
          },
          {
            title: '操作',
            render: (_, user) => (
              <Space>
                <Button size="small" onClick={() => setEditing(user)}>
                  编辑
                </Button>
                <Button size="small" onClick={() => setResetting(user)}>
                  重置密码
                </Button>
                {user.status === 'active' ? (
                  <Popconfirm title={`停用 ${user.username}？`} onConfirm={() => statusMut.mutate({ id: user.id, status: 'disabled' })}>
                    <Button size="small" danger>
                      停用
                    </Button>
                  </Popconfirm>
                ) : (
                  <Button size="small" onClick={() => statusMut.mutate({ id: user.id, status: 'active' })}>
                    启用
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal title="新建用户" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<CreateUserInput> layout="vertical" initialValues={{ roleCodes: ['user'] }} onFinish={(v) => createMut.mutate(v)}>
          <Form.Item
            name="username"
            label="用户名"
            rules={[{ required: true, pattern: USERNAME_RULE, message: USERNAME_MSG }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="email" label="邮箱" rules={[{ required: true, type: 'email' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            rules={[{ required: true, pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,}$/, message: '至少 8 位，含字母和数字' }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item name="roleCodes" label="角色" rules={[{ required: true, message: '至少选择一个角色' }]}>
            <Select mode="multiple" options={roleOptions} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal title={`编辑 ${editing?.username ?? ''}`} open={!!editing} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        <Form
          layout="vertical"
          initialValues={{ email: editing?.email, departmentId: editing?.department?.id }}
          onFinish={(v: { email: string; departmentId?: string }) =>
            editing && updateMut.mutate({ id: editing.id, email: v.email, departmentId: v.departmentId ?? null })
          }
        >
          <Form.Item name="email" label="邮箱" rules={[{ required: true, type: 'email' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="departmentId" label="部门">
            <Select
              allowClear
              placeholder="未分配"
              options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={updateMut.isPending} block>
            保存
          </Button>
        </Form>
      </Modal>

      <Modal title={`重置密码：${resetting?.username ?? ''}`} open={!!resetting} onCancel={() => setResetting(null)} footer={null} destroyOnHidden>
        <Form layout="vertical" onFinish={(v) => resetting && resetMut.mutate({ id: resetting.id, password: v.password })}>
          <Form.Item
            name="password"
            label="新密码"
            rules={[{ required: true, pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,}$/, message: '至少 8 位，含字母和数字' }]}
          >
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={resetMut.isPending} block>
            重置
          </Button>
        </Form>
      </Modal>
    </PageShell>
  );
}
