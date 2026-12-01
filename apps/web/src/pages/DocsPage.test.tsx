import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicUser } from '../api/client';
import { localDocsApi, type LocalDocView } from '../api/localDocs';
import { projectsApi } from '../api/projects';
import { LocalDocsPanel } from '../components/MarkdownEditor';
import { useAuth } from '../store/auth';
import { shellTheme } from '../theme';
import { DocsPage } from './DocsPage';

const TEST_THEME = shellTheme(true);
const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

const TEST_USER: PublicUser = {
  id: 'u-1',
  username: 'alice',
  email: 'alice@lab.test',
  studentNo: '20260001',
  phone: '',
  office: '',
  advisor: '',
  researchInterest: '',
  department: null,
  status: 'active',
  roles: [{ code: 'lab_member', name: '实验室成员' }],
  permissions: ['project.create'],
};

function makeDoc(overrides: Partial<LocalDocView> = {}): LocalDocView {
  return {
    id: 'doc-1',
    title: '实验规范',
    content: '# 标题一\n\n**加粗内容**\n\n<script>window.__xss=1</script><img src="x" onerror="window.__xss=2" />',
    projectId: null,
    authorId: 'u-1',
    author: { id: 'u-1', username: 'alice' },
    project: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:30:00.000Z',
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderDocsPage(initialPath = '/docs') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/docs" element={<DocsPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

function renderLocalPanel(props: Parameters<typeof LocalDocsPanel>[0]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      <QueryClientProvider client={queryClient}>
        <LocalDocsPanel {...props} />
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('DocsPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useAuth.setState({ user: TEST_USER, ready: true });
    vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
    vi.spyOn(localDocsApi, 'list').mockResolvedValue([]);
    vi.spyOn(localDocsApi, 'get').mockImplementation(async (id) => makeDoc({ id }));
    vi.spyOn(projectsApi, 'list').mockResolvedValue([]);
    vi.spyOn(projectsApi, 'docProjects').mockResolvedValue([]);
    vi.spyOn(projectsApi, 'docs').mockResolvedValue({ repo: 'org/repo-a', files: [] });
  });

  afterEach(() => {
    localStorage.clear();
    useAuth.setState({ user: null, ready: false });
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('defaults to 站内文档 tab and switches to GitHub 文档 showing empty message when no projects are linked', async () => {
    const user = setupFastUser();
    renderDocsPage('/docs');

    expect(screen.getByRole('tab', { name: '站内文档' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('暂无站内文档')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'GitHub 文档' }));

    expect(await screen.findByText('文档直接读自项目关联的 GitHub 仓库，不在这里编辑。')).toBeInTheDocument();
    expect(await screen.findByText('还没有关联 GitHub 的项目。')).toBeInTheDocument();
    expect(projectsApi.docs).not.toHaveBeenCalled();
  });

  it('defaults to first project in GitHub 文档 tab when ?project= is absent or unknown', async () => {
    vi.spyOn(projectsApi, 'docProjects').mockResolvedValue([
      { id: 'p1', name: '项目甲', githubRepo: 'org/repo-a' },
      { id: 'p2', name: '项目乙', githubRepo: 'org/repo-b' },
    ]);
    const docsSpy = vi.spyOn(projectsApi, 'docs').mockResolvedValue({
      repo: 'org/repo-a',
      files: [{ path: 'README.md' }],
    });

    const { unmount } = renderDocsPage('/docs?tab=github');
    await waitFor(() => {
      expect(docsSpy).toHaveBeenCalledWith('p1');
    });
    expect(await screen.findByText('README.md')).toBeInTheDocument();
    unmount();

    // Unknown ?project=missing opens GitHub tab and falls back to p1
    docsSpy.mockClear();
    renderDocsPage('/docs?project=missing');
    await waitFor(() => {
      expect(docsSpy).toHaveBeenCalledWith('p1');
    });
  });

  it('selects project specified by ?project= query param and switches project via Select', async () => {
    const user = setupFastUser();
    vi.spyOn(projectsApi, 'docProjects').mockResolvedValue([
      { id: 'p1', name: '项目甲', githubRepo: 'org/repo-a' },
      { id: 'p2', name: '项目乙', githubRepo: 'org/repo-b' },
    ]);
    const docsSpy = vi.spyOn(projectsApi, 'docs').mockImplementation(async (id) => ({
      repo: id === 'p2' ? 'org/repo-b' : 'org/repo-a',
      files: [{ path: `${id}-doc.md` }],
    }));

    renderDocsPage('/docs?project=p2');
    await waitFor(() => {
      expect(docsSpy).toHaveBeenCalledWith('p2');
    });
    expect(await screen.findByText('p2-doc.md')).toBeInTheDocument();

    // Switch back to p1 using AntD Select
    const selector = document.querySelector<HTMLElement>('.ant-select')!;
    await user.click(selector);
    const dropdown = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
      if (!el) throw new Error('Select dropdown not open');
      return el;
    });
    await user.click(within(dropdown).getByText('项目甲（org/repo-a）'));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/docs\?project=p1$/);
      expect(docsSpy).toHaveBeenCalledWith('p1');
    });
    expect(await screen.findByText('p1-doc.md')).toBeInTheDocument();
  });

  it('renders local doc list and sanitized Markdown preview stripping unsafe scripts', async () => {
    const doc = makeDoc();
    vi.spyOn(localDocsApi, 'list').mockResolvedValue([doc]);
    const getSpy = vi.spyOn(localDocsApi, 'get').mockResolvedValue(doc);

    renderDocsPage('/docs');

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('doc-1');
    });
    const preview = await screen.findByTestId('markdown-preview');
    expect(screen.getByRole('button', { name: /上传附件/ })).toBeInTheDocument();
    expect(within(preview).getByRole('heading', { name: '标题一' })).toBeInTheDocument();
    expect(within(preview).getByText('加粗内容').tagName).toBe('STRONG');
    expect(preview.querySelector('script')).toBeNull();
    const img = preview.querySelector('img');
    expect(img?.getAttribute('onerror')).toBeNull();
  });

  it('creates a new local document via modal and displays it', async () => {
    const user = setupFastUser();
    let docsState: LocalDocView[] = [];
    vi.spyOn(localDocsApi, 'list').mockImplementation(async () => [...docsState]);
    vi.spyOn(localDocsApi, 'get').mockImplementation(async (id) => {
      const found = docsState.find((d) => d.id === id);
      if (!found) throw new Error('not found');
      return found;
    });
    const createSpy = vi.spyOn(localDocsApi, 'create').mockImplementation(async (input) => {
      const created = makeDoc({
        id: 'doc-new',
        title: input.title,
        content: input.content ?? '',
        projectId: input.projectId ?? null,
      });
      docsState = [created, ...docsState];
      return created;
    });

    renderDocsPage('/docs');
    expect(await screen.findByText('暂无站内文档')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /新建文档/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('新文档标题'), { target: { value: '架构说明' } });
    fireEvent.change(within(dialog).getByLabelText('Markdown 正文'), { target: { value: '## 概述\n\n初始正文' } });
    await user.click(within(dialog).getByRole('button', { name: /创\s*建/ }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({ title: '架构说明', content: '## 概述\n\n初始正文' });
    });
    expect(await screen.findByRole('heading', { name: '概述' })).toBeInTheDocument();
  });

  it('edits an existing local document and toggles Markdown preview mode', async () => {
    const user = setupFastUser();
    let docsState: LocalDocView[] = [makeDoc({ id: 'doc-edit', title: '架构说明', content: '## 概述\n\n初始正文' })];
    vi.spyOn(localDocsApi, 'list').mockImplementation(async () => [...docsState]);
    vi.spyOn(localDocsApi, 'get').mockImplementation(async (id) => {
      const found = docsState.find((d) => d.id === id);
      if (!found) throw new Error('not found');
      return found;
    });
    const updateSpy = vi.spyOn(localDocsApi, 'update').mockImplementation(async (id, patch) => {
      docsState = docsState.map((d) =>
        d.id === id ? { ...d, title: patch.title ?? d.title, content: patch.content ?? d.content } : d,
      );
      return docsState.find((d) => d.id === id)!;
    });

    renderDocsPage('/docs');
    expect(await screen.findByRole('heading', { name: '概述' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /编\s*辑/ }));
    fireEvent.change(screen.getByLabelText('文档标题'), { target: { value: '架构说明 v2' } });
    fireEvent.change(screen.getByLabelText('Markdown 正文'), { target: { value: '## 修订版\n\n更新正文' } });

    await user.click(screen.getByText('预览'));
    expect(screen.queryByLabelText('Markdown 正文')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('markdown-preview')).getByRole('heading', { name: '修订版' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('doc-edit', {
        title: '架构说明 v2',
        content: '## 修订版\n\n更新正文',
      });
    });
    expect(await screen.findByRole('button', { name: /编\s*辑/ })).toBeInTheDocument();
  });

  it('deletes an existing local document after Popconfirm confirmation', async () => {
    const user = setupFastUser();
    let docsState: LocalDocView[] = [makeDoc({ id: 'doc-del', title: '待删文档', content: '待删正文' })];
    vi.spyOn(localDocsApi, 'list').mockImplementation(async () => [...docsState]);
    vi.spyOn(localDocsApi, 'get').mockImplementation(async (id) => {
      const found = docsState.find((d) => d.id === id);
      if (!found) throw new Error('not found');
      return found;
    });
    const removeSpy = vi.spyOn(localDocsApi, 'remove').mockImplementation(async (id) => {
      docsState = docsState.filter((d) => d.id !== id);
    });

    renderDocsPage('/docs');
    const deleteBtn = await screen.findByRole('button', { name: /删\s*除/ });
    await user.click(deleteBtn);
    expect(await screen.findByText('删除这篇文档？删除后无法恢复。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith('doc-del');
    });
    expect(await screen.findByText('暂无站内文档')).toBeInTheDocument();
  });

  it('hides edit and delete buttons for non-author on workspace doc and respects project-scoped read-only mode', async () => {
    const otherDoc = makeDoc({
      id: 'doc-other',
      title: '他人文档',
      authorId: 'u-other',
      author: { id: 'u-other', username: 'bob' },
    });
    const listSpy = vi.spyOn(localDocsApi, 'list').mockResolvedValue([otherDoc]);
    const getSpy = vi.spyOn(localDocsApi, 'get').mockResolvedValue(otherDoc);

    const { unmount } = renderDocsPage('/docs');
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('doc-other');
    });
    expect(await screen.findByTestId('markdown-preview')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /编\s*辑/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删\s*除/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /上传附件/ })).not.toBeInTheDocument();
    unmount();

    // Embedded project mode with canWrite=false
    listSpy.mockClear();
    getSpy.mockClear();
    const projectDoc = makeDoc({
      id: 'pdoc-1',
      title: '项目方案',
      projectId: 'proj-42',
      project: { id: 'proj-42', name: '数据平台' },
    });
    listSpy.mockResolvedValue([projectDoc]);
    getSpy.mockResolvedValue(projectDoc);

    renderLocalPanel({ projectId: 'proj-42', canWrite: false });
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith('proj-42');
      expect(getSpy).toHaveBeenCalledWith('pdoc-1');
    });
    expect(await screen.findByTestId('markdown-preview')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /新建文档/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /编\s*辑/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删\s*除/ })).not.toBeInTheDocument();
  });

  it('allows project owner to create scoped doc and delete member doc in embedded project mode', async () => {
    const user = setupFastUser();
    const memberDoc = makeDoc({
      id: 'pdoc-member',
      title: '成员笔记',
      authorId: 'u-other',
      author: { id: 'u-other', username: 'bob' },
      projectId: 'proj-99',
      project: { id: 'proj-99', name: '研发项目' },
    });
    vi.spyOn(localDocsApi, 'list').mockResolvedValue([memberDoc]);
    vi.spyOn(localDocsApi, 'get').mockResolvedValue(memberDoc);
    const createSpy = vi.spyOn(localDocsApi, 'create').mockResolvedValue(
      makeDoc({ id: 'pdoc-created', title: '项目设计', content: '正文', projectId: 'proj-99' }),
    );

    renderLocalPanel({ projectId: 'proj-99', canWrite: true, isProjectOwner: true });

    expect(await screen.findByRole('button', { name: /删\s*除/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /编\s*辑/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /新建文档/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('新文档标题'), { target: { value: '项目设计' } });
    fireEvent.change(within(dialog).getByLabelText('Markdown 正文'), { target: { value: '正文' } });
    await user.click(within(dialog).getByRole('button', { name: /创\s*建/ }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        title: '项目设计',
        content: '正文',
        projectId: 'proj-99',
      });
    });
  });
});
