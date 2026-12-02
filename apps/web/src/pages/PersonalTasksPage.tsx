import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Modal, Popconfirm, Select, message } from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import {
  PERSONAL_STATUS_LABEL,
  personalTasksApi,
  type PersonalTaskStatus,
  type PersonalTaskView,
} from '../api/personalTasks';
import { PageShell } from '../components/PageShell';
import { ArrowUpIcon } from '../components/Icons';
import { StatusPill } from '../components/StatusPill';
import { StatusRing } from '../components/StatusRing';
import styles from './PersonalTasksPage.module.css';

type TaskFilter = 'all' | 'open' | 'done' | 'overdue';

const STATUS_OPTIONS = (Object.keys(PERSONAL_STATUS_LABEL) as PersonalTaskStatus[]).map((value) => ({
  value,
  label: PERSONAL_STATUS_LABEL[value],
}));

const FILTERS: Array<{ key: TaskFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'open', label: '未完成' },
  { key: 'done', label: '已完成' },
  { key: 'overdue', label: '已逾期' },
];

type TaskPatch = {
  title?: string;
  status?: PersonalTaskStatus;
  dueDate?: string | null;
  description?: string;
};

function saveTask(id: string, patch: TaskPatch) {
  return personalTasksApi.update(id, patch as Parameters<typeof personalTasksApi.update>[1]);
}

function matches(task: PersonalTaskView, filter: TaskFilter) {
  if (filter === 'open') return task.status !== 'done';
  if (filter === 'done') return task.status === 'done';
  if (filter === 'overdue') return task.overdue;
  return true;
}

