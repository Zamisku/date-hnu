import { DeleteOutlined, PlusOutlined, SwapOutlined, UserAddOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Typography,
  message,
} from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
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
import { CloseIcon } from '../components/Icons';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { hasPermission, useAuth } from '../store/auth';
import styles from './ApprovalsPage.module.css';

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

function approvalTone(status: ApprovalStatus): StatusPillTone {
  if (status === 'approved') return 'ok';
  if (status === 'rejected') return 'danger';
  if (status === 'pending') return 'info';
  return 'neutral';
}

function stepTone(status: ApprovalStepStatus): StatusPillTone {
  if (status === 'approved') return 'ok';
  if (status === 'rejected') return 'danger';
  if (status === 'pending') return 'info';
  return 'neutral';
}

function assigneeTone(status: ApprovalAssigneeStatus): StatusPillTone {
  if (status === 'approved') return 'ok';
  if (status === 'rejected') return 'danger';
  if (status === 'pending') return 'info';
  if (status === 'delegated') return 'warn';
  return 'neutral';
}

function statusPill(status: ApprovalStatus) {
  return (
    <StatusPill tone={approvalTone(status)} dot>
      {APPROVAL_STATUS_LABEL[status] ?? status}
    </StatusPill>
  );
}

function stepDotClass(status: ApprovalStepStatus): string {
  if (status === 'approved') return styles.dotOk;
  if (status === 'rejected') return styles.dotDanger;
  if (status === 'pending') return styles.dotInfo;
  return '';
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

  const items = useMemo(() => list.data ?? [], [list.data]);
  const showActions = !!row && (canAct || (row.status === 'pending' && row.applicant.id === me?.id));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (creating || addSignOpen || delegateOpen) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (items.length === 0) return;
      event.preventDefault();
      const index = items.findIndex((item) => item.id === openId);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = index < 0 ? 0 : Math.min(items.length - 1, Math.max(0, index + delta));
      const next = items[nextIndex];
      if (!next || next.id === openId) return;
      setParams((prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.set('id', next.id);
        return nextParams;
      });
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [creating, addSignOpen, delegateOpen, items, openId, setParams]);

  return (
    <>
      <div className={styles.split}>
        <aside className={styles.listPane}>
          <div className={styles.listHead}>
            <h1 className={styles.listTitle}>办事</h1>
            <button type="button" className={styles.pill} onClick={() => setCreating(true)}>
              发起申请
            </button>
          </div>
          <div className={styles.tabs} role="tablist" aria-label="申请范围">
            {canReview ? (
              <button
                type="button"
                role="tab"
                className={tab === 'inbox' ? 'u-tab active' : 'u-tab'}
                aria-selected={tab === 'inbox'}
                onClick={() => setTab('inbox')}
              >
                待我审批
              </button>
            ) : null}
            <button
              type="button"
              role="tab"
              className={tab === 'mine' ? 'u-tab active' : 'u-tab'}
              aria-selected={tab === 'mine'}
              onClick={() => setTab('mine')}
            >
              我发起的
            </button>
          </div>
          <div className={styles.list} role="listbox" aria-label="申请列表" aria-keyshortcuts="ArrowUp ArrowDown">
            {list.isLoading ? (
              <div className={styles.loading}>
                <Spin />
              </div>
            ) : items.length === 0 ? (
              <p className={styles.muted}>还没有申请</p>
            ) : (
              items.map((item) => {
                const active = item.id === openId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={active ? `${styles.item} ${styles.itemActive}` : styles.item}
                    onClick={() => openItem(item.id)}
                  >
                    <span className={styles.itemTop}>
                      <span className={styles.itemType}>{APPROVAL_TYPE_LABEL[item.type]}</span>
                      {statusPill(item.status)}
                    </span>
                    <span className={styles.itemTitle}>{item.title}</span>
                    <span className={styles.itemMeta}>
                      <span>{tab === 'mine' ? approverSummary(item) : item.applicant.username}</span>
                      <span className="mono tabular-nums">{dayjs(item.createdAt).format('MM-DD HH:mm')}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className={styles.detail}>
          {!openId ? (
            <div className={styles.empty}>从左侧选择一条申请，↑ ↓ 可连续浏览</div>
          ) : detail.isLoading ? (
            <div className={styles.loading}>
              <Spin />
            </div>
          ) : detail.isError ? (
            <div className={styles.empty}>
              <Typography.Text type="danger">{errorMessage(detail.error)}</Typography.Text>
            </div>
          ) : row ? (
            <>
              <div className={styles.detailScroll}>
                <article className={styles.canvas}>
                  <p className={styles.kicker}>{APPROVAL_TYPE_LABEL[row.type]}</p>
                  <div className={styles.titleRow}>
                    <h2 className={styles.title}>{row.title}</h2>
                    <span>
                      {statusPill(row.status)}
                      <button type="button" className={`icon-btn ${styles.close}`} aria-label="关闭" onClick={closeDrawer}>
                        <CloseIcon />
                      </button>
                    </span>
                  </div>
                  <p className={styles.meta}>
                    <span>申请人 {row.applicant.username}</span>
                    <span>审批人 {approverSummary(row)}</span>
                    <span className="mono tabular-nums">{dayjs(row.createdAt).format('YYYY-MM-DD HH:mm')}</span>
                  </p>
                  <p className={styles.body}>{row.content || '—'}</p>
                  <p className={styles.meta}>
                    <span>起止 {dateSpan(row)}</span>
                    <span>{progressText(row)}</span>
                  </p>
                  {row.comment ? <p className={styles.body}>审批意见：{row.comment}</p> : null}
                  {row.steps && row.steps.length > 0 ? <ApprovalStepsSection steps={row.steps} /> : null}
                  <div className={styles.section}>
                    <h3 className={styles.sectionTitle}>附件</h3>
                    <AttachmentPanel
                      entityType="approval"
                      entityId={row.id}
                      canUpload={canUploadAttachment(row, me?.id)}
                    />
                  </div>
                  {row.actionLogs && row.actionLogs.length > 0 ? <ApprovalActionLogsSection logs={row.actionLogs} /> : null}
                </article>
              </div>
              {showActions ? (
                <div className={styles.actionBar}>
                  <div className={styles.actionInner}>
                    {canAct ? (
                      <DecisionForm
                        key={row.id}
                        loading={approveMut.isPending || rejectMut.isPending}
                        onApprove={(comment) => approveMut.mutate({ id: row.id, comment })}
                        onReject={(comment) => rejectMut.mutate({ id: row.id, comment })}
                        onOpenAddSign={() => setAddSignOpen(true)}
                        onOpenDelegate={() => setDelegateOpen(true)}
                      />
                    ) : null}
                    {row.status === 'pending' && row.applicant.id === me?.id ? (
                      <Popconfirm title="撤回这张申请？" onConfirm={() => cancelMut.mutate(row.id)}>
                        <Button danger loading={cancelMut.isPending}>
                          撤回
                        </Button>
                      </Popconfirm>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      </div>

      <CreateModal
        open={creating}
        loading={createMut.isPending}
        approvers={approvers.data ?? []}
        approversLoading={approvers.isLoading}
        excludeIds={selfExcludeIds}
        onCancel={() => setCreating(false)}
        onSubmit={(input) => createMut.mutate(input)}
      />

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
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>审批流程</h3>
      <ol className={styles.timeline}>
        {steps.map((step) => (
          <li key={step.id} className={styles.step}>
            <span className={`${styles.dot} ${stepDotClass(step.status)}`} />
            <div className={styles.stepHead}>
              <span className={styles.stepName}>
                第 {step.stepOrder} 级{step.name ? ` · ${step.name}` : ''}
              </span>
              <StatusPill>{APPROVAL_STEP_MODE_LABEL[step.mode]}</StatusPill>
              <StatusPill tone={stepTone(step.status)} dot>
                {APPROVAL_STEP_STATUS_LABEL[step.status] ?? step.status}
              </StatusPill>
            </div>
            {step.assignees.map((assignee) => (
              <div key={assignee.id} className={styles.assignee}>
                <span>{assignee.user.username}</span>
                {assignee.delegatedFrom?.username ? <span> （由 {assignee.delegatedFrom.username} 转交）</span> : null}
                <span> </span>
                <StatusPill tone={assigneeTone(assignee.status)}>
                  {APPROVAL_ASSIGNEE_STATUS_LABEL[assignee.status] ?? assignee.status}
                </StatusPill>
                {assignee.decidedAt ? (
                  <span className="mono tabular-nums"> {dayjs(assignee.decidedAt).format('MM-DD HH:mm')}</span>
                ) : null}
                {assignee.comment ? <div className={styles.comment}>意见：{assignee.comment}</div> : null}
              </div>
            ))}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ApprovalActionLogsSection(props: { logs: ApprovalActionLogView[] }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>流转记录</h3>
      <ol className={styles.timeline}>
        {props.logs.map((log) => {
          const rejected = log.action.toLowerCase().includes('reject');
          return (
            <li key={log.id} className={styles.step}>
              <span className={rejected ? `${styles.dot} ${styles.dotDanger}` : styles.dot} />
              <div className={styles.stepHead}>
                <span className={styles.stepName}>{log.actor.username}</span>
                <StatusPill tone={rejected ? 'danger' : 'neutral'}>{actionLabel(log.action)}</StatusPill>
                <span className="mono tabular-nums">{dayjs(log.createdAt).format('YYYY-MM-DD HH:mm')}</span>
              </div>
              {log.comment ? <div className={styles.comment}>{log.comment}</div> : null}
            </li>
          );
        })}
      </ol>
    </section>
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
        <Input.TextArea rows={2} maxLength={500} placeholder="驳回时必填" />
      </Form.Item>
      <Form.Item shouldUpdate noStyle>
        {({ getFieldValue }) => {
          const comment = String(getFieldValue('comment') ?? '');
          return (
            <Space wrap>
              <Button type="primary" loading={props.loading} onClick={() => props.onApprove(comment.trim() || undefined)}>
                同意
              </Button>
              <Button
                danger
                loading={props.loading}
                onClick={() => {
                  if (!comment.trim()) {
                    message.warning('驳回时请填写原因');
                    return;
                  }
                  props.onReject(comment.trim());
                }}
              >
                驳回
              </Button>
              <Button icon={<UserAddOutlined />} disabled={props.loading} onClick={props.onOpenAddSign}>
                加签
              </Button>
              <Button icon={<SwapOutlined />} disabled={props.loading} onClick={props.onOpenDelegate}>
                转签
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
