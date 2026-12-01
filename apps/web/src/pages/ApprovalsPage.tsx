import { DeleteOutlined, PlusOutlined, SwapOutlined, UserAddOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DatePicker,
  Descriptions,
  Divider,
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
  Timeline,
  Typography,
  message,
} from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ADD_SIGN_POSITION_LABEL,
  APPROVAL_ACTION_LABEL,
  APPROVAL_ASSIGNEE_STATUS_LABEL,
  APPROVAL_STATUS_LABEL,
  APPROVAL_STEP_MODE_LABEL,
  APPROVAL_STEP_STATUS_LABEL,
  APPROVAL_TYPE_LABEL,
  approvalsApi,
  type AddSignInput,
  type AddSignPosition,
  type ApprovalActionLogView,
  type ApprovalAssigneeStatus,
  type ApprovalStatus,
  type ApprovalStepMode,
  type ApprovalStepStatus,
  type ApprovalStepView,
  type ApprovalType,
  type ApprovalView,
  type ApproverOption,
  type CreateApprovalInput,
  type CreateApprovalStepInput,
  type DelegateApprovalInput,
} from '../api/approvals';
import { errorMessage } from '../api/client';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { hasPermission, useAuth } from '../store/auth';

const TYPE_OPTIONS = (Object.keys(APPROVAL_TYPE_LABEL) as ApprovalType[]).map((value) => ({
  value,
  label: APPROVAL_TYPE_LABEL[value],
}));

const STEP_MODE_OPTIONS = (Object.keys(APPROVAL_STEP_MODE_LABEL) as ApprovalStepMode[]).map((value) => ({
  value,
  label: APPROVAL_STEP_MODE_LABEL[value],
}));

const PARALLEL_MODE_OPTIONS: Array<{ value: ApprovalStepMode; label: string }> = [
  { value: 'countersign', label: APPROVAL_STEP_MODE_LABEL.countersign },
  { value: 'or_sign', label: APPROVAL_STEP_MODE_LABEL.or_sign },
];

const ADD_SIGN_POSITION_OPTIONS = (Object.keys(ADD_SIGN_POSITION_LABEL) as AddSignPosition[]).map((value) => ({
  value,
  label: ADD_SIGN_POSITION_LABEL[value],
}));

function statusTag(status: ApprovalStatus) {
  const color =
    status === 'approved'
      ? 'success'
      : status === 'rejected'
        ? 'error'
        : status === 'pending'
          ? 'processing'
          : undefined;
  return <Tag color={color}>{APPROVAL_STATUS_LABEL[status] ?? status}</Tag>;
}

function stepStatusTag(status: ApprovalStepStatus) {
  const color =
    status === 'approved'
      ? 'success'
      : status === 'rejected'
        ? 'error'
        : status === 'pending'
          ? 'processing'
          : undefined;
  return <Tag color={color}>{APPROVAL_STEP_STATUS_LABEL[status] ?? status}</Tag>;
}

function stepTimelineColor(status: ApprovalStepStatus): 'green' | 'red' | 'blue' | 'gray' {
  if (status === 'approved') return 'green';
  if (status === 'rejected') return 'red';
  if (status === 'pending') return 'blue';
  return 'gray';
}

function assigneeStatusTag(status: ApprovalAssigneeStatus) {
  const color =
    status === 'approved'
      ? 'success'
      : status === 'rejected'
        ? 'error'
        : status === 'pending'
          ? 'processing'
          : status === 'delegated'
            ? 'warning'
            : undefined;
  return <Tag color={color}>{APPROVAL_ASSIGNEE_STATUS_LABEL[status] ?? status}</Tag>;
}

function actionLabel(action: string): string {
  const normalized = action.toLowerCase().replace(/^approval\./, '');
  return APPROVAL_ACTION_LABEL[normalized] ?? action;
}

function sortedSteps(steps?: ApprovalStepView[]): ApprovalStepView[] {
  return [...(steps ?? [])].sort((a, b) => a.stepOrder - b.stepOrder);
}

