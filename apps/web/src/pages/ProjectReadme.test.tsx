import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '../api/projects';
import { shellTheme } from '../theme';
import { ProjectReadme } from './ProjectReadme';

const TEST_THEME = shellTheme(true);

function makeAxiosError(msg: string): AxiosError {
  return new AxiosError(msg, '400', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: { message: msg },
  });
}

function renderReadme(projectId = 'p1', githubRepo = 'org/repo') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <ConfigProvider locale={zhCN} theme={TEST_THEME}>
      <QueryClientProvider client={queryClient}>
        <ProjectReadme projectId={projectId} githubRepo={githubRepo} />
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe('ProjectReadme', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('returns null and does not call projectsApi.readme when githubRepo is empty', () => {
    const readmeSpy = vi.spyOn(projectsApi, 'readme');
    const { container } = renderReadme('p1', '');

    expect(container).toBeEmptyDOMElement();
    expect(readmeSpy).not.toHaveBeenCalled();
  });

  it('renders Spin inside Card while readme is loading', () => {
    vi.spyOn(projectsApi, 'readme').mockImplementationOnce(() => new Promise(() => undefined));
    renderReadme('p1', 'org/repo');

    expect(document.querySelector('.ant-card .ant-spin')).toBeInTheDocument();
  });

  it('renders AxiosError message and fallback message when readme fails', async () => {
    vi.spyOn(projectsApi, 'readme').mockRejectedValueOnce(makeAxiosError('未找到 README'));
    const { unmount } = renderReadme('p1', 'org/repo');

    expect(await screen.findByText('未找到 README')).toBeInTheDocument();
    unmount();

    vi.spyOn(projectsApi, 'readme').mockRejectedValueOnce(new Error('network error'));
    renderReadme('p1', 'org/repo');

    expect(await screen.findByText('无法生成项目介绍')).toBeInTheDocument();
  });

  it('renders Card title, source path extra, and sanitized HTML inside .markdown-body', async () => {
    const readmeSpy = vi.spyOn(projectsApi, 'readme').mockResolvedValueOnce({
      path: 'docs/README.md',
      html: '<h2>项目简介</h2><p>访问 <a href="https://example.com" target="_blank" rel="noreferrer noopener">文档</a></p>',
    });

    renderReadme('p1', 'org/repo');

    expect(await screen.findByText('项目介绍')).toBeInTheDocument();
    expect(screen.getByText('来自 docs/README.md')).toBeInTheDocument();
    expect(readmeSpy).toHaveBeenCalledWith('p1');

    const markdownBody = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.markdown-body');
      if (!el) throw new Error('markdown-body missing');
      return el;
    });
    expect(markdownBody.querySelector('h2')).toHaveTextContent('项目简介');
    const link = markdownBody.querySelector('a')!;
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
  });
});
