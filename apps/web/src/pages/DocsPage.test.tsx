import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectsApi } from '../api/projects';
import { shellTheme } from '../theme';
import { DocsPage } from './DocsPage';

const TEST_THEME = shellTheme(true);
const setupFastUser = () =>
  userEvent.setup({ delay: null, pointerEventsCheck: PointerEventsCheckLevel.Never });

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

describe('DocsPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(projectsApi, 'docProjects').mockResolvedValue([]);
    vi.spyOn(projectsApi, 'docs').mockResolvedValue({ repo: 'org/repo-a', files: [] });
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('shows empty message when no projects are linked to GitHub', async () => {
    renderDocsPage('/docs');

    expect(screen.getByText('文档直接读自项目关联的 GitHub 仓库，不在这里编辑。')).toBeInTheDocument();
    expect(await screen.findByText('还没有关联 GitHub 的项目。')).toBeInTheDocument();
    expect(projectsApi.docs).not.toHaveBeenCalled();
  });

  it('defaults to first project when ?project= is absent or unknown', async () => {
    vi.spyOn(projectsApi, 'docProjects').mockResolvedValue([
      { id: 'p1', name: '项目甲', githubRepo: 'org/repo-a' },
      { id: 'p2', name: '项目乙', githubRepo: 'org/repo-b' },
    ]);
    const docsSpy = vi.spyOn(projectsApi, 'docs').mockResolvedValue({
      repo: 'org/repo-a',
      files: [{ path: 'README.md' }],
    });

    const { unmount } = renderDocsPage('/docs');
    await waitFor(() => {
      expect(docsSpy).toHaveBeenCalledWith('p1');
    });
    expect(await screen.findByText('README.md')).toBeInTheDocument();
    unmount();

    // Unknown ?project=missing falls back to p1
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
});