function activePendingStep(row: ApprovalView): ApprovalStepView | undefined {
  return sortedSteps(row.steps).find((step) => step.status === 'pending');
}

function isActivePendingAssignee(row: ApprovalView, userId?: string): boolean {
  if (!userId || row.status !== 'pending') return false;
  if (row.steps && row.steps.length > 0) {
    const active = activePendingStep(row);
    return !!active?.assignees.some((assignee) => assignee.userId === userId && assignee.status === 'pending');
  }
  return row.approver?.id === userId;
}

function canUploadAttachment(row: ApprovalView, userId?: string): boolean {
  if (!userId) return false;
  if (row.applicant.id === userId || row.approver?.id === userId) return true;
  return (row.steps ?? []).some((step) => step.assignees.some((assignee) => assignee.userId === userId));
}

function approverSummary(row: ApprovalView): string {
  const steps = sortedSteps(row.steps);
  if (steps.length > 0) {
    const active = steps.find((step) => step.status === 'pending');
    if (active) {
      const pendingNames = active.assignees
        .filter((assignee) => assignee.status === 'pending')
        .map((assignee) => assignee.user.username);
      const names =
        pendingNames.length > 0 ? pendingNames : active.assignees.map((assignee) => assignee.user.username);
      const stepSuffix = steps.length > 1 ? `（第 ${active.stepOrder}/${steps.length} 级）` : '';
      return `${names.join('、') || '—'}${stepSuffix}`;
    }
    const last = steps[steps.length - 1];
    const lastNames = last.assignees.map((assignee) => assignee.user.username);
    return lastNames.join('、') || row.approver?.username || '—';
  }
  return row.approver?.username ?? '—';
}

function formatApproverOptions(approvers: ApproverOption[], excludeIds?: Set<string>) {
  return approvers
    .filter((u) => !excludeIds?.has(u.id))
    .map((u) => ({
      value: u.id,
      label: u.department ? `${u.username}（${u.department.name}）` : u.username,
    }));
}

