import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Descriptions, Divider, Drawer, Form, Input, Modal, Select, Table, Tabs, Tag, message } from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { reportsApi, type ReportView } from '../api/reports';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { useAuth } from '../store/auth';

export function ReportsPage() {
  const queryClient = useQueryClient();
  const user = useAuth((s) => s.user);
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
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

  return (
    <>
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
          写汇报
        </Button>
      </div>
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key === 'inbox' ? 'inbox' : 'mine')}
        items={[
          { key: 'mine', label: '我提交的' },
          { key: 'inbox', label: '发给我的' },
        ]}
      />
      <Table<ReportView>
        rowKey="id"
        loading={list.isLoading}
        dataSource={list.data}
        pagination={false}
        columns={[
          { title: '标题', dataIndex: 'title' },
          { title: tab === 'mine' ? '接收人' : '提交人', render: (_, row) => (tab === 'mine' ? row.recipient.username : row.author.username) },
          {
            title: '状态',
            render: (_, row) => <Tag>{row.readAt ? '已读' : '未读'}</Tag>,
          },
          { title: '时间', dataIndex: 'createdAt', render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm') },
          {
            title: '操作',
            render: (_, row) => (
              <Button size="small" onClick={() => setParams((prev) => { const next = new URLSearchParams(prev); next.set('id', row.id); return next; })}>
                查看
              </Button>
            ),
          },
        ]}
      />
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
      <Drawer title={detail.data?.title ?? '汇报'} open={!!openId} width={480} onClose={() => setParams((prev) => { const next = new URLSearchParams(prev); next.delete('id'); return next; }, { replace: true })}>
        {detail.data && (
          <>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="提交人">{detail.data.author.username}</Descriptions.Item>
              <Descriptions.Item label="接收人">{detail.data.recipient.username}</Descriptions.Item>
              <Descriptions.Item label="周期">
                {detail.data.periodStart || detail.data.periodEnd
                  ? `${detail.data.periodStart ? dayjs(detail.data.periodStart).format('YYYY-MM-DD') : '—'} 至 ${detail.data.periodEnd ? dayjs(detail.data.periodEnd).format('YYYY-MM-DD') : '—'}`
                  : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="内容">{detail.data.content}</Descriptions.Item>
            </Descriptions>
            <Divider style={{ margin: '16px 0' }} />
            <AttachmentPanel
              entityType="report"
              entityId={detail.data.id}
              canUpload={
                !!user &&
                (detail.data.author.id === user.id || detail.data.recipient.id === user.id)
              }
              canDelete={(att) =>
                !!user &&
                (att.uploaderId === user.id || user.roles.some((role) => role.code === 'admin'))
              }
            />
          </>
        )}
      </Drawer>
    </>
  );
}
