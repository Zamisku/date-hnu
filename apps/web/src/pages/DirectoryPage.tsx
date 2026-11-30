import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Popconfirm, Select, Space, Table, message } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { departmentsApi, directoryApi, type DirectoryPerson } from '../api/directory';
import { hasPermission, useAuth } from '../store/auth';

export function DirectoryPage() {
  const me = useAuth((s) => s.user);
  const navigate = useNavigate();
  const canManage = hasPermission(me, 'user.manage');
  const queryClient = useQueryClient();
  const people = useQuery({ queryKey: ['directory'], queryFn: directoryApi.list });
  const departments = useQuery({ queryKey: ['departments'], queryFn: departmentsApi.list });
  const [keyword, setKeyword] = useState('');
  const [departmentId, setDepartmentId] = useState<string>();
  const [creating, setCreating] = useState(false);

  const createMut = useMutation({
    mutationFn: (name: string) => departmentsApi.create(name),
    onSuccess: () => {
      message.success('部门已创建');
      setCreating(false);
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (e) => message.error(errorMessage(e)),
  });
  const removeMut = useMutation({
    mutationFn: departmentsApi.remove,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['departments'] }),
    onError: (e) => message.error(errorMessage(e)),
  });

  const q = keyword.trim().toLowerCase();
  const rows = (people.data ?? []).filter((p) => {
    if (departmentId && p.department?.id !== departmentId) return false;
    if (!q) return true;
    return [p.username, p.email, p.phone, p.office, p.advisor, p.researchInterest, p.studentNo ?? '']
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <>
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search placeholder="姓名、邮箱、办公室" allowClear style={{ width: 240 }} onChange={(e) => setKeyword(e.target.value)} />
        <Select
          allowClear
          placeholder="全部部门"
          style={{ width: 180 }}
          value={departmentId}
          onChange={setDepartmentId}
          options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
        />
        {canManage && (
          <Button icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            新建部门
          </Button>
        )}
      </Space>
      <Table<DirectoryPerson>
        rowKey="id"
        loading={people.isLoading}
        dataSource={rows}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        scroll={{ x: 960 }}
        columns={[
          { title: '姓名', dataIndex: 'username' },
          { title: '部门', render: (_, p) => p.department?.name ?? '—' },
          { title: '邮箱', dataIndex: 'email' },
          { title: '电话', dataIndex: 'phone', render: (v: string) => v || '—' },
          { title: '办公室', dataIndex: 'office', render: (v: string) => v || '—' },
          { title: '导师', dataIndex: 'advisor', render: (v: string) => v || '—' },
          { title: '研究方向', dataIndex: 'researchInterest', render: (v: string) => v || '—' },
          {
            title: '操作',
            render: (_, person) =>
              person.id === me?.id ? null : (
                <Button size="small" onClick={() => navigate(`/messages?with=${person.id}`)}>
                  发消息
                </Button>
              ),
          },
        ]}
      />
      {canManage && (departments.data ?? []).length > 0 && (
        <Space style={{ marginTop: 16 }} wrap>
          {(departments.data ?? []).map((d) => (
            <Popconfirm key={d.id} title={`删除部门「${d.name}」？`} onConfirm={() => removeMut.mutate(d.id)}>
              <Button size="small" disabled={d._count.users > 0}>
                {d.name}（{d._count.users}）
              </Button>
            </Popconfirm>
          ))}
        </Space>
      )}
      <Modal title="新建部门" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<{ name: string }> layout="vertical" onFinish={(v) => createMut.mutate(v.name)}>
          <Form.Item name="name" label="名称" rules={[{ required: true, max: 50 }]}>
            <Input />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>
    </>
  );
}