export function ApprovalsPage() {
  const me = useAuth((s) => s.user);
  const canReview = hasPermission(me, 'approval.review');
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [addSignOpen, setAddSignOpen] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);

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
    enabled: creating || addSignOpen || delegateOpen,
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
    setAddSignOpen(false);
    setDelegateOpen(false);
    setParams(nextParams);
  }

  function openItem(id: string) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('id', id);
    setParams(nextParams);
  }

  function closeDrawer() {
    setAddSignOpen(false);
    setDelegateOpen(false);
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
  const addSignMut = useMutation({
    mutationFn: (v: { id: string; input: AddSignInput }) => approvalsApi.addSign(v.id, v.input),
    onSuccess: () => {
      message.success('已加签');
      setAddSignOpen(false);
      invalidate();
    },
    onError: fail,
  });
  const delegateMut = useMutation({
    mutationFn: (v: { id: string; input: DelegateApprovalInput }) => approvalsApi.delegate(v.id, v.input),
    onSuccess: () => {
      message.success('已转交代批');
      setDelegateOpen(false);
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
  const canAct = row ? isActivePendingAssignee(row, me?.id) : false;
  const activePendingIds = useMemo(() => {
    const ids = new Set<string>();
    if (me?.id) ids.add(me.id);
    const active = row ? activePendingStep(row) : undefined;
    for (const assignee of active?.assignees ?? []) {
      if (assignee.status === 'pending') ids.add(assignee.userId);
    }
    return ids;
  }, [me?.id, row]);

  const selfExcludeIds = useMemo(() => {
    const ids = new Set<string>();
    if (me?.id) ids.add(me.id);
    return ids;
  }, [me?.id]);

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
            title: tab === 'mine' ? '当前审批人' : '申请人',
            render: (_, item) => (tab === 'mine' ? approverSummary(item) : item.applicant.username),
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
        approversLoading={approvers.isLoading}
        excludeIds={selfExcludeIds}
        onCancel={() => setCreating(false)}
        onSubmit={(input) => createMut.mutate(input)}
      />

      <Drawer
        title={row ? `${APPROVAL_TYPE_LABEL[row.type]} · ${row.title}` : '申请'}
        open={!!openId}
        loading={detail.isLoading}
        onClose={closeDrawer}
        size={560}
      >
        {detail.isError && <Typography.Text type="danger">{errorMessage(detail.error)}</Typography.Text>}
        {row && (
          <>
            <Descriptions column={1} size="small" style={{ marginBottom: 16 }}>
              <Descriptions.Item label="状态">{statusTag(row.status)}</Descriptions.Item>
              <Descriptions.Item label="申请人">{row.applicant.username}</Descriptions.Item>
              <Descriptions.Item label="审批人">{approverSummary(row)}</Descriptions.Item>
              <Descriptions.Item label="事由">{row.content || '—'}</Descriptions.Item>
              <Descriptions.Item label="起止">{dateSpan(row)}</Descriptions.Item>
              <Descriptions.Item label="进度">{progressText(row)}</Descriptions.Item>
              {row.comment ? <Descriptions.Item label="审批意见">{row.comment}</Descriptions.Item> : null}
            </Descriptions>

            {row.steps && row.steps.length > 0 && <ApprovalStepsSection steps={row.steps} />}

            {canAct && (
              <>
                <Divider titlePlacement="start" plain>
                  审批操作
                </Divider>
                <DecisionForm
                  key={row.id}
                  loading={approveMut.isPending || rejectMut.isPending}
                  onApprove={(comment) => approveMut.mutate({ id: row.id, comment })}
                  onReject={(comment) => rejectMut.mutate({ id: row.id, comment })}
                  onOpenAddSign={() => setAddSignOpen(true)}
                  onOpenDelegate={() => setDelegateOpen(true)}
                />
              </>
            )}

            {row.status === 'pending' && row.applicant.id === me?.id && (
              <div style={{ marginTop: 12 }}>
                <Popconfirm title="撤回这张申请？" onConfirm={() => cancelMut.mutate(row.id)}>
                  <Button danger loading={cancelMut.isPending}>
                    撤回
                  </Button>
                </Popconfirm>
              </div>
            )}

            <Divider />
            <AttachmentPanel
              entityType="approval"
              entityId={row.id}
              canUpload={canUploadAttachment(row, me?.id)}
            />

            {row.actionLogs && row.actionLogs.length > 0 && <ApprovalActionLogsSection logs={row.actionLogs} />}
          </>
        )}
      </Drawer>

      {row && (
        <>
          <AddSignModal
            open={addSignOpen}
            loading={addSignMut.isPending}
            approvers={approvers.data ?? []}
            approversLoading={approvers.isLoading}
            selfExcludeIds={selfExcludeIds}
            parallelExcludeIds={activePendingIds}
            onCancel={() => setAddSignOpen(false)}
            onSubmit={(input) => addSignMut.mutate({ id: row.id, input })}
          />
          <DelegateModal
            open={delegateOpen}
            loading={delegateMut.isPending}
            approvers={approvers.data ?? []}
            approversLoading={approvers.isLoading}
            excludeIds={selfExcludeIds}
            onCancel={() => setDelegateOpen(false)}
            onSubmit={(input) => delegateMut.mutate({ id: row.id, input })}
          />
        </>
      )}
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
  const steps = sortedSteps(row.steps);
  const when = row.decidedAt ? dayjs(row.decidedAt).format('YYYY-MM-DD HH:mm') : '';
  if (row.status === 'pending') {
    const active = steps.find((step) => step.status === 'pending');
    if (active) {
      const pendingUsers = active.assignees
        .filter((assignee) => assignee.status === 'pending')
        .map((assignee) => assignee.user.username);
      const stepLabel = active.name ? `第 ${active.stepOrder} 级「${active.name}」` : `第 ${active.stepOrder} 级`;
      return `${stepLabel}（${APPROVAL_STEP_MODE_LABEL[active.mode]}）等待 ${pendingUsers.join('、') || '审批人'} 处理`;
    }
    return `等待 ${row.approver?.username ?? '审批人'} 审批`;
  }
  if (row.status === 'approved') {
    if (steps.length > 0) return when ? `已于 ${when} 审批通过` : '已审批通过';
    return `${row.approver?.username ?? ''} 于 ${when} 通过`.trim();
  }
  if (row.status === 'rejected') {
    if (steps.length > 0) return when ? `已于 ${when} 退回` : '已退回';
    return `${row.approver?.username ?? ''} 于 ${when} 退回`.trim();
  }
  return when ? `已于 ${when} 撤回` : '已撤回';
}

function ApprovalStepsSection(props: { steps: ApprovalStepView[] }) {
  const steps = sortedSteps(props.steps);
  return (
    <>
      <Divider titlePlacement="start" plain>
        审批流程
      </Divider>
      <Timeline
        items={steps.map((step) => ({
          key: step.id,
          color: stepTimelineColor(step.status),
          content: (
            <div>
              <Space wrap size={[6, 4]}>
                <Typography.Text strong>
                  第 {step.stepOrder} 级{step.name ? ` · ${step.name}` : ''}
                </Typography.Text>
                <Tag>{APPROVAL_STEP_MODE_LABEL[step.mode]}</Tag>
                {stepStatusTag(step.status)}
              </Space>
              <Space orientation="vertical" size={4} style={{ display: 'flex', marginTop: 6 }}>
                {step.assignees.map((assignee) => (
                  <div key={assignee.id}>
                    <Space wrap size={[6, 2]}>
                      <Typography.Text>{assignee.user.username}</Typography.Text>
                      {assignee.delegatedFrom?.username ? (
                        <Typography.Text type="secondary">
                          （由 {assignee.delegatedFrom.username} 转交）
                        </Typography.Text>
                      ) : null}
                      {assigneeStatusTag(assignee.status)}
                      {assignee.decidedAt ? (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {dayjs(assignee.decidedAt).format('MM-DD HH:mm')}
                        </Typography.Text>
                      ) : null}
                    </Space>
                    {assignee.comment ? (
                      <div>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          意见：{assignee.comment}
                        </Typography.Text>
                      </div>
                    ) : null}
                  </div>
                ))}
              </Space>
            </div>
          ),
        }))}
      />
    </>
  );
}

function ApprovalActionLogsSection(props: { logs: ApprovalActionLogView[] }) {
  return (
    <>
      <Divider titlePlacement="start" plain>
        流转记录
      </Divider>
      <Timeline
        items={props.logs.map((log) => ({
          key: log.id,
          color: log.action.toLowerCase().includes('reject') ? 'red' : 'gray',
          content: (
            <div>
              <Space wrap size={[6, 2]}>
                <Typography.Text strong>{log.actor.username}</Typography.Text>
                <Tag>{actionLabel(log.action)}</Tag>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {dayjs(log.createdAt).format('YYYY-MM-DD HH:mm')}
                </Typography.Text>
              </Space>
              {log.comment ? (
                <div style={{ marginTop: 2 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {log.comment}
                  </Typography.Text>
                </div>
              ) : null}
            </div>
          ),
        }))}
      />
    </>
  );
}

interface CreateFormValues {
  type: ApprovalType;
  title: string;
  content?: string;
  dates?: [Dayjs, Dayjs];
  steps: Array<{
    name?: string;
    mode: ApprovalStepMode;
    approverIds: string[];
  }>;
}

function CreateModal(props: {
  open: boolean;
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  excludeIds: Set<string>;
  onCancel: () => void;
  onSubmit: (input: CreateApprovalInput) => void;
}) {
  return (
    <Modal title="新建申请" open={props.open} onCancel={props.onCancel} footer={null} width={600} destroyOnHidden>
      <CreateForm
        loading={props.loading}
        approvers={props.approvers}
        approversLoading={props.approversLoading}
        excludeIds={props.excludeIds}
        onSubmit={props.onSubmit}
      />
    </Modal>
  );
}

function CreateForm(props: {
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  excludeIds: Set<string>;
  onSubmit: (input: CreateApprovalInput) => void;
}) {
  const [form] = Form.useForm<CreateFormValues>();
  const approverOptions = useMemo(
    () => formatApproverOptions(props.approvers, props.excludeIds),
    [props.approvers, props.excludeIds],
  );

  return (
    <Form<CreateFormValues>
      form={form}
      layout="vertical"
      initialValues={{ steps: [{ name: '', mode: 'single', approverIds: [] }] }}
      onFinish={(v) => {
        const steps: CreateApprovalStepInput[] = (v.steps ?? []).map((step) => {
          const trimmedName = step.name?.trim();
          return {
            ...(trimmedName ? { name: trimmedName } : {}),
            mode: step.mode,
            approverIds: Array.from(new Set(step.approverIds ?? [])),
          };
        });
        const content = v.content?.trim();
        props.onSubmit({
          type: v.type,
          title: v.title.trim(),
          ...(content ? { content } : {}),
          ...(v.dates?.[0] ? { startDate: v.dates[0].format('YYYY-MM-DD') } : {}),
          ...(v.dates?.[1] ? { endDate: v.dates[1].format('YYYY-MM-DD') } : {}),
          steps,
        });
      }}
    >
      <Form.Item name="type" label="类型" rules={[{ required: true, message: '请选择类型' }]}>
        <Select options={TYPE_OPTIONS} />
      </Form.Item>
      <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, max: 100, message: '请填写标题' }]}>
        <Input />
      </Form.Item>
      <Form.Item name="content" label="事由">
        <Input.TextArea rows={3} maxLength={2000} />
      </Form.Item>
      <Form.Item name="dates" label="起止日期">
        <DatePicker.RangePicker style={{ width: '100%' }} />
      </Form.Item>

      <Form.List
        name="steps"
        rules={[
          {
            validator: async (_, steps?: unknown[]) => {
              if (!steps || steps.length < 1) {
                throw new Error('请至少配置 1 个审批节点');
              }
            },
          },
        ]}
      >
        {(fields, { add, remove }, { errors }) => (
          <div style={{ marginBottom: 16 }}>
            <div style={{ marginBottom: 8 }}>
              <Typography.Text strong>审批流程（按顺序流转）</Typography.Text>
            </div>
            <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
              {fields.map((field, index) => (
                <Card
                  key={field.key}
                  size="small"
                  title={`第 ${index + 1} 级审批`}
                  extra={
                    fields.length > 1 ? (
                      <Button
                        type="link"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => remove(field.name)}
                      >
                        删除
                      </Button>
                    ) : null
                  }
                >
                  <Form.Item name={[field.name, 'name']} label="节点名称">
                    <Input maxLength={50} placeholder="选填，如：导师审核、实验室终审" />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'mode']}
                    label="审批方式"
                    rules={[{ required: true, message: '请选择审批方式' }]}
                  >
                    <Select
                      options={STEP_MODE_OPTIONS}
                      onChange={(nextMode: ApprovalStepMode) => {
                        if (nextMode === 'single') {
                          const current = (form.getFieldValue(['steps', field.name, 'approverIds']) as string[] | undefined) ?? [];
                          if (current.length > 1) {
                            form.setFieldValue(['steps', field.name, 'approverIds'], current.slice(0, 1));
                          }
                        }
                      }}
                    />
                  </Form.Item>
                  <Form.Item noStyle dependencies={[['steps', field.name, 'mode']]}>
                    {() => {
                      const mode = (form.getFieldValue(['steps', field.name, 'mode']) as ApprovalStepMode | undefined) ?? 'single';
                      return (
                        <Form.Item
                          name={[field.name, 'approverIds']}
                          label="审批人"
                          style={{ marginBottom: 0 }}
                          rules={[
                            {
                              validator: async (_, value?: string[]) => {
                                if (!value || value.length < 1) {
                                  throw new Error('请选择审批人');
                                }
                                if (mode === 'single' && value.length > 1) {
                                  throw new Error('单签节点仅支持选择 1 位审批人');
                                }
                              },
                            },
                          ]}
                        >
                          <Select
                            mode="multiple"
                            maxCount={mode === 'single' ? 1 : undefined}
                            loading={props.approversLoading}
                            showSearch
                            optionFilterProp="label"
                            placeholder={mode === 'single' ? '选择 1 位审批人' : '可选择多位审批人'}
                            options={approverOptions}
                          />
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                </Card>
              ))}
              <Button
                type="dashed"
                icon={<PlusOutlined />}
                block
                onClick={() => add({ name: '', mode: 'single', approverIds: [] })}
              >
                添加审批节点
              </Button>
            </Space>
            <Form.ErrorList errors={errors} />
          </div>
        )}
      </Form.List>

      <Button type="primary" htmlType="submit" loading={props.loading} block>
        提交
      </Button>
    </Form>
  );
}

function DecisionForm(props: {
  loading: boolean;
  onApprove: (comment?: string) => void;
  onReject: (comment: string) => void;
  onOpenAddSign: () => void;
  onOpenDelegate: () => void;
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
            <Space wrap>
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
              <Button icon={<UserAddOutlined />} disabled={props.loading} onClick={props.onOpenAddSign}>
                加签
              </Button>
              <Button icon={<SwapOutlined />} disabled={props.loading} onClick={props.onOpenDelegate}>
                代批
              </Button>
            </Space>
          );
        }}
      </Form.Item>
    </Form>
  );
}

