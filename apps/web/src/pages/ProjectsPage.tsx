import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DatePicker, Form, Input, Modal, Select, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import {
  PROJECT_ROLE_LABEL,
  PROJECT_STATUS_LABEL,
  projectsApi,
  type ProjectInput,
  type ProjectListItem,
  type ProjectStatus,
} from '../api/projects';
import { FolderKanbanIcon, GithubIcon, PlusIcon, SearchIcon } from '../components/Icons';
import { PageShell } from '../components/PageShell';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import { hasPermission, useAuth } from '../store/auth';
import styles from './ProjectsPage.module.css';

const PAGE_SIZE = 12;
const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const STATUS_FILTERS: { key: 'all' | ProjectStatus; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '进行中' },
  { key: 'planning', label: '筹备中' },
  { key: 'paused', label: '暂停' },
  { key: 'done', label: '已完成' },
  { key: 'archived', label: '已归档' },
];

interface FormValues {
  name: string;
  description?: string;
  githubRepo?: string;
  startDate?: dayjs.Dayjs;
  endDate?: dayjs.Dayjs;
  status?: ProjectStatus;
}

function projectTone(status: ProjectStatus): StatusPillTone {
  if (status === 'active' || status === 'done') return 'ok';
  if (status === 'paused') return 'warn';
  if (status === 'planning') return 'info';
  return 'neutral';
}

function linkedRepo(project: ProjectListItem): string {
  const repo = (project as ProjectListItem & { githubRepo?: unknown }).githubRepo;
  return typeof repo === 'string' ? repo.trim() : '';
}

function taskCountOf(project: ProjectListItem): number | null {
  const count = (project as ProjectListItem & { taskCount?: unknown }).taskCount;
  return typeof count === 'number' ? count : null;
}

function ownerLabel(project: ProjectListItem): string | null {
  const extra = project as ProjectListItem & { ownerName?: unknown; owner?: { username?: unknown } | null };
  if (typeof extra.ownerName === 'string' && extra.ownerName.trim()) return extra.ownerName.trim();
  if (extra.owner && typeof extra.owner.username === 'string' && extra.owner.username.trim()) {
    return extra.owner.username.trim();
  }
  return project.myRole ? PROJECT_ROLE_LABEL[project.myRole] : null;
}

function dateLabel(project: ProjectListItem): string | null {
  const startRaw = (project as ProjectListItem & { startDate?: string | null }).startDate;
  const start = startRaw ? dayjs(startRaw) : null;
  const end = project.endDate ? dayjs(project.endDate) : null;
  if (start?.isValid() && end?.isValid()) return `${start.format('YYYY-MM-DD')} ~ ${end.format('YYYY-MM-DD')}`;
  if (end?.isValid()) return `截止 ${end.format('YYYY-MM-DD')}`;
  if (start?.isValid()) return `起 ${start.format('YYYY-MM-DD')}`;
  return null;
}

