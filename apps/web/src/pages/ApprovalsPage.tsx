import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  APPROVAL_STATUS_LABEL,
  APPROVAL_TYPE_LABEL,
  approvalsApi,
  type ApprovalStatus,
  type ApprovalType,
  type ApprovalView,
  type ApproverOption,
  type CreateApprovalInput,
} from '../api/approvals';
import { errorMessage } from '../api/client';
import { hasPermission, useAuth } from '../store/auth';

function statusTag(status: ApprovalStatus) {
  return <Tag color={status === 'rejected' ? 'error' : undefined}>{APPROVAL_STATUS_LABEL[status]}</Tag>;
}

const TYPE_OPTIONS = (Object.keys(APPROVAL_TYPE_LABEL) as ApprovalType[]).map((value) => ({
  value,
  label: APPROVAL_TYPE_LABEL[value],
}));

export function ApprovalsPage() {
  const me = useAuth((s) => s.user);
  const canReview = hasPermission(me, 'approval.review');
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const tab = canReview && params.get('tab') === 'inbox' ? 'inbox' : 'mine';
  const openId = params.get('id');

  const list = useQuery({ queryKey: ['approvals', tab], queryFn: () => approvalsApi.list(tab) });
  const detail = useQuery({
    queryKey: ['approval', openId],
    queryFn: () => approvalsApi.get(openId ?? ''),
    enabled: !!openId,
  });
  const approvers = useQuery({
    queryKey: ['approval-approvers'],
    queryFn: approvalsApi.approvers,
    enabled: creating,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    void queryClient.invalidateQueries({ queryKey: ['approval'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };
  const fail = (e: unknown) => message.error(errorMessage(e));

  function setTab(next: 'mine' | 'inbox') {
    const nextParams = new URLSearchParams(params);
    if (next === 'inbox') nextParams.set('tab', 'inbox');
    else nextParams.delete('tab');
    nextParams.delete('id');
    setParams(nextParams);
  }

  function openItem(id: string) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('id', id);
    setParams(nextParams);
  }

  function closeDrawer() {
    const nextParams = new URLSearchParams(params);
    nextParams.delete('id');
    setParams(nextParams, { replace: true });
  }

  const createMut = useMutation({
    mutationFn: approvalsApi.create,
    onSuccess: () => {
      message.success('已提交');
      setCreating(false);
      setTab('mine');
      invalidate();
    },
    onError: fail,
  });
  const approveMut = useMutation({
    mutationFn: (v: { id: string; comment?: string }) => approvalsApi.approve(v.id, v.comment),
    onSuccess: () => {
      message.success('已通过');
      invalidate();
    },
    onError: fail,
  });
  const rejectMut = useMutation({
    mutationFn: (v: { id: string; comment: string }) => approvalsApi.reject(v.id, v.comment),
    onSuccess: () => {
      message.success('已退回');
      invalidate();
    },
    onError: fail,
  });
  const cancelMut = useMutation({
    mutationFn: approvalsApi.cancel,
    onSuccess: () => {
      message.success('已撤回');
      invalidate();
    },
    onError: fail,
  });

  const row = detail.data;

  return (
    <>
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
          新建申请
        </Button>
      </div>
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key === 'inbox' ? 'inbox' : 'mine')}
        items={[
          { key: 'mine', label: '我发起的' },
          ...(canReview ? [{ key: 'inbox', label: '待我审批' }] : []),
        ]}
      />
      <Table<ApprovalView>
        rowKey="id"
        loading={list.isLoading}
        dataSource={list.data}
        pagination={false}
        columns={[
          { title: '类型', dataIndex: 'type', render: (t: ApprovalType) => APPROVAL_TYPE_LABEL[t] },
          { title: '标题', dataIndex: 'title' },
          {
            title: '状态',
            dataIndex: 'status',
            render: (s: ApprovalStatus) => statusTag(s),
          },
          {
            title: tab === 'mine' ? '审批人' : '申请人',
            render: (_, item) => (tab === 'mine' ? item.approver.username : item.applicant.username),
          },
          { title: '提交时间', dataIndex: 'createdAt', render: (v: string) => dayjs(v).format('YYYY-MM-DD HH:mm') },
          {
            title: '操作',
            render: (_, item) => (
              <Button size="small" onClick={() => openItem(item.id)}>
                查看
              </Button>
            ),
          },
        ]}
      />

      <CreateModal
        open={creating}
        loading={createMut.isPending}
        approvers={approvers.data ?? []}
        onCancel={() => setCreating(false)}
        onSubmit={(input) => createMut.mutate(input)}
      />

      <Drawer
        title={row ? `${APPROVAL_TYPE_LABEL[row.type]} · ${row.title}` : '申请'}
        open={!!openId}
        onClose={closeDrawer}
        width={440}
      >
        {detail.isError && <Typography.Text type="danger">{errorMessage(detail.error)}</Typography.Text>}
        {row && (
          <>
            <Descriptions column={1} size="small" style={{ marginBottom: 16 }}>
              <Descriptions.Item label="状态">
                {statusTag(row.status)}
              </Descriptions.Item>
              <Descriptions.Item label="申请人">{row.applicant.username}</Descriptions.Item>
              <Descriptions.Item label="审批人">{row.approver.username}</Descriptions.Item>
              <Descriptions.Item label="事由">{row.content || '—'}</Descriptions.Item>
              <Descriptions.Item label="起止">{dateSpan(row)}</Descriptions.Item>
              <Descriptions.Item label="进度">{progressText(row)}</Descriptions.Item>
              {row.comment ? <Descriptions.Item label="审批意见">{row.comment}</Descriptions.Item> : null}
            </Descriptions>
            {row.status === 'pending' && row.approver.id === me?.id && (
              <DecisionForm
                loading={approveMut.isPending || rejectMut.isPending}
                onApprove={(comment) => approveMut.mutate({ id: row.id, comment })}
                onReject={(comment) => rejectMut.mutate({ id: row.id, comment })}
              />
            )}
            {row.status === 'pending' && row.applicant.id === me?.id && (
              <Popconfirm title="撤回这张申请？" onConfirm={() => cancelMut.mutate(row.id)}>
                <Button danger loading={cancelMut.isPending}>
                  撤回
                </Button>
              </Popconfirm>
            )}
          </>
        )}
      </Drawer>
    </>
  );
}

function dateSpan(row: ApprovalView) {
  if (!row.startDate && !row.endDate) return '—';
  const start = row.startDate ? dayjs(row.startDate).format('YYYY-MM-DD') : '—';
  const end = row.endDate ? dayjs(row.endDate).format('YYYY-MM-DD') : '—';
  return `${start} 至 ${end}`;
}

function progressText(row: ApprovalView) {
  if (row.status === 'pending') return `等待 ${row.approver.username} 审批`;
  const when = row.decidedAt ? dayjs(row.decidedAt).format('YYYY-MM-DD HH:mm') : '';
  if (row.status === 'approved') return `${row.approver.username} 于 ${when} 通过`;
  if (row.status === 'rejected') return `${row.approver.username} 于 ${when} 退回`;
  return when ? `已于 ${when} 撤回` : '已撤回';
}

function CreateModal(props: {
  open: boolean;
  loading: boolean;
  approvers: ApproverOption[];
  onCancel: () => void;
  onSubmit: (input: CreateApprovalInput) => void;
}) {
  return (
    <Modal title="新建申请" open={props.open} onCancel={props.onCancel} footer={null} destroyOnHidden>
      <Form<{ type: ApprovalType; title: string; content?: string; dates?: [Dayjs, Dayjs]; approverId: string }>
        layout="vertical"
        onFinish={(v) =>
          props.onSubmit({
            type: v.type,
            title: v.title,
            content: v.content,
            startDate: v.dates?.[0]?.format('YYYY-MM-DD'),
            endDate: v.dates?.[1]?.format('YYYY-MM-DD'),
            approverId: v.approverId,
          })
        }
      >
        <Form.Item name="type" label="类型" rules={[{ required: true, message: '请选择类型' }]}>
          <Select options={TYPE_OPTIONS} />
        </Form.Item>
        <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, max: 100, message: '请填写标题' }]}>
          <Input />
        </Form.Item>
        <Form.Item name="content" label="事由">
          <Input.TextArea rows={4} maxLength={2000} />
        </Form.Item>
        <Form.Item name="dates" label="起止日期">
          <DatePicker.RangePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="approverId" label="审批人" rules={[{ required: true, message: '请选择审批人' }]}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="教师或实验室管理员"
            options={props.approvers.map((u) => ({
              value: u.id,
              label: u.department ? `${u.username}（${u.department.name}）` : u.username,
            }))}
          />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={props.loading} block>
          提交
        </Button>
      </Form>
    </Modal>
  );
}

function DecisionForm(props: {
  loading: boolean;
  onApprove: (comment?: string) => void;
  onReject: (comment: string) => void;
}) {
  return (
    <Form layout="vertical">
      <Form.Item name="comment" label="审批意见">
        <Input.TextArea rows={3} maxLength={500} placeholder="退回时必填" />
      </Form.Item>
      <Form.Item shouldUpdate noStyle>
        {({ getFieldValue }) => {
          const comment = String(getFieldValue('comment') ?? '');
          return (
            <Space>
              <Button type="primary" loading={props.loading} onClick={() => props.onApprove(comment.trim() || undefined)}>
                通过
              </Button>
              <Button
                danger
                loading={props.loading}
                onClick={() => {
                  if (!comment.trim()) {
                    message.warning('退回时请填写原因');
                    return;
                  }
                  props.onReject(comment.trim());
                }}
              >
                退回
              </Button>
            </Space>
          );
        }}
      </Form.Item>
    </Form>
  );
}
