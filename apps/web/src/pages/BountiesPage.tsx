import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, DatePicker, Empty, Form, Input, Modal, Popconfirm, Row, Space, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BOUNTY_STATUS_LABEL, bountiesApi, type BountyInput, type BountyStatus } from '../api/bounties';
import { errorMessage } from '../api/client';
import { hasPermission, useAuth } from '../store/auth';

export function BountiesPage() {
  const me = useAuth((s) => s.user);
  const canPost = hasPermission(me, 'project.view_all');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const bounties = useQuery({ queryKey: ['bounties'], queryFn: bountiesApi.list });
  const [open, setOpen] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['bounties'] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };
  const fail = (e: unknown) => message.error(errorMessage(e));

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

  return (
    <>
      {canPost && (
        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            发布悬赏
          </Button>
        </div>
      )}

      {bounties.data?.length === 0 ? (
        <Empty description="还没有悬赏" />
      ) : (
        <Row gutter={[16, 16]}>
          {bounties.data?.map((b) => (
            <Col key={b.id} xs={24} sm={12} lg={8}>
              <Card
                title={b.title}
                extra={<Tag>{BOUNTY_STATUS_LABEL[b.status]}</Tag>}
                actions={actionsFor(b, me?.id, canPost, claimMut, closeMut, navigate)}
              >
                <Typography.Paragraph ellipsis={{ rows: 3 }} style={{ minHeight: 66 }}>
                  {b.description || '无描述'}
                </Typography.Paragraph>
                <Space direction="vertical" size={2}>
                  <Typography.Text type="secondary">发布人：{b.poster.username}</Typography.Text>
                  {b.deadline && (
                    <Typography.Text type="secondary">截止 {dayjs(b.deadline).format('YYYY-MM-DD')}</Typography.Text>
                  )}
                  {b.claimedBy && <Typography.Text type="secondary">认领人：{b.claimedBy.username}</Typography.Text>}
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      <Modal title="发布悬赏" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <Form<{ title: string; description?: string; deadline?: dayjs.Dayjs }>
          layout="vertical"
          onFinish={(v) =>
            createMut.mutate({
              title: v.title,
              description: v.description,
              deadline: v.deadline?.format('YYYY-MM-DD'),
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
    </>
  );
}

function actionsFor(
  b: { id: string; status: BountyStatus; poster: { id: string }; projectId: string | null },
  myId: string | undefined,
  canPost: boolean,
  claimMut: { mutate: (id: string) => void; isPending: boolean },
  closeMut: { mutate: (id: string) => void },
  navigate: (path: string) => void,
) {
  const nodes = [];
  if (b.status === 'open' && b.poster.id !== myId) {
    nodes.push(
      <Popconfirm key="claim" title="认领后将为你创建项目，确定？" onConfirm={() => claimMut.mutate(b.id)}>
        <Button type="link" loading={claimMut.isPending}>
          认领
        </Button>
      </Popconfirm>,
    );
  }
  if (b.status === 'open' && b.poster.id === myId && canPost) {
    nodes.push(
      <Popconfirm key="close" title="关闭后无人可以再认领，确定？" onConfirm={() => closeMut.mutate(b.id)}>
        <Button type="link" danger>
          关闭
        </Button>
      </Popconfirm>,
    );
  }
  if (b.status === 'claimed' && b.projectId) {
    nodes.push(
      <Button key="project" type="link" onClick={() => navigate(`/projects/${b.projectId}`)}>
        查看项目
      </Button>,
    );
  }
  return nodes.length > 0 ? nodes : undefined;
}