export function PersonalTasksPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const titleRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [due, setDue] = useState('');
  const [editing, setEditing] = useState<PersonalTaskView | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);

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
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['personal-tasks'] });
      const previous = queryClient.getQueryData<PersonalTaskView[]>(['personal-tasks']);
      const optimistic: PersonalTaskView = {
        id: `optimistic-${Date.now()}`,
        title: input.title,
        description: input.description ?? '',
        status: 'todo',
        dueDate: input.dueDate ?? null,
        overdue: false,
        createdAt: new Date().toISOString(),
      };
      queryClient.setQueryData<PersonalTaskView[]>(['personal-tasks'], (current) => [optimistic, ...(current ?? [])]);
      return { previous };
    },
    onSuccess: () => {
      setTitle('');
      setNotes('');
      setDue('');
      message.success('已添加');
    },
    onError: (error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(['personal-tasks'], context.previous);
      fail(error);
    },
    onSettled: () => invalidate(),
  });
  const updateMut = useMutation({
    mutationFn: (value: { id: string; patch: TaskPatch }) => saveTask(value.id, value.patch),
    onSuccess: () => {
      setEditing(null);
      invalidate();
    },
    onError: fail,
  });
  const removeMut = useMutation({
    mutationFn: personalTasksApi.remove,
    onSuccess: () => invalidate(),
    onError: fail,
  });

  const rows = (list.data ?? []).filter((task) => matches(task, filter));

  function onCreate(event: FormEvent) {
    event.preventDefault();
    const nextTitle = title.trim();
    if (!nextTitle) {
      message.warning('请填写标题');
      return;
    }
    createMut.mutate({
      title: nextTitle,
      description: notes.trim() || undefined,
      dueDate: due || undefined,
    });
  }

  function toggleDone(task: PersonalTaskView) {
    updateMut.mutate({ id: task.id, patch: { status: task.status === 'done' ? 'todo' : 'done' } });
  }

  return (
    <PageShell maxWidth={860} title="个人任务" subtitle="只属于自己，不挂在项目上。">
      <form className={`omni-shell ${styles.omni}`} onSubmit={onCreate}>
        <div className={styles.omniMain}>
          <input
            ref={titleRef}
            className={styles.omniInput}
            value={title}
            placeholder="要做的事，回车添加"
            aria-label="待办标题"
            maxLength={100}
            onChange={(event) => setTitle(event.target.value)}
          />
          <button type="submit" className={styles.send} aria-label="添加" disabled={createMut.isPending}>
            <ArrowUpIcon />
          </button>
        </div>
        <div className={styles.omniMeta}>
          <input className={styles.date} type="date" aria-label="截止日期" value={due} onChange={(event) => setDue(event.target.value)} />
          <input
            className={styles.notes}
            value={notes}
            placeholder="备注（可选）"
            aria-label="备注"
            maxLength={2000}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </form>

      <div className={styles.toolbar}>
        <div className="seg-wrap" role="group" aria-label="任务筛选">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={filter === item.key ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={filter === item.key}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className={`${styles.count} tabular-nums`}>{rows.length}</span>
      </div>

      {list.isLoading ? null : rows.length === 0 ? (
        <p className={styles.empty}>{filter === 'all' ? '还没有个人任务' : '这个范围里没有任务'}</p>
      ) : (
        rows.map((task) => (
          <div key={task.id} className={pinned === task.id ? `calm-row ${styles.hold}` : 'calm-row'}>
            <div className={styles.rowMain}>
              <StatusRing
                status={task.status}
                overdue={task.overdue}
                disabled={updateMut.isPending}
                ariaLabel={task.status === 'done' ? `将「${task.title}」标为未完成` : `完成「${task.title}」`}
                onClick={() => toggleDone(task)}
              />
              <div className={styles.copy}>
                <div className={task.overdue && task.status !== 'done' ? `${styles.title} ${styles.overdueTitle}` : styles.title}>
                  {task.title}
                </div>
                {task.description ? <div className={styles.notesLine}>{task.description}</div> : null}
              </div>
            </div>
            <div className="row-right">
              <div className="row-meta-rest">
                <span className="mono">{task.dueDate ? dayjs(task.dueDate).format('YYYY-MM-DD') : '—'}</span>
                {task.overdue ? (
                  <StatusPill tone="danger" dot>
                    逾期
                  </StatusPill>
                ) : (
                  <StatusPill tone={task.status === 'done' ? 'ok' : task.status === 'doing' ? 'info' : 'neutral'} dot>
                    {PERSONAL_STATUS_LABEL[task.status]}
                  </StatusPill>
                )}
              </div>
              <div className="row-actions-hover">
                <button type="button" className={styles.textBtn} onClick={() => setEditing(task)}>
                  编辑
                </button>
                <Popconfirm
                  title="删除这条待办？"
                  onOpenChange={(open) => setPinned(open ? task.id : null)}
                  onConfirm={() => removeMut.mutate(task.id)}
                >
                  <button type="button" className={`${styles.textBtn} ${styles.dangerBtn}`}>
                    删除
                  </button>
                </Popconfirm>
              </div>
            </div>
          </div>
        ))
      )}

      <Modal title="编辑待办" open={editing !== null} onCancel={() => setEditing(null)} footer={null} destroyOnHidden>
        {editing ? (
          <Form<{ title: string; description?: string; status: PersonalTaskStatus; dueDate?: Dayjs }>
            key={editing.id}
            layout="vertical"
            initialValues={{
              title: editing.title,
              description: editing.description,
              status: editing.status,
              dueDate: editing.dueDate ? dayjs(editing.dueDate) : undefined,
            }}
            onFinish={(value) =>
              updateMut.mutate({
                id: editing.id,
                patch: {
                  title: value.title.trim(),
                  description: value.description?.trim() ?? '',
                  status: value.status,
                  dueDate: value.dueDate ? value.dueDate.format('YYYY-MM-DD') : null,
                },
              })
            }
          >
            <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, max: 100, message: '请填写标题' }]}>
              <Input maxLength={100} />
            </Form.Item>
            <Form.Item name="description" label="备注">
              <Input.TextArea rows={3} maxLength={2000} />
            </Form.Item>
            <Form.Item name="status" label="状态">
              <Select options={STATUS_OPTIONS} />
            </Form.Item>
            <Form.Item name="dueDate" label="截止日期">
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={updateMut.isPending} block>
              保存
            </Button>
          </Form>
        ) : null}
      </Modal>
    </PageShell>
  );
}
