import { BellOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Empty, Popover, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { notificationsApi, type NotificationView } from '../api/notifications';
import { getSocket } from '../lib/socket';
import { useAuth } from '../store/auth';

export function NotificationBell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useAuth((s) => s.user?.id);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: notificationsApi.unreadCount,
  });
  const list = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => notificationsApi.list(10),
  });

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onNewNotification = () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };

    socket.on('notification:new', onNewNotification);
    return () => {
      socket.off('notification:new', onNewNotification);
    };
  }, [queryClient, userId]);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] });

  async function open(n: NotificationView) {
    if (!n.readAt) await notificationsApi.markRead(n.id).catch(() => undefined);
    refresh();
    if (n.link) navigate(n.link);
  }

  async function markAll() {
    await notificationsApi.markAllRead();
    refresh();
  }

  const items = list.data ?? [];

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      styles={{
        container: {
          background: 'var(--bg-surface)',
          color: 'var(--ink-1)',
          boxShadow: 'var(--shadow-float)',
        },
      }}
      content={
        <div style={{ width: 320 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <Typography.Text strong style={{ color: 'var(--ink-1)' }}>
              通知
            </Typography.Text>
            <Button type="link" size="small" onClick={() => void markAll()} disabled={!(unread.data ?? 0)}>
              全部已读
            </Button>
          </div>
          {items.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有通知" />
          ) : (
            items.map((n) => (
              <div
                key={n.id}
                onClick={() => void open(n)}
                onMouseEnter={() => setHoverId(n.id)}
                onMouseLeave={() => setHoverId((current) => (current === n.id ? null : current))}
                style={{
                  padding: '8px 8px',
                  cursor: 'pointer',
                  borderTop: '1px solid var(--hairline)',
                  borderRadius: 8,
                  background: hoverId === n.id ? 'var(--bg-hover)' : 'transparent',
                  opacity: n.readAt ? 0.55 : 1,
                }}
              >
                <div style={{ color: 'var(--ink-1)' }}>{n.title}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  {dayjs(n.createdAt).format('MM-DD HH:mm')}
                </Typography.Text>
              </div>
            ))
          )}
        </div>
      }
    >
      <button type="button" className="icon-btn" aria-label="通知">
        <Badge count={unread.data ?? 0} size="small">
          <BellOutlined style={{ fontSize: 18 }} />
        </Badge>
      </button>
    </Popover>
  );
}