export function ProjectsPage() {
  const user = useAuth((s) => s.user);
  const canCreate = hasPermission(user, 'project.create');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: projectsApi.list });
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | ProjectStatus>('all');
  const [view, setView] = useState<'list' | 'gallery'>('list');
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (params.get('create') !== '1') return;
    if (canCreate) setOpen(true);
    const next = new URLSearchParams(params);
    next.delete('create');
    setParams(next, { replace: true });
  }, [params, setParams, canCreate]);

  const createMut = useMutation({
    mutationFn: async (v: FormValues) => {
      const created = await projectsApi.create({ name: v.name, description: v.description });
      const patch: Partial<ProjectInput> = {};
      const repo = v.githubRepo?.trim();
      if (repo) patch.githubRepo = repo;
      if (v.startDate) patch.startDate = v.startDate.format('YYYY-MM-DD');
      if (v.endDate) patch.endDate = v.endDate.format('YYYY-MM-DD');
      if (Object.keys(patch).length > 0) await projectsApi.update(created.id, patch);
      if (v.status && v.status !== 'planning') await projectsApi.changeStatus(created.id, v.status);
      return created;
    },
    onSuccess: (p) => {
      message.success('项目已创建');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      navigate(`/projects/${p.id}`);
    },
    onError: (e) => {
      message.error(errorMessage(e));
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (projects.data ?? []).filter((project) => {
      if (status !== 'all' && project.status !== status) return false;
      if (!q) return true;
      const repo = linkedRepo(project).toLowerCase();
      return project.name.toLowerCase().includes(q) || repo.includes(q);
    });
  }, [projects.data, query, status]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = filtered.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  return (
    <PageShell
      maxWidth={1080}
      title="项目"
      subtitle={projects.data ? <span className="mono tabular-nums">{filtered.length} 个项目</span> : '按状态筛选，或直接打开一个项目'}
      extra={
        canCreate ? (
          <button type="button" className={styles.primary} onClick={() => setOpen(true)}>
            <PlusIcon />
            新建项目
          </button>
        ) : null
      }
    >
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <SearchIcon />
          <input
            value={query}
            placeholder="搜索项目"
            aria-label="搜索项目"
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <div className={`seg-wrap ${styles.statusSeg}`} role="group" aria-label="项目状态">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`seg-btn${status === item.key ? ' active' : ''}`}
              aria-pressed={status === item.key}
              onClick={() => {
                setStatus(item.key);
                setPage(0);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className={`seg-wrap ${styles.viewSeg}`} role="group" aria-label="项目视图">
          <button
            type="button"
            className={`seg-btn${view === 'list' ? ' active' : ''}`}
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
          >
            列表
          </button>
          <button
            type="button"
            className={`seg-btn${view === 'gallery' ? ' active' : ''}`}
            aria-pressed={view === 'gallery'}
            onClick={() => setView('gallery')}
          >
            画廊
          </button>
        </div>
      </div>

      {projects.isLoading ? (
        <p className={styles.muted}>加载中</p>
      ) : projects.isError ? (
        <div className={styles.empty}>
          <p>项目列表加载失败</p>
          <button type="button" className={styles.pagerBtn} onClick={() => void projects.refetch()}>
            重试
          </button>
        </div>
      ) : pageItems.length === 0 ? (
        <div className={styles.empty}>
          <FolderKanbanIcon />
          <p>{(projects.data?.length ?? 0) === 0 ? '还没有项目' : '没有匹配的项目'}</p>
        </div>
      ) : view === 'list' ? (
        <div className={styles.list}>
          {pageItems.map((project) => (
            <ProjectRow key={project.id} project={project} onOpen={() => navigate(`/projects/${project.id}`)} />
          ))}
        </div>
      ) : (
        <div className={styles.gallery}>
          {pageItems.map((project) => (
            <ProjectTile key={project.id} project={project} />
          ))}
        </div>
      )}

      {filtered.length > PAGE_SIZE && (
        <div className={styles.pager}>
          <button
            type="button"
            className={styles.pagerBtn}
            disabled={currentPage === 0}
            onClick={() => setPage(Math.max(0, currentPage - 1))}
          >
            上一页
          </button>
          <span className="mono tabular-nums">
            {currentPage + 1} / {pageCount}
          </span>
          <button
            type="button"
            className={styles.pagerBtn}
            disabled={currentPage >= pageCount - 1}
            onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
          >
            下一页
          </button>
        </div>
      )}

      <Modal title="新建项目" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <Form<FormValues>
          layout="vertical"
          initialValues={{ status: 'planning' }}
          onFinish={(v) => createMut.mutate(v)}
        >
          <Form.Item name="name" label="项目名称" rules={[{ required: true, max: 100 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={3} maxLength={2000} />
          </Form.Item>
          <Form.Item
            name="githubRepo"
            label="GitHub 仓库"
            extra="格式为 owner/repo。留空则稍后再关联。"
            rules={[
              {
                validator: (_, value: string) =>
                  !value || GITHUB_REPO.test(value.trim())
                    ? Promise.resolve()
                    : Promise.reject(new Error('需为 owner/repo 格式')),
              },
            ]}
          >
            <Input placeholder="owner/repo" />
          </Form.Item>
          <Form.Item name="status" label="状态">
            <Select
              options={[
                { value: 'planning', label: PROJECT_STATUS_LABEL.planning },
                { value: 'active', label: PROJECT_STATUS_LABEL.active },
                { value: 'archived', label: PROJECT_STATUS_LABEL.archived },
              ]}
            />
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
                  if (!start || !value || !value.isBefore(start, 'day')) return Promise.resolve();
                  return Promise.reject(new Error('截止日期不能早于开始日期'));
                },
              }),
            ]}
          >
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createMut.isPending} block>
            创建
          </Button>
        </Form>
      </Modal>
    </PageShell>
  );
}

