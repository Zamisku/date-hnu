import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, List, Modal, Popconfirm, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { announcementsApi, type AnnouncementView } from '../api/announcements';
import { errorMessage } from '../api/client';
import { hasPermission, useAuth } from '../store/auth';

export function AnnouncementsPage() {
  const me = useAuth((s) => s.user);
  const canPublish = hasPermission(me, 'announcement.publish');
  const canManage = hasPermission(me, 'user.manage');
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['announcements'], queryFn: announcementsApi.list });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<AnnouncementView | null>(null);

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

  async function show(item: AnnouncementView) {
    const detail = await announcementsApi.get(item.id);
    setOpen(detail);
    invalidate();
  }

  return (
    <>
      {canPublish && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            发布公告
          </Button>
        </div>
      )}
      <List
        loading={list.isLoading}
        dataSource={list.data}
        locale={{ emptyText: '还没有公告' }}
        renderItem={(item) => (
          <List.Item style={{ cursor: 'pointer' }} onClick={() => void show(item)}>
            <List.Item.Meta
              title={
                <span>
                  {item.unread && <Tag>未读</Tag>}
                  {item.title}
                </span>
              }
              description={`${item.author.username} · ${dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}`}
            />
          </List.Item>
        )}
      />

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

      <Drawer
        title={open?.title}
        open={!!open}
        onClose={() => setOpen(null)}
        width={480}
        extra={
          open && (open.author.id === me?.id || canManage) ? (
            <Popconfirm title="删除这条公告？" onConfirm={() => removeMut.mutate(open.id)}>
              <Button danger size="small">
                删除
              </Button>
            </Popconfirm>
          ) : null
        }
      >
        {open && (
          <>
            <Typography.Text type="secondary">
              {open.author.username} · {dayjs(open.createdAt).format('YYYY-MM-DD HH:mm')}
            </Typography.Text>
            <Typography.Paragraph style={{ marginTop: 16, whiteSpace: 'pre-wrap' }}>
              {open.content || '无正文'}
            </Typography.Paragraph>
          </>
        )}
      </Drawer>
    </>
  );
}
