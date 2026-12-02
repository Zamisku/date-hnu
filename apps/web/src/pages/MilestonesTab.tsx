import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Empty, Form, Input, Modal, Popconfirm, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { milestonesApi, type MilestoneView } from '../api/milestones';
import { PlusIcon } from '../components/Icons';
import { StatusPill } from '../components/StatusPill';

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
    void queryClient.invalidateQueries({ queryKey: ['gantt', props.projectId] });
  };
  const fail = (e: unknown) => message.error(errorMessage(e));

  const createMut = useMutation({
    mutationFn: (input: { name: string; startDate?: string; dueDate?: string }) =>
      milestonesApi.create(props.projectId, input),
    onSuccess: () => {
      message.success('里程碑已创建');
      setCreating(false);
      invalidate();
    },
    onError: fail,
  });
  const updateMut = useMutation({
    mutationFn: (v: { id: string; name: string; startDate: string | null; dueDate: string | null }) =>
      milestonesApi.update(v.id, { name: v.name, startDate: v.startDate, dueDate: v.dueDate }),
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
        <button
          type="button"
          onClick={() => setCreating(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 32,
            marginBottom: 12,
            padding: '0 14px',
            color: 'var(--cta-fg)',
            font: 'inherit',
            fontSize: 13,
            fontWeight: 500,
            background: 'var(--cta-bg)',
            border: 0,
            borderRadius: 999,
            cursor: 'pointer',
          }}
        >
          <PlusIcon />
          新建里程碑
        </button>
      )}
      {rows.length === 0 ? (
        <Empty description="还没有里程碑。没有里程碑时，项目进度按全部未关闭任务计算。" />
      ) : (
        <div>
          {rows.map((m) => {
            const done = m.progress >= 100;
            const range = milestoneRange(m);
            return (
              <div key={m.id} className="calm-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span style={{ color: 'var(--ink-1)', fontWeight: 500 }}>{m.name}</span>
                    <StatusPill tone={m.overdue ? 'danger' : done ? 'ok' : 'neutral'} dot>
                      {m.overdue ? '逾期' : done ? '已完成' : '进行中'}
                    </StatusPill>
                    <span className="mono tabular-nums" style={{ color: 'var(--ink-3)', fontSize: 12 }}>
                      {m.taskCount} 个未关闭任务
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={m.progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${m.name}进度`}
                    style={{
                      width: 'min(420px, 100%)',
                      height: 4,
                      marginTop: 8,
                      overflow: 'hidden',
                      background: 'var(--bg-tinted)',
                      borderRadius: 999,
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.max(0, Math.min(100, m.progress))}%`,
                        height: '100%',
                        background: done ? 'var(--sig-ok)' : 'var(--ink-1)',
                        borderRadius: 999,
                      }}
                    />
                  </div>
                </div>
                {props.isOwner ? (
                  <div className="row-right">
                    <div className="row-meta-rest">
                      <span
                        className="mono tabular-nums"
                        style={{ color: m.overdue ? 'var(--sig-danger)' : 'var(--ink-3)', fontSize: 12 }}
                      >
                        {range}
                      </span>
                    </div>
                    <div className="row-actions-hover">
                      <Button type="link" size="small" onClick={() => setEditing(m)}>
                        编辑
                      </Button>
                      <Popconfirm title="删除后任务会保留，只是不再归入该里程碑" onConfirm={() => removeMut.mutate(m.id)}>
                        <Button type="link" size="small" danger>
                          删除
                        </Button>
                      </Popconfirm>
                    </div>
                  </div>
                ) : (
                  <span
                    className="mono tabular-nums"
                    style={{ color: m.overdue ? 'var(--sig-danger)' : 'var(--ink-3)', fontSize: 12 }}
                  >
                    {range}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal title="新建里程碑" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<{ name: string; startDate?: dayjs.Dayjs; dueDate?: dayjs.Dayjs }>
          layout="vertical"
          onFinish={(v) =>
            createMut.mutate({
              name: v.name,
              startDate: v.startDate?.format('YYYY-MM-DD'),
              dueDate: v.dueDate?.format('YYYY-MM-DD'),
            })
          }
        >
          <Form.Item name="name" label="名称" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="startDate" label="开始日期">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            name="dueDate"
            label="截止日期"
            dependencies={['startDate']}
            rules={[
              ({ getFieldValue }) => ({
                validator(_, value?: dayjs.Dayjs) {
                  const start = getFieldValue('startDate') as dayjs.Dayjs | undefined;
                  if (!start || !value || !value.isBefore(start, 'day')) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('截止日期不能早于开始日期'));
                },
              }),
            ]}
          >
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>

      <Modal title="编辑里程碑" open={!!editing} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        {editing && (
          <Form<{ name: string; startDate?: dayjs.Dayjs; dueDate?: dayjs.Dayjs }>
            layout="vertical"
            initialValues={{
              name: editing.name,
              startDate: editing.startDate ? dayjs(editing.startDate) : undefined,
              dueDate: editing.dueDate ? dayjs(editing.dueDate) : undefined,
            }}
            onFinish={(v) =>
              updateMut.mutate({
                id: editing.id,
                name: v.name,
                startDate: v.startDate ? v.startDate.format('YYYY-MM-DD') : null,
                dueDate: v.dueDate ? v.dueDate.format('YYYY-MM-DD') : null,
              })
            }
          >
            <Form.Item name="name" label="名称" rules={[{ required: true, max: 100 }]}>
              <Input />
            </Form.Item>
            <Form.Item name="startDate" label="开始日期">
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="dueDate"
              label="截止日期"
              dependencies={['startDate']}
              rules={[
                ({ getFieldValue }) => ({
                  validator(_, value?: dayjs.Dayjs) {
                    const start = getFieldValue('startDate') as dayjs.Dayjs | undefined;
                    if (!start || !value || !value.isBefore(start, 'day')) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error('截止日期不能早于开始日期'));
                  },
                }),
              ]}
            >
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

function milestoneRange(m: MilestoneView): string {
  const start = m.startDate ? `开始 ${dayjs(m.startDate).format('YYYY-MM-DD')}` : '';
  const due = m.dueDate ? `截止 ${dayjs(m.dueDate).format('YYYY-MM-DD')}` : '未设截止日期';
  return start ? `${start} · ${due}` : due;
}
