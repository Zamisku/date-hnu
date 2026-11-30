import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '../api/projects';
import { shellTheme } from '../theme';
import { ProjectDocs } from './ProjectDocs';

const TEST_THEME = shellTheme(true);
const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

function makeAxiosError(msg: string): AxiosError {
  return new AxiosError(msg, '400', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: { message: msg },
  });
}

function renderProjectDocs(projectId = 'p1', githubRepo = 'org/repo') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      <QueryClientProvider client={queryClient}>
        <ProjectDocs projectId={projectId} githubRepo={githubRepo} />
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('ProjectDocs', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('shows prompt text and skips API call when githubRepo is empty', () => {
    const docsSpy = vi.spyOn(projectsApi, 'docs');
    renderProjectDocs('p1', '');

    expect(screen.getByText('关联 GitHub 仓库后，这里列出仓库里的文档。')).toBeInTheDocument();
    expect(docsSpy).not.toHaveBeenCalled();
  });

  it('renders Spin while docs list is loading', () => {
    vi.spyOn(projectsApi, 'docs').mockImplementation(() => new Promise(() => undefined));
    renderProjectDocs('p1', 'org/repo');

    expect(document.querySelector('.ant-spin')).toBeInTheDocument();
  });

  it('renders AxiosError message and fallback message when docs list fails', async () => {
    vi.spyOn(projectsApi, 'docs').mockRejectedValueOnce(makeAxiosError('GitHub 速率受限'));
    const { unmount } = renderProjectDocs('p1', 'org/repo');

    expect(await screen.findByText('GitHub 速率受限')).toBeInTheDocument();
    unmount();

    vi.spyOn(projectsApi, 'docs').mockRejectedValueOnce(new Error('network error'));
    renderProjectDocs('p1', 'org/repo');

    expect(await screen.findByText('无法读取文档列表')).toBeInTheDocument();
  });

  it('renders empty file list state with repo header and default card placeholder', async () => {
    vi.spyOn(projectsApi, 'docs').mockResolvedValueOnce({ repo: 'org/repo', files: [] });
    const docFileSpy = vi.spyOn(projectsApi, 'docFile');

    renderProjectDocs('p1', 'org/repo');

    expect(await screen.findByText('org/repo')).toBeInTheDocument();
    expect(screen.getByText('仓库里没有 markdown、rst 或 txt 文档')).toBeInTheDocument();
    expect(screen.getByText('选择一个文件')).toBeInTheDocument();
    expect(screen.getByText('只读，来自 GitHub')).toBeInTheDocument();
    expect(docFileSpy).not.toHaveBeenCalled();
  });

  it('selects a file, highlights list item, calls docFile, and renders HTML in .markdown-body', async () => {
    const user = setupFastUser();
    vi.spyOn(projectsApi, 'docs').mockResolvedValueOnce({
      repo: 'org/repo',
      files: [{ path: 'README.md' }, { path: 'docs/guide.md' }],
    });
    const docFileSpy = vi.spyOn(projectsApi, 'docFile').mockResolvedValueOnce({
      path: 'docs/guide.md',
      html: '<h1>指南标题</h1><p>查看 <a href="https://github.com/org/repo" target="_blank" rel="noreferrer noopener">仓库</a></p><pre><code>npm test</code></pre>',
    });

    renderProjectDocs('p1', 'org/repo');

    const guideItem = await screen.findByText('docs/guide.md');
    await user.click(guideItem);

    await waitFor(() => {
      expect(docFileSpy).toHaveBeenCalledWith('p1', 'docs/guide.md');
    });

    expect(guideItem).toHaveStyle({ background: 'rgba(255, 255, 255, 0.08)' });
    expect(document.querySelector('.ant-card-head-title')).toHaveTextContent('docs/guide.md');

    const markdownBody = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.markdown-body');
      if (!el) throw new Error('markdown-body not rendered');
      return el;
    });
    expect(markdownBody.querySelector('h1')).toHaveTextContent('指南标题');
    const link = markdownBody.querySelector('a')!;
    expect(link).toHaveAttribute('href', 'https://github.com/org/repo');
    expect(link).toHaveAttribute('target', '_blank');
    expect(markdownBody.querySelector('pre code')).toHaveTextContent('npm test');
  });

  it('shows Spin while docFile loads and displays AxiosError or fallback on file failure', async () => {
    const user = setupFastUser();
    vi.spyOn(projectsApi, 'docs').mockResolvedValue({
      repo: 'org/repo',
      files: [{ path: 'a.md' }, { path: 'b.md' }],
    });
    let rejectFile!: (err: unknown) => void;
    vi.spyOn(projectsApi, 'docFile')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectFile = reject;
          }),
      )
      .mockRejectedValueOnce(new Error('unknown'));

    renderProjectDocs('p1', 'org/repo');

    await user.click(await screen.findByText('a.md'));
    expect(document.querySelector('.ant-card .ant-spin')).toBeInTheDocument();

    rejectFile(makeAxiosError('文件不存在'));
    expect(await screen.findByText('文件不存在')).toBeInTheDocument();

    await user.click(screen.getByText('b.md'));
    expect(await screen.findByText('无法读取文档')).toBeInTheDocument();
  });
});
