import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Modal, Select, Spin, message } from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { reportsApi, type ReportView } from '../api/reports';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { StatusPill } from '../components/StatusPill';
import { useAuth } from '../store/auth';
import styles from './ReportsPage.module.css';

type WeekFilter = 'all' | 'week';
type KindFilter = 'all' | 'period' | 'note';

function inThisWeek(value: string): boolean {
  const date = dayjs(value);
  return date.isAfter(dayjs().startOf('week').subtract(1, 'millisecond')) && date.isBefore(dayjs().endOf('week').add(1, 'millisecond'));
}

function hasPeriod(row: ReportView): boolean {
  return Boolean(row.periodStart || row.periodEnd);
}

export function ReportsPage() {
  const queryClient = useQueryClient();
  const user = useAuth((s) => s.user);
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [week, setWeek] = useState<WeekFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const tab = params.get('tab') === 'inbox' ? 'inbox' : 'mine';

  useEffect(() => {
    if (params.get('create') !== '1') return;
    setCreating(true);
    const next = new URLSearchParams(params);
    next.delete('create');
    setParams(next, { replace: true });
  }, [params, setParams]);
  const openId = params.get('id');
  const list = useQuery({ queryKey: ['reports', tab], queryFn: () => reportsApi.list(tab) });
  const detail = useQuery({
    queryKey: ['report', openId],
    queryFn: () => reportsApi.get(openId ?? ''),
    enabled: !!openId,
  });
  const recipients = useQuery({ queryKey: ['report-recipients'], queryFn: reportsApi.recipients, enabled: creating });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
    void queryClient.invalidateQueries({ queryKey: ['report'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  function setTab(next: 'mine' | 'inbox') {
    const nextParams = new URLSearchParams(params);
    if (next === 'inbox') nextParams.set('tab', 'inbox');
    else nextParams.delete('tab');
    nextParams.delete('id');
    setParams(nextParams);
  }

  const openItem = useCallback(
    (id: string) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('id', id);
        return next;
      });
    },
    [setParams],
  );

  const createMut = useMutation({
    mutationFn: reportsApi.create,
    onSuccess: () => {
      message.success('已提交');
      setCreating(false);
      setTab('mine');
      invalidate();
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const rows = useMemo(() => {
    return (list.data ?? []).filter((row) => {
      if (week === 'week' && !inThisWeek(row.createdAt)) return false;
      if (kind === 'period' && !hasPeriod(row)) return false;
      if (kind === 'note' && hasPeriod(row)) return false;
      return true;
    });
  }, [kind, list.data, week]);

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
      if (rows.length === 0) return;
      event.preventDefault();
      const index = rows.findIndex((row) => row.id === openId);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = index < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, index + delta));
      const next = rows[nextIndex];
      if (next && next.id !== openId) openItem(next.id);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [creating, openId, openItem, rows]);

  const report = detail.data;

  return (
    <>
      <div className={styles.split}>
        <aside className={styles.listPane}>
          <div className={styles.listHead}>
            <h1 className={styles.listTitle}>汇报</h1>
            <button type="button" className={styles.pill} onClick={() => setCreating(true)}>
              写汇报
            </button>
          </div>
          <div className={styles.tabs} role="tablist">
            <button
              type="button"
              role="tab"
              className={tab === 'mine' ? 'u-tab active' : 'u-tab'}
              aria-selected={tab === 'mine'}
              onClick={() => setTab('mine')}
            >
              我提交的
            </button>
            <button
              type="button"
              role="tab"
              className={tab === 'inbox' ? 'u-tab active' : 'u-tab'}
              aria-selected={tab === 'inbox'}
              onClick={() => setTab('inbox')}
            >
              发给我的
            </button>
          </div>
          <div className={styles.filters}>
            <div className="seg-wrap" role="group" aria-label="时间">
              <button type="button" className={week === 'all' ? 'seg-btn active' : 'seg-btn'} aria-pressed={week === 'all'} onClick={() => setWeek('all')}>
                全部
              </button>
              <button type="button" className={week === 'week' ? 'seg-btn active' : 'seg-btn'} aria-pressed={week === 'week'} onClick={() => setWeek('week')}>
                本周
              </button>
            </div>
            <div className="seg-wrap" role="group" aria-label="类型">
              <button type="button" className={kind === 'all' ? 'seg-btn active' : 'seg-btn'} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
                全部类型
              </button>
              <button type="button" className={kind === 'period' ? 'seg-btn active' : 'seg-btn'} aria-pressed={kind === 'period'} onClick={() => setKind('period')}>
                周期
              </button>
              <button type="button" className={kind === 'note' ? 'seg-btn active' : 'seg-btn'} aria-pressed={kind === 'note'} onClick={() => setKind('note')}>
                即时
              </button>
            </div>
          </div>
          <div className={styles.list}>
            {list.isLoading ? (
              <div className={styles.loading}>
                <Spin />
              </div>
            ) : rows.length === 0 ? (
              <p className={styles.muted}>还没有汇报</p>
            ) : (
              rows.map((row) => {
                const active = row.id === openId;
                return (
                  <button
                    key={row.id}
                    type="button"
                    className={active ? `${styles.item} ${styles.itemActive}` : styles.item}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => openItem(row.id)}
                  >
                    <span className={styles.itemTop}>
                      <span className={styles.itemTitle}>{row.title}</span>
                      <StatusPill tone={row.readAt ? 'neutral' : 'info'} dot>
                        {row.readAt ? '已读' : '未读'}
                      </StatusPill>
                    </span>
                    <span className={styles.itemMeta}>
                      <span>{tab === 'mine' ? row.recipient.username : row.author.username}</span>
                      <span className="mono tabular-nums">{dayjs(row.createdAt).format('MM-DD HH:mm')}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>
        <section className={styles.detail}>
          {!openId ? (
            <div className={styles.empty}>选择一篇汇报阅读</div>
          ) : detail.isLoading ? (
            <div className={styles.loading}>
              <Spin />
            </div>
          ) : report ? (
            <div className={styles.detailScroll}>
              <article className={styles.canvas}>
                <h2 className={styles.title}>{report.title}</h2>
                <p className={styles.meta}>
                  <span>提交人 {report.author.username}</span>
                  <span>接收人 {report.recipient.username}</span>
                  <span className="mono tabular-nums">
                    {report.periodStart || report.periodEnd
                      ? `${report.periodStart ? dayjs(report.periodStart).format('YYYY-MM-DD') : '—'} 至 ${report.periodEnd ? dayjs(report.periodEnd).format('YYYY-MM-DD') : '—'}`
                      : '无周期'}
                  </span>
                  <span className="mono tabular-nums">{dayjs(report.createdAt).format('YYYY-MM-DD HH:mm')}</span>
                </p>
                <div className={styles.prose}>
                  <MarkdownEditor value={report.content} readOnly />
                </div>
                <div className={styles.files}>
                  <AttachmentPanel
                    entityType="report"
                    entityId={report.id}
                    canUpload={!!user && (report.author.id === user.id || report.recipient.id === user.id)}
                    canDelete={(att) =>
                      !!user && (att.uploaderId === user.id || user.roles.some((role) => role.code === 'admin'))
                    }
                  />
                </div>
              </article>
            </div>
          ) : null}
        </section>
      </div>
      <Modal title="写汇报" open={creating} onCancel={() => setCreating(false)} footer={null} destroyOnHidden>
        <Form<{ title: string; content: string; dates?: [Dayjs, Dayjs]; recipientId: string }>
          layout="vertical"
          onFinish={(value) =>
            createMut.mutate({
              title: value.title,
              content: value.content,
              periodStart: value.dates?.[0]?.format('YYYY-MM-DD'),
              periodEnd: value.dates?.[1]?.format('YYYY-MM-DD'),
              recipientId: value.recipientId,
            })
          }
        >
          <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, max: 100, message: '请填写标题' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="content" label="内容" rules={[{ required: true, whitespace: true, message: '请填写内容' }]}>
            <Input.TextArea rows={6} maxLength={5000} />
          </Form.Item>
          <Form.Item name="dates" label="周期">
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="recipientId" label="交给" rules={[{ required: true, message: '请选择接收人' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="教师或实验室管理员"
              options={(recipients.data ?? []).map((person) => ({
                value: person.id,
                label: person.department ? `${person.username}（${person.department.name}）` : person.username,
              }))}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            提交
          </Button>
        </Form>
      </Modal>
    </>
  );
}
