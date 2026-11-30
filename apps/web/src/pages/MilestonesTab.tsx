import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, DatePicker, Empty, Form, Input, Modal, Popconfirm, Progress, Space, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { milestonesApi, type MilestoneView } from '../api/milestones';

export function MilestonesTab(props: { projectId: string; isOwner: boolean }) {
  const queryClient = useQueryClient();
  const milestones = useQuery({
    queryKey: ['milestones', props.projectId],
    queryFn: () => milestonesApi.list(props.projectId),
  });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<MilestoneView | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['milestones', props.projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project', props.projectId] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks', props.projectId] });
  };
  const fail = (e: unknown) => message.error(errorMessage(e));

  const createMut = useMutation({
    mutationFn: (input: { name: string; dueDate?: string }) => milestonesApi.create(props.projectId, input),
    onSuccess: () => {
      message.success('里程碑已创建');
      setCreating(false);
      invalidate();
    },
    onError: fail,
  });
  const updateMut = useMutation({
    mutationFn: (v: { id: string; name: string; dueDate: string | null }) =>
      milestonesApi.update(v.id, { name: v.name, dueDate: v.dueDate }),
    onSuccess: () => {
      message.success('已保存');
      setEditing(null);
      invalidate();
    },
    onError: fail,
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => milestonesApi.remove(id),
    onSuccess: () => invalidate(),
    onError: fail,
  });

  const rows = milestones.data ?? [];

  return (
    <>
      {props.isOwner && (
        <Button icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => setCreating(true)}>
          新建里程碑
        </Button>
      )}
      {rows.length === 0 ? (
        <Empty description="还没有里程碑。没有里程碑时，项目进度按全部未关闭任务计算。" />
      ) : (
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          {rows.map((m) => (
            <Card
              key={m.id}
              size="small"
              title={
                <Space>
                  {m.name}
                  {m.overdue && <Tag color="error">逾期</Tag>}
                </Space>
              }
              extra={
                props.isOwner && (
                  <Space>
                    <Button type="link" size="small" onClick={() => setEditing(m)}>
                      编辑
                    </Button>
                    <Popconfirm title="删除后任务会保留，只是不再归入该里程碑" onConfirm={() => removeMut.mutate(m.id)}>
                      <Button type="link" size="small" danger>
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                )
              }
            >
              <Progress percent={m.progress} status={m.overdue ? 'exception' : undefined} style={{ maxWidth: 420 }} />
              <Space style={{ marginTop: 8 }}>
                <Typography.Text type={m.overdue ? 'danger' : 'secondary'}>
                  {m.dueDate ? `截止 ${dayjs(m.dueDate).format('YYYY-MM-DD')}` : '未设截止日期'}
                </Typography.Text>
                <Typography.Text type="secondary">{m.taskCount} 个未关闭任务</Typography.Text>
              </Space>
            </Card>
          ))}
        </Space>
      )}

      <Modal title="新建里程碑" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<{ name: string; dueDate?: dayjs.Dayjs }>
          layout="vertical"
          onFinish={(v) => createMut.mutate({ name: v.name, dueDate: v.dueDate?.format('YYYY-MM-DD') })}
        >
          <Form.Item name="name" label="名称" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="dueDate" label="截止日期">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal title="编辑里程碑" open={!!editing} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        {editing && (
          <Form<{ name: string; dueDate?: dayjs.Dayjs }>
            layout="vertical"
            initialValues={{ name: editing.name, dueDate: editing.dueDate ? dayjs(editing.dueDate) : undefined }}
            onFinish={(v) =>
              updateMut.mutate({ id: editing.id, name: v.name, dueDate: v.dueDate ? v.dueDate.format('YYYY-MM-DD') : null })
            }
          >
            <Form.Item name="name" label="名称" rules={[{ required: true, max: 100 }]}>
              <Input />
            </Form.Item>
            <Form.Item name="dueDate" label="截止日期">
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={updateMut.isPending} block>
              保存
            </Button>
          </Form>
        )}
      </Modal>
    </>
  );
}
