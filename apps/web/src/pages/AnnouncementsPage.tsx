import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Popconfirm, Spin, message } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { announcementsApi, type AnnouncementView } from '../api/announcements';
import { errorMessage } from '../api/client';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { StatusPill } from '../components/StatusPill';
import { hasPermission, useAuth } from '../store/auth';
import styles from './AnnouncementsPage.module.css';

export function AnnouncementsPage() {
  const me = useAuth((s) => s.user);
  const canPublish = hasPermission(me, 'announcement.publish');
  const canManage = hasPermission(me, 'user.manage');
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['announcements'], queryFn: announcementsApi.list });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<AnnouncementView | null>(null);
  const showSeq = useRef(0);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['announcements'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const createMut = useMutation({
    mutationFn: announcementsApi.create,
    onSuccess: () => {
      message.success('公告已发布');
      setCreating(false);
      invalidate();
    },
    onError: (e) => message.error(errorMessage(e)),
  });
  const removeMut = useMutation({
    mutationFn: announcementsApi.remove,
    onSuccess: () => {
      setOpen(null);
      invalidate();
    },
    onError: (e) => message.error(errorMessage(e)),
  });

  const show = useCallback(
    async (item: AnnouncementView) => {
      const seq = ++showSeq.current;
      try {
        const detail = await announcementsApi.get(item.id);
        if (seq !== showSeq.current) return;
        setOpen(detail);
        void queryClient.invalidateQueries({ queryKey: ['announcements'] });
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      } catch (error) {
        if (seq === showSeq.current) message.error(errorMessage(error));
      }
    },
    [queryClient],
  );

  const items = useMemo(() => list.data ?? [], [list.data]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (creating) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (items.length === 0) return;
      event.preventDefault();
      const index = items.findIndex((item) => item.id === open?.id);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = index < 0 ? 0 : Math.min(items.length - 1, Math.max(0, index + delta));
      const next = items[nextIndex];
      if (next && next.id !== open?.id) void show(next);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [creating, items, open?.id, show]);

  const canDelete = !!open && (open.author.id === me?.id || canManage);

  return (
    <>
      <div className={styles.split}>
        <aside className={styles.listPane}>
          <div className={styles.listHead}>
            <h1 className={styles.listTitle}>公告</h1>
            {canPublish ? (
              <button type="button" className={styles.pill} onClick={() => setCreating(true)}>
                发布公告
              </button>
            ) : null}
          </div>
          <div className={styles.list} aria-keyshortcuts="ArrowUp ArrowDown">
            {list.isLoading ? (
              <div className={styles.loading}>
                <Spin />
              </div>
            ) : items.length === 0 ? (
              <p className={styles.muted}>还没有公告</p>
            ) : (
              items.map((item) => {
                const active = item.id === open?.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={active ? `${styles.item} ${styles.itemActive}` : styles.item}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => void show(item)}
                  >
                    <span className={styles.itemTop}>
                      {item.unread ? <span className={styles.dot} aria-hidden="true" /> : null}
                      <span className={styles.itemTitle}>{item.title}</span>
                      {item.unread ? (
                        <StatusPill tone="warn" dot>
                          未读
                        </StatusPill>
                      ) : null}
                    </span>
                    <span className={styles.itemMeta}>
                      <span>{item.author.username}</span>
                      <span className="mono tabular-nums">{dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>
        <section className={styles.detail}>
          {!open ? (
            <div className={styles.empty}>选择一条公告阅读</div>
          ) : (
            <article className={styles.canvas}>
              <div className={styles.titleRow}>
                <h2 className={styles.title}>{open.title}</h2>
                {canDelete ? (
                  <Popconfirm title="删除这条公告？" onConfirm={() => removeMut.mutate(open.id)}>
                    <Button danger size="small" loading={removeMut.isPending}>
                      删除
                    </Button>
                  </Popconfirm>
                ) : null}
              </div>
              <p className={`${styles.meta} mono tabular-nums`}>
                {open.author.username} · {dayjs(open.createdAt).format('YYYY-MM-DD HH:mm')}
              </p>
              <div className={styles.prose}>
                {open.content?.trim() ? <MarkdownEditor value={open.content} readOnly /> : <p>无正文</p>}
              </div>
            </article>
          )}
        </section>
      </div>

      <Modal title="发布公告" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<{ title: string; content?: string }> layout="vertical" onFinish={(v) => createMut.mutate(v)}>
          <Form.Item name="title" label="标题" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="content" label="正文">
            <Input.TextArea rows={6} maxLength={5000} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            发布
          </Button>
        </Form>
      </Modal>
    </>
  );
}
