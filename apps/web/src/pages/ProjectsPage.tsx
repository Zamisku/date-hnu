import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Col, Empty, Form, Input, Modal, Progress, Row, Space, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { PROJECT_ROLE_LABEL, PROJECT_STATUS_LABEL, projectsApi, type ProjectInput } from '../api/projects';
import { hasPermission, useAuth } from '../store/auth';

interface FormValues {
  name: string;
  description?: string;
}

export function ProjectsPage() {
  const user = useAuth((s) => s.user);
  const canCreate = hasPermission(user, 'project.create');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: projectsApi.list });
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (params.get('create') !== '1') return;
    if (canCreate) setOpen(true);
    const next = new URLSearchParams(params);
    next.delete('create');
    setParams(next, { replace: true });
  }, [params, setParams, canCreate]);

  const createMut = useMutation({
    mutationFn: (input: ProjectInput) => projectsApi.create(input),
    onSuccess: (p) => {
      message.success('项目已创建');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      navigate(`/projects/${p.id}`);
    },
    onError: (e) => message.error(errorMessage(e)),
  });

  return (
    <>
      {canCreate && (
        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新建项目
          </Button>
        </div>
      )}

      {projects.data?.length === 0 ? (
        <Empty description="还没有项目" />
      ) : (
        <Row gutter={[16, 16]}>
          {projects.data?.map((p) => (
            <Col key={p.id} xs={24} sm={12} lg={8}>
              <Card hoverable loading={projects.isLoading} onClick={() => navigate(`/projects/${p.id}`)}>
                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                  <Typography.Text strong>{p.name}</Typography.Text>
                  <Tag>{PROJECT_STATUS_LABEL[p.status]}</Tag>
                </Space>
                <Progress percent={p.progress} size="small" status={p.overdue ? 'exception' : 'normal'} style={{ marginTop: 12 }} />
                <Space style={{ marginTop: 8 }}>
                  {p.overdue && <Tag color="error">逾期</Tag>}
                  <Typography.Text type="secondary">{p.memberCount} 名成员</Typography.Text>
                  {p.myRole && <Tag>{PROJECT_ROLE_LABEL[p.myRole]}</Tag>}
                  {p.endDate && (
                    <Typography.Text type="secondary">截止 {dayjs(p.endDate).format('YYYY-MM-DD')}</Typography.Text>
                  )}
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      <Modal title="新建项目" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <Form<FormValues>
          layout="vertical"
          onFinish={(v) => createMut.mutate({ name: v.name, description: v.description })}
        >
          <Form.Item name="name" label="项目名称" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={3} maxLength={2000} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>
    </>
  );
}
