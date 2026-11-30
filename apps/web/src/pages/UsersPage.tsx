import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  message,
} from 'antd';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { departmentsApi } from '../api/directory';
import { rolesApi, usersApi, type CreateUserInput, type UserView } from '../api/users';
import { useAuth } from '../store/auth';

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

  return (
    <>
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
          新建用户
        </Button>
      </div>

      <Table<UserView>
        rowKey="id"
        loading={users.isLoading}
        dataSource={users.data}
        pagination={false}
        scroll={{ x: 960 }}
        columns={[
          { title: '用户名', dataIndex: 'username' },
          { title: '邮箱', dataIndex: 'email' },
          { title: '学号', dataIndex: 'studentNo', render: (v: string | null) => v || '—' },
          { title: '部门', render: (_, u) => u.department?.name ?? '-' },
          {
            title: '状态',
            dataIndex: 'status',
            render: (s: UserView['status']) => (
              <Tag>{STATUS_LABEL[s]}</Tag>
            ),
          },
          {
            title: '角色',
            render: (_, u) =>
              canAssignRoles ? (
                <Select
                  mode="multiple"
                  size="small"
                  style={{ minWidth: 180 }}
                  options={roleOptions}
                  value={u.roles.map((r) => r.code)}
                  onChange={(codes: string[]) => rolesMut.mutate({ id: u.id, roleCodes: codes })}
                />
              ) : (
                u.roles.map((r) => <Tag key={r.code}>{r.name}</Tag>)
              ),
          },
          {
            title: '操作',
            render: (_, u) => (
              <Space>
                <Button size="small" onClick={() => setEditing(u)}>
                  编辑
                </Button>
                <Button size="small" onClick={() => setResetting(u)}>
                  重置密码
                </Button>
                {u.status === 'active' ? (
                  <Popconfirm
                    title={`停用 ${u.username}？`}
                    onConfirm={() => statusMut.mutate({ id: u.id, status: 'disabled' })}
                  >
                    <Button size="small" danger>
                      停用
                    </Button>
                  </Popconfirm>
                ) : (
                  <Button
                    size="small"
                    onClick={() => statusMut.mutate({ id: u.id, status: 'active' })}
                  >
                    启用
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal title="新建用户" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<CreateUserInput>
          layout="vertical"
          initialValues={{ roleCodes: ['user'] }}
          onFinish={(v) => createMut.mutate(v)}
        >
          <Form.Item
            name="username"
            label="用户名"
            rules={[{ required: true, pattern: /^[a-zA-Z0-9_]{3,32}$/, message: '3-32 位字母、数字或下划线' }]}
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
    </>
  );
}
