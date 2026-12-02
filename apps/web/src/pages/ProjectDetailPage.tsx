import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Modal, Popconfirm, Select, Table, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import {
  PROJECT_ROLE_LABEL,
  PROJECT_STATUS_LABEL,
  PROJECT_TRANSITIONS,
  projectsApi,
  type ProjectRole,
  type ProjectStatus,
} from '../api/projects';
import { usersApi } from '../api/users';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { GanttChart } from '../components/GanttChart';
import { GithubIcon } from '../components/Icons';
import { LocalDocsPanel } from '../components/MarkdownEditor';
import { PageShell } from '../components/PageShell';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { MilestonesTab } from './MilestonesTab';
import { ProjectDocs } from './ProjectDocs';
import { ProjectReadme } from './ProjectReadme';
import { TaskBoard } from './TaskBoard';
import styles from './ProjectDetailPage.module.css';

const TABS = [
  { key: 'overview', label: '概览' },
  { key: 'board', label: '任务' },
  { key: 'milestones', label: '里程碑' },
  { key: 'gantt', label: '甘特图' },
  { key: 'local-docs', label: '站内文档' },
  { key: 'docs', label: 'GitHub 文档' },
  { key: 'members', label: '成员' },
  { key: 'settings', label: '设置' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function projectTone(status: ProjectStatus): StatusPillTone {
  if (status === 'active' || status === 'done') return 'ok';
  if (status === 'paused') return 'warn';
  if (status === 'planning') return 'info';
  return 'neutral';
}

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const openTaskId = params.get('task');
  const queryClient = useQueryClient();
  const project = useQuery({ queryKey: ['project', id], queryFn: () => projectsApi.get(id) });
  const [tab, setTab] = useState<TabKey>(openTaskId ? 'board' : 'board');
  useEffect(() => {
    if (openTaskId) setTab('board');
  }, [openTaskId]);
  const [linking, setLinking] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['project', id] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    void queryClient.invalidateQueries({ queryKey: ['gantt', id] });
  };
  const statusMut = useMutation({
    mutationFn: (status: ProjectStatus) => projectsApi.changeStatus(id, status),
    onSuccess: () => {
      message.success('状态已更新');
      invalidate();
    },
    onError: (e) => message.error(errorMessage(e)),
  });

  if (project.isLoading) {
    return (
      <PageShell maxWidth={1200}>
        <p className={styles.loading}>加载中</p>
      </PageShell>
    );
  }

  const p = project.data;
  if (!p) {
    return (
      <PageShell maxWidth={1200}>
        <p className={styles.loading}>{errorMessage(project.error, '项目加载失败')}</p>
        <button type="button" className={styles.repo} onClick={() => void project.refetch()}>
          重试
        </button>
      </PageShell>
    );
  }

  const isOwner = p.myRole === 'owner';
  const canEditTasks = p.myRole === 'owner' || p.myRole === 'member';
  const tabs = TABS.filter((item) => item.key !== 'settings' || isOwner);
  const when = `${p.startDate ? dayjs(p.startDate).format('YYYY-MM-DD') : '未设开始'} ~ ${
    p.endDate ? dayjs(p.endDate).format('YYYY-MM-DD') : '未设截止'
  }`;

  return (
    <PageShell maxWidth={1200}>
      <header className={styles.head}>
        <div>
          <nav className={styles.crumb} aria-label="面包屑">
            <Link to="/projects">项目</Link>
            <span aria-hidden="true">/</span>
            <span>{p.name}</span>
          </nav>
          <h1 className={styles.title}>{p.name}</h1>
          <div className={styles.meta}>
            <StatusPill tone={projectTone(p.status)} dot>
              {PROJECT_STATUS_LABEL[p.status]}
            </StatusPill>
            {p.myRole && <StatusPill>{PROJECT_ROLE_LABEL[p.myRole]}</StatusPill>}
            {p.overdue && <StatusPill tone="danger">逾期</StatusPill>}
            <span className="mono tabular-nums">{when}</span>
            <span className="mono tabular-nums">{p.members.length} 名成员</span>
            {p.githubRepo && (
              <a className={styles.repo} href={`https://github.com/${p.githubRepo}`} target="_blank" rel="noreferrer">
                <GithubIcon />
                {p.githubRepo}
              </a>
            )}
          </div>
        </div>
        <div className={styles.actions}>
          {isOwner && (
            <Button onClick={() => setLinking(true)}>{p.githubRepo ? '修改关联' : '关联 GitHub'}</Button>
          )}
          {isOwner && <Button onClick={() => setTab('settings')}>编辑</Button>}
          {isOwner &&
            PROJECT_TRANSITIONS[p.status].map((s) => (
              <Popconfirm key={s} title={`变更为「${PROJECT_STATUS_LABEL[s]}」？`} onConfirm={() => statusMut.mutate(s)}>
                <Button loading={statusMut.isPending}>{PROJECT_STATUS_LABEL[s]}</Button>
              </Popconfirm>
            ))}
        </div>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="项目分区">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`project-tab-${item.key}`}
            className={`u-tab${tab === item.key ? ' active' : ''}`}
            aria-selected={tab === item.key}
            aria-controls={`project-panel-${item.key}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        className={styles.panel}
        role="tabpanel"
        id={`project-panel-${tab}`}
        aria-labelledby={`project-tab-${tab}`}
      >
        {tab === 'overview' && (
          <Overview
            projectId={id}
            githubRepo={p.githubRepo}
            progress={p.progress}
            overdue={p.overdue}
            description={p.description}
            startDate={p.startDate}
            endDate={p.endDate}
            memberCount={p.members.length}
            canUpload={canEditTasks}
            isOwner={isOwner}
          />
        )}
        {tab === 'board' && (
          <TaskBoard
            projectId={id}
            members={p.members}
            canEdit={canEditTasks}
            isOwner={isOwner}
            openTaskId={openTaskId}
            defaultView="list"
          />
        )}
        {tab === 'milestones' && <MilestonesTab projectId={id} isOwner={isOwner} />}
        {tab === 'gantt' && <GanttChart projectId={id} />}
        {tab === 'local-docs' && (
          <LocalDocsPanel
            projectId={id}
            canWrite={canEditTasks}
            isProjectOwner={isOwner}
            renderDocFooter={(doc) => (
              <>
                <div className={styles.split} />
                <AttachmentPanel
                  entityType="document"
                  entityId={doc.id}
                  canUpload={canEditTasks}
                  canDelete={isOwner ? () => true : undefined}
                />
              </>
            )}
          />
        )}
        {tab === 'docs' && <ProjectDocs projectId={id} githubRepo={p.githubRepo} />}
        {tab === 'members' && (
          <MembersTab projectId={id} members={p.members} isOwner={isOwner} onChanged={invalidate} />
        )}
        {tab === 'settings' && isOwner && (
          <SettingsTab
            projectId={id}
            name={p.name}
            description={p.description}
            startDate={p.startDate}
            endDate={p.endDate}
            onSaved={invalidate}
          />
        )}
      </div>

      <GithubLinkModal
        open={linking}
        projectId={id}
        current={p.githubRepo}
        onClose={() => setLinking(false)}
        onSaved={invalidate}
      />
    </PageShell>
  );
}

const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function GithubLinkModal(props: {
  open: boolean;
  projectId: string;
  current: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const save = useMutation({
    mutationFn: (githubRepo: string) => projectsApi.update(props.projectId, { githubRepo }),
    onSuccess: () => {
      message.success('已保存');
      props.onClose();
      props.onSaved();
    },
    onError: (e) => message.error(errorMessage(e)),
  });
  return (
    <Modal title="关联 GitHub 仓库" open={props.open} onCancel={props.onClose} footer={null} destroyOnHidden>
      <Form
        layout="vertical"
        initialValues={{ githubRepo: props.current }}
        onFinish={(v: { githubRepo?: string }) => save.mutate((v.githubRepo ?? '').trim())}
      >
        <Form.Item
          name="githubRepo"
          label="仓库"
          extra="格式为 owner/repo，例如 github/gitignore。保存后按 GitHub 的规则读取 README 作为项目介绍。留空则取消关联。"
          rules={[
            {
              validator: (_, value: string) =>
                !value || GITHUB_REPO.test(value.trim())
                  ? Promise.resolve()
                  : Promise.reject(new Error('需为 owner/repo 格式')),
            },
          ]}
        >
          <Input placeholder="owner/repo" prefix={<GithubIcon />} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending} block>
          保存
        </Button>
      </Form>
    </Modal>
  );
}

function Overview(props: {
  projectId: string;
  githubRepo: string;
  progress: number;
  overdue: boolean;
  description: string;
  startDate: string | null;
  endDate: string | null;
  memberCount: number;
  canUpload: boolean;
  isOwner: boolean;
}) {
  const fill = props.overdue ? styles.fillDanger : props.progress >= 100 ? styles.fillOk : styles.fill;
  return (
    <div>
      <div
        className={styles.track}
        role="progressbar"
        aria-valuenow={props.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`项目进度 ${props.progress}%`}
      >
        <div className={fill} style={{ width: `${Math.max(0, Math.min(100, props.progress))}%` }} />
      </div>
      <p className={styles.desc}>{props.description || '—'}</p>
      <dl className={styles.facts}>
        <dt>开始</dt>
        <dd className="mono tabular-nums">{props.startDate ? dayjs(props.startDate).format('YYYY-MM-DD') : '—'}</dd>
        <dt>截止</dt>
        <dd className="mono tabular-nums">{props.endDate ? dayjs(props.endDate).format('YYYY-MM-DD') : '—'}</dd>
        <dt>成员数</dt>
        <dd className="mono tabular-nums">{props.memberCount}</dd>
        <dt>进度</dt>
        <dd className="mono tabular-nums">{props.progress}%</dd>
      </dl>
      <div className={styles.split} />
      <AttachmentPanel
        entityType="project"
        entityId={props.projectId}
        canUpload={props.canUpload}
        canDelete={props.isOwner ? () => true : undefined}
      />
      <ProjectReadme projectId={props.projectId} githubRepo={props.githubRepo} />
    </div>
  );
}

function MembersTab(props: {
  projectId: string;
  members: { id: string; username: string; email: string; studentNo: string | null; projectRole: ProjectRole }[];
  isOwner: boolean;
  onChanged: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const picker = useQuery({
    queryKey: ['user-picker', keyword],
    queryFn: () => usersApi.picker(keyword),
    enabled: props.isOwner,
  });
  const [userId, setUserId] = useState<string>();
  const [role, setRole] = useState<ProjectRole>('member');
  const fail = (e: unknown) => message.error(errorMessage(e));

  const addMut = useMutation({
    mutationFn: () => projectsApi.addMember(props.projectId, userId ?? '', role),
    onSuccess: () => {
      message.success('成员已添加');
      setUserId(undefined);
      props.onChanged();
    },
    onError: fail,
  });
  const roleMut = useMutation({
    mutationFn: (v: { userId: string; role: ProjectRole }) => projectsApi.updateMember(props.projectId, v.userId, v.role),
    onSuccess: () => props.onChanged(),
    onError: fail,
  });
  const removeMut = useMutation({
    mutationFn: (uid: string) => projectsApi.removeMember(props.projectId, uid),
    onSuccess: () => props.onChanged(),
    onError: fail,
  });

  const candidates = (picker.data ?? []).filter((u) => !props.members.some((m) => m.id === u.id));
  const roleOptions = (Object.keys(PROJECT_ROLE_LABEL) as ProjectRole[]).map((k) => ({ value: k, label: PROJECT_ROLE_LABEL[k] }));

  return (
    <div>
      {props.isOwner && (
        <div className={styles.memberAdd}>
          <Select
            showSearch
            filterOption={false}
            onSearch={setKeyword}
            placeholder="搜索用户名或邮箱"
            style={{ width: 240 }}
            value={userId}
            onChange={setUserId}
            options={candidates.map((u) => ({ value: u.id, label: `${u.username}（${u.email}）` }))}
          />
          <Select style={{ width: 120 }} value={role} onChange={setRole} options={roleOptions} />
          <Button type="primary" disabled={!userId} loading={addMut.isPending} onClick={() => addMut.mutate()}>
            添加
          </Button>
        </div>
      )}
      <div className={styles.table}>
        <Table
          rowKey="id"
          pagination={false}
          dataSource={props.members}
          columns={[
            { title: '用户名', dataIndex: 'username' },
            { title: '邮箱', dataIndex: 'email' },
            { title: '学号', dataIndex: 'studentNo', render: (v: string | null) => v || '—' },
            {
              title: '项目角色',
              render: (_, m) =>
                props.isOwner ? (
                  <Select
                    size="small"
                    style={{ width: 120 }}
                    value={m.projectRole}
                    options={roleOptions}
                    onChange={(v) => roleMut.mutate({ userId: m.id, role: v })}
                  />
                ) : (
                  <StatusPill>{PROJECT_ROLE_LABEL[m.projectRole]}</StatusPill>
                ),
            },
            {
              title: '操作',
              render: (_, m) =>
                props.isOwner ? (
                  <Popconfirm title={`移除 ${m.username}？`} onConfirm={() => removeMut.mutate(m.id)}>
                    <Button size="small" danger>
                      移除
                    </Button>
                  </Popconfirm>
                ) : null,
            },
          ]}
        />
      </div>
    </div>
  );
}

function SettingsTab(props: {
  projectId: string;
  name: string;
  description: string;
  startDate: string | null;
  endDate: string | null;
  onSaved: () => void;
}) {
  const updateMut = useMutation({
    mutationFn: (v: { name: string; description?: string; startDate?: string | null; endDate?: string | null }) =>
      projectsApi.update(props.projectId, v),
    onSuccess: () => {
      message.success('已保存');
      props.onSaved();
    },
    onError: (e) => message.error(errorMessage(e)),
  });
  return (
    <div className={styles.settings}>
      <Form
        layout="vertical"
        initialValues={{
          name: props.name,
          description: props.description,
          startDate: props.startDate ? dayjs(props.startDate) : undefined,
          endDate: props.endDate ? dayjs(props.endDate) : undefined,
        }}
        onFinish={(v: { name: string; description?: string; startDate?: dayjs.Dayjs; endDate?: dayjs.Dayjs }) =>
          updateMut.mutate({
            name: v.name,
            description: v.description,
            startDate: v.startDate ? v.startDate.format('YYYY-MM-DD') : null,
            endDate: v.endDate ? v.endDate.format('YYYY-MM-DD') : null,
          })
        }
      >
        <Form.Item name="name" label="项目名称" rules={[{ required: true, max: 100 }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input.TextArea rows={4} maxLength={2000} />
        </Form.Item>
        <Form.Item name="startDate" label="开始日期">
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name="endDate"
          label="截止日期"
          dependencies={['startDate']}
          rules={[
            ({ getFieldValue }) => ({
              validator(_, value?: dayjs.Dayjs) {
                const start = getFieldValue('startDate') as dayjs.Dayjs | undefined;
                if (!start || !value || !value.isBefore(start, 'day')) {
                  return Promise.resolve();
                }
                return Promise.reject(new Error('截止日期不能早于开始日期'));
              },
            }),
          ]}
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={updateMut.isPending}>
          保存
        </Button>
      </Form>
    </div>
  );
}
