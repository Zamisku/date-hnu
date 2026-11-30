import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Popconfirm, Select, Space, Table, Tag, Typography, message, type InputRef } from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { PERSONAL_STATUS_LABEL, personalTasksApi, type PersonalTaskStatus, type PersonalTaskView } from '../api/personalTasks';

const STATUS_OPTIONS = (Object.keys(PERSONAL_STATUS_LABEL) as PersonalTaskStatus[]).map((value) => ({
  value,
  label: PERSONAL_STATUS_LABEL[value],
}));

export function PersonalTasksPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const titleRef = useRef<InputRef>(null);

  useEffect(() => {
    if (params.get('create') !== '1') return;
    titleRef.current?.focus();
    const next = new URLSearchParams(params);
    next.delete('create');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const list = useQuery({ queryKey: ['personal-tasks'], queryFn: personalTasksApi.list });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['personal-tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const fail = (error: unknown) => message.error(errorMessage(error));
  const createMut = useMutation({
    mutationFn: personalTasksApi.create,
    onSuccess: () => {
      message.success('已添加');
      invalidate();
    },
    onError: fail,
  });
  const updateMut = useMutation({
    mutationFn: (value: { id: string; status: PersonalTaskStatus }) => personalTasksApi.update(value.id, { status: value.status }),
    onSuccess: () => invalidate(),
    onError: fail,
  });
  const removeMut = useMutation({
    mutationFn: personalTasksApi.remove,
    onSuccess: () => invalidate(),
    onError: fail,
  });

  return (
    <>
      <Typography.Paragraph type="secondary">只属于自己，不挂在项目上。</Typography.Paragraph>
      <Form<{ title: string; dueDate?: Dayjs }>
        layout="inline"
        style={{ marginBottom: 16 }}
        onFinish={(value) => {
          createMut.mutate({ title: value.title, dueDate: value.dueDate?.format('YYYY-MM-DD') });
        }}
      >
        <Form.Item name="title" rules={[{ required: true, whitespace: true, message: '请填写标题' }]}>
          <Input ref={titleRef} placeholder="要做的事" style={{ width: 280 }} />
        </Form.Item>
        <Form.Item name="dueDate">
          <DatePicker placeholder="截止日期" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={createMut.isPending}>
          添加
        </Button>
      </Form>
      <Table<PersonalTaskView>
        rowKey="id"
        loading={list.isLoading}
        dataSource={list.data}
        pagination={false}
        columns={[
          { title: '标题', dataIndex: 'title' },
          {
            title: '状态',
            render: (_, row) => (
              <Select
                size="small"
                style={{ width: 110 }}
                value={row.status}
                options={STATUS_OPTIONS}
                onChange={(status) => updateMut.mutate({ id: row.id, status })}
              />
            ),
          },
          {
            title: '截止',
            render: (_, row) => (
              <Space>
                {row.dueDate ? dayjs(row.dueDate).format('YYYY-MM-DD') : '—'}
                {row.overdue && <Tag color="error">逾期</Tag>}
              </Space>
            ),
          },
          {
            title: '操作',
            render: (_, row) => (
              <Popconfirm title="删除这条待办？" onConfirm={() => removeMut.mutate(row.id)}>
                <Button size="small" danger>
                  删除
                </Button>
              </Popconfirm>
            ),
          },
        ]}
      />
    </>
  );
}
