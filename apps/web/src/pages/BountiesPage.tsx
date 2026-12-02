import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Modal, Popconfirm, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BOUNTY_STATUS_LABEL, bountiesApi, type BountyInput, type BountyStatus, type BountyView } from '../api/bounties';
import { errorMessage } from '../api/client';
import { PageShell } from '../components/PageShell';
import { PlusIcon } from '../components/Icons';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { hasPermission, useAuth } from '../store/auth';
import styles from './BountiesPage.module.css';

type BountyFilter = 'all' | BountyStatus;

const FILTERS: Array<{ key: BountyFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'open', label: '招募中' },
  { key: 'claimed', label: '已认领' },
  { key: 'closed', label: '已关闭' },
];

function bountyTone(status: BountyStatus): StatusPillTone {
  if (status === 'open') return 'info';
  if (status === 'claimed') return 'warn';
  return 'neutral';
}

export function BountiesPage() {
  const me = useAuth((s) => s.user);
  const canPost = hasPermission(me, 'project.view_all');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const bounties = useQuery({ queryKey: ['bounties'], queryFn: bountiesApi.list });
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<BountyFilter>('all');
  const [pinned, setPinned] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['bounties'] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };
  const fail = (error: unknown) => message.error(errorMessage(error));

  const createMut = useMutation({
    mutationFn: (input: BountyInput) => bountiesApi.create(input),
    onSuccess: () => {
      message.success('悬赏已发布');
      setOpen(false);
      invalidate();
    },
    onError: fail,
  });
  const claimMut = useMutation({
    mutationFn: (id: string) => bountiesApi.claim(id),
    onSuccess: (res) => {
      message.success('认领成功，已为你创建项目');
      invalidate();
      navigate(`/projects/${res.projectId}`);
    },
    onError: fail,
  });
  const closeMut = useMutation({
    mutationFn: (id: string) => bountiesApi.close(id),
    onSuccess: () => invalidate(),
    onError: fail,
  });

  const rows = (bounties.data ?? []).filter((item) => filter === 'all' || item.status === filter);

  return (
    <PageShell
      maxWidth={1040}
      title="项目悬赏"
      subtitle="认领后会为你创建项目。"
      extra={
        canPost ? (
          <button type="button" className={styles.publish} onClick={() => setOpen(true)}>
            <PlusIcon width="14" height="14" /> 发布悬赏
          </button>
        ) : null
      }
    >
      <div className={styles.head}>
        <div className="seg-wrap" role="group" aria-label="悬赏状态">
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
        <span className={`${styles.count} tabular-nums`}>{bounties.data ? rows.length : ''}</span>
      </div>

      {bounties.data?.length === 0 ? (
        <p className={styles.empty}>还没有悬赏</p>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>这个状态下没有悬赏</p>
      ) : (
        rows.map((item) => (
          <BountyRow
            key={item.id}
            bounty={item}
            myId={me?.id}
            canPost={canPost}
            pinned={pinned === item.id}
            claimPending={claimMut.isPending}
            onPin={(next) => setPinned(next ? item.id : null)}
            onClaim={() => claimMut.mutate(item.id)}
            onClose={() => closeMut.mutate(item.id)}
            onOpenProject={() => {
              if (item.projectId) navigate(`/projects/${item.projectId}`);
            }}
          />
        ))
      )}

      <Modal title="发布悬赏" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <Form<{ title: string; description?: string; deadline?: dayjs.Dayjs }>
          layout="vertical"
          onFinish={(value) =>
            createMut.mutate({
              title: value.title,
              description: value.description,
              deadline: value.deadline?.format('YYYY-MM-DD'),
            })
          }
        >
          <Form.Item name="title" label="需求标题" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="需求描述">
            <Input.TextArea rows={4} maxLength={5000} />
          </Form.Item>
          <Form.Item name="deadline" label="截止日期">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            发布
          </Button>
        </Form>
      </Modal>
    </PageShell>
  );
}

function BountyRow(props: {
  bounty: BountyView;
  myId: string | undefined;
  canPost: boolean;
  pinned: boolean;
  claimPending: boolean;
  onPin: (open: boolean) => void;
  onClaim: () => void;
  onClose: () => void;
  onOpenProject: () => void;
}) {
  const { bounty: b } = props;
  const canClaim = b.status === 'open' && b.poster.id !== props.myId;
  const canClose = b.status === 'open' && b.poster.id === props.myId && props.canPost;
  const canOpen = b.status === 'claimed' && Boolean(b.projectId);

  return (
    <div className={props.pinned ? `calm-row ${styles.hold}` : 'calm-row'}>
      <div className={styles.copy}>
        <div className={styles.title}>{b.title}</div>
        <div className={styles.desc}>{b.description || '无描述'}</div>
        <div className={styles.metaLine}>
          发布人 {b.poster.username}
          {b.claimedBy ? ` · 认领人 ${b.claimedBy.username}` : ''}
        </div>
      </div>
      <div className="row-right">
        <div className="row-meta-rest">
          <StatusPill tone={bountyTone(b.status)} dot>
            {BOUNTY_STATUS_LABEL[b.status]}
          </StatusPill>
          {b.deadline ? <span className="mono">{dayjs(b.deadline).format('YYYY-MM-DD')}</span> : null}
        </div>
        <div className="row-actions-hover">
          {canClaim ? (
            <Popconfirm title="认领后将为你创建项目，确定？" onOpenChange={props.onPin} onConfirm={props.onClaim}>
              <button type="button" className={styles.textBtn} disabled={props.claimPending}>
                认领
              </button>
            </Popconfirm>
          ) : null}
          {canClose ? (
            <Popconfirm title="关闭后无人可以再认领，确定？" onOpenChange={props.onPin} onConfirm={props.onClose}>
              <button type="button" className={`${styles.textBtn} ${styles.dangerBtn}`}>
                关闭
              </button>
            </Popconfirm>
          ) : null}
          {canOpen ? (
            <button type="button" className={styles.textBtn} onClick={props.onOpenProject}>
              查看项目
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