interface AddSignFormValues {
  position: AddSignPosition;
  mode: ApprovalStepMode;
  approverIds: string[];
  comment?: string;
}

function AddSignModal(props: {
  open: boolean;
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  selfExcludeIds: Set<string>;
  parallelExcludeIds: Set<string>;
  onCancel: () => void;
  onSubmit: (input: AddSignInput) => void;
}) {
  return (
    <Modal title="加签" open={props.open} onCancel={props.onCancel} footer={null} destroyOnHidden>
      <AddSignForm
        loading={props.loading}
        approvers={props.approvers}
        approversLoading={props.approversLoading}
        selfExcludeIds={props.selfExcludeIds}
        parallelExcludeIds={props.parallelExcludeIds}
        onSubmit={props.onSubmit}
      />
    </Modal>
  );
}

function AddSignForm(props: {
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  selfExcludeIds: Set<string>;
  parallelExcludeIds: Set<string>;
  onSubmit: (input: AddSignInput) => void;
}) {
  const [form] = Form.useForm<AddSignFormValues>();
  const position = Form.useWatch('position', form) ?? 'before';
  const mode = Form.useWatch('mode', form) ?? 'single';

  const approverOptions = useMemo(
    () => formatApproverOptions(props.approvers, position === 'parallel' ? props.parallelExcludeIds : props.selfExcludeIds),
    [position, props.approvers, props.parallelExcludeIds, props.selfExcludeIds],
  );

  return (
    <Form<AddSignFormValues>
      form={form}
      layout="vertical"
      initialValues={{ position: 'before', mode: 'single', approverIds: [], comment: '' }}
      onFinish={(v) => {
        const comment = v.comment?.trim();
        props.onSubmit({
          position: v.position,
          approverIds: Array.from(new Set(v.approverIds)),
          mode: v.mode,
          ...(comment ? { comment } : {}),
        });
      }}
    >
      <Form.Item name="position" label="加签方式" rules={[{ required: true, message: '请选择加签方式' }]}>
        <Select
          options={ADD_SIGN_POSITION_OPTIONS}
          onChange={(nextPosition: AddSignPosition) => {
            if (nextPosition === 'parallel') {
              const currentMode = form.getFieldValue('mode') as ApprovalStepMode | undefined;
              if (!currentMode || currentMode === 'single') {
                form.setFieldValue('mode', 'countersign');
              }
              const currentApprovers = (form.getFieldValue('approverIds') as string[] | undefined) ?? [];
              form.setFieldValue(
                'approverIds',
                currentApprovers.filter((id) => !props.parallelExcludeIds.has(id)),
              );
            }
          }}
        />
      </Form.Item>
      <Form.Item name="mode" label="审批方式" rules={[{ required: true, message: '请选择审批方式' }]}>
        <Select
          options={position === 'parallel' ? PARALLEL_MODE_OPTIONS : STEP_MODE_OPTIONS}
          onChange={(nextMode: ApprovalStepMode) => {
            if (nextMode === 'single') {
              const current = (form.getFieldValue('approverIds') as string[] | undefined) ?? [];
              if (current.length > 1) {
                form.setFieldValue('approverIds', current.slice(0, 1));
              }
            }
          }}
        />
      </Form.Item>
      <Form.Item
        name="approverIds"
        label="加签审批人"
        rules={[
          {
            validator: async (_, value?: string[]) => {
              if (!value || value.length < 1) {
                throw new Error('请选择加签审批人');
              }
              if (mode === 'single' && value.length > 1) {
                throw new Error('单签节点仅支持选择 1 位审批人');
              }
            },
          },
        ]}
      >
        <Select
          mode="multiple"
          maxCount={mode === 'single' ? 1 : undefined}
          loading={props.approversLoading}
          showSearch
          optionFilterProp="label"
          placeholder={mode === 'single' ? '选择 1 位审批人' : '可选择多位审批人'}
          options={approverOptions}
        />
      </Form.Item>
      <Form.Item name="comment" label="加签说明">
        <Input.TextArea rows={3} maxLength={500} placeholder="选填" />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={props.loading} block>
        确认加签
      </Button>
    </Form>
  );
}