function ProgressTrack({ progress, overdue }: { progress: number; overdue: boolean }) {
  const width = `${Math.max(0, Math.min(100, progress))}%`;
  const fill = overdue ? styles.fillDanger : progress >= 100 ? styles.fillOk : styles.fill;
  return (
    <div
      className={styles.track}
      role="progressbar"
      aria-valuenow={progress}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`进度 ${progress}%`}
    >
      <div className={fill} style={{ width }} />
    </div>
  );
}

function ProjectFacts({ project }: { project: ProjectListItem }) {
  const tasks = taskCountOf(project);
  const when = dateLabel(project);
  return (
    <>
      <span className={`mono tabular-nums ${styles.meta}`}>{project.memberCount} 名成员</span>
      {tasks !== null && <span className={`mono tabular-nums ${styles.meta}`}>{tasks} 个任务</span>}
      <span className={`mono tabular-nums ${styles.meta}`}>{project.progress}%</span>
      {when && <span className={`mono tabular-nums ${styles.meta}`}>{when}</span>}
    </>
  );
}

function ProjectIdentity({ project }: { project: ProjectListItem }) {
  const repo = linkedRepo(project);
  const owner = ownerLabel(project);
  return (
    <>
      <StatusPill tone={projectTone(project.status)} dot>
        {PROJECT_STATUS_LABEL[project.status]}
      </StatusPill>
      {project.overdue && <StatusPill tone="danger">逾期</StatusPill>}
      {owner && <span className={styles.role}>{owner}</span>}
      {repo && (
        <span className={styles.repo}>
          <GithubIcon width={14} height={14} />
          {repo}
        </span>
      )}
    </>
  );
}

function ProjectRow({ project, onOpen }: { project: ProjectListItem; onOpen: () => void }) {
  return (
    <div className="calm-row" onClick={onOpen}>
      <div className={styles.main}>
        <div className={styles.titleLine}>
          <Link to={`/projects/${project.id}`} className={styles.name} onClick={(e) => e.stopPropagation()}>
            {project.name}
          </Link>
          <ProjectIdentity project={project} />
        </div>
        <ProgressTrack progress={project.progress} overdue={project.overdue} />
      </div>
      <div className="row-right">
        <div className="row-meta-rest">
          <ProjectFacts project={project} />
        </div>
        <div className="row-actions-hover">
          <Link to={`/projects/${project.id}`} className={styles.openLink} onClick={(e) => e.stopPropagation()}>
            打开
          </Link>
        </div>
      </div>
    </div>
  );
}

function ProjectTile({ project }: { project: ProjectListItem }) {
  return (
    <Link to={`/projects/${project.id}`} className={styles.tile}>
      <div className={styles.titleLine}>
        <span className={styles.tileName}>{project.name}</span>
      </div>
      <div className={styles.titleLine}>
        <ProjectIdentity project={project} />
      </div>
      <ProgressTrack progress={project.progress} overdue={project.overdue} />
      <div className={styles.tileFoot}>
        <ProjectFacts project={project} />
      </div>
    </Link>
  );
}