interface DelegateFormValues {
  targetUserId: string;
  comment?: string;
}

function DelegateModal(props: {
  open: boolean;
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  excludeIds: Set<string>;
  onCancel: () => void;
  onSubmit: (input: DelegateApprovalInput) => void;
}) {
  return (
    <Modal title="代批" open={props.open} onCancel={props.onCancel} footer={null} destroyOnHidden>
      <DelegateForm
        loading={props.loading}
        approvers={props.approvers}
        approversLoading={props.approversLoading}
        excludeIds={props.excludeIds}
        onSubmit={props.onSubmit}
      />
    </Modal>
  );
}

function DelegateForm(props: {
  loading: boolean;
  approvers: ApproverOption[];
  approversLoading: boolean;
  excludeIds: Set<string>;
  onSubmit: (input: DelegateApprovalInput) => void;
}) {
  const approverOptions = useMemo(
    () => formatApproverOptions(props.approvers, props.excludeIds),
    [props.approvers, props.excludeIds],
  );

  return (
    <Form<DelegateFormValues>
      layout="vertical"
      onFinish={(v) => {
        const comment = v.comment?.trim();
        props.onSubmit({
          targetUserId: v.targetUserId,
          ...(comment ? { comment } : {}),
        });
      }}
    >
      <Form.Item name="targetUserId" label="代批人" rules={[{ required: true, message: '请选择代批人' }]}>
        <Select
          loading={props.approversLoading}
          showSearch
          optionFilterProp="label"
          placeholder="选择转交代批的审批人"
          options={approverOptions}
        />
      </Form.Item>
      <Form.Item name="comment" label="代批说明">
        <Input.TextArea rows={3} maxLength={500} placeholder="选填" />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={props.loading} block>
        确认转交
      </Button>
    </Form>
  );
}
