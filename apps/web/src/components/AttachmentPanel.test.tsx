import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ATTACHMENT_SIZE,
  attachmentsApi,
  type AttachmentView,
} from '../api/attachments';
import { http, type PublicUser } from '../api/client';
import { useAuth } from '../store/auth';
import { shellTheme } from '../theme';
import { AttachmentPanel, type AttachmentPanelProps } from './AttachmentPanel';

function makeAttachment(overrides: Partial<AttachmentView> = {}): AttachmentView {
  return {
    id: 'att-1',
    originalName: 'weekly-metrics.csv',
    mimeType: 'text/csv',
    size: 1536,
    entityType: 'report',
    entityId: 'report-1',
    uploaderId: 'u-1',
    uploader: { id: 'u-1', username: 'alice' },
    createdAt: '2026-06-10T09:30:00',
    ...overrides,
  };
}

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u-1',
    username: 'alice',
    email: 'alice@example.com',
    studentNo: '2026001',
    phone: '',
    office: '',
    advisor: '',
    researchInterest: '',
    department: null,
    status: 'active',
    roles: [{ code: 'lab_member', name: '成员' }],
    permissions: [],
    ...overrides,
  };
}

function renderPanel(props: Partial<AttachmentPanelProps> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  });
  return {
    queryClient,
    ...render(
      <ConfigProvider locale={zhCN} theme={shellTheme(true)}>
        <QueryClientProvider client={queryClient}>
          <AttachmentPanel entityType="report" entityId="report-1" {...props} />
        </QueryClientProvider>
      </ConfigProvider>,
    ),
  };
}

describe('AttachmentPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.setState({ user: makeUser(), ready: true });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    useAuth.setState({ user: null, ready: false });
  });

  it('lists attachments with name, size, uploader, and timestamp, and renders empty state', async () => {
    const item = makeAttachment();
    const listSpy = vi.spyOn(attachmentsApi, 'list').mockResolvedValueOnce([item]);

    const { container } = renderPanel();

    expect(await screen.findByText('weekly-metrics.csv')).toBeInTheDocument();
    expect(screen.getByText('1.5 KB')).toBeInTheDocument();
    expect(screen.getByText('alice')).toBeInTheDocument();
    expect(screen.getByText('2026-06-10 09:30')).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledWith('report', 'report-1');
    // Must not expose unauthenticated <a href> download links
    expect(container.querySelector('a[href*="/attachments/"]')).toBeNull();
  });

  it('shows empty state and hides upload controls when canUpload is false', async () => {
    vi.spyOn(attachmentsApi, 'list').mockResolvedValueOnce([]);

    renderPanel({ canUpload: false });

    expect(await screen.findByText('暂无附件')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /上传附件/ })).not.toBeInTheDocument();
  });

  it('uploads a file and refreshes the attachment list', async () => {
    const uploaded = makeAttachment({ id: 'att-2', originalName: 'notes.txt', size: 128 });
    const listSpy = vi
      .spyOn(attachmentsApi, 'list')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([uploaded]);
    const uploadSpy = vi.spyOn(attachmentsApi, 'upload').mockResolvedValueOnce(uploaded);
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);

    renderPanel({ entityType: 'task', entityId: 'task-9' });
    expect(await screen.findByText('暂无附件')).toBeInTheDocument();

    const file = new File(['hello world'], 'notes.txt', { type: 'text/plain' });
    const input = screen.getByLabelText('选择附件');
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith('task', 'task-9', file);
    });
    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
    expect(screen.getByText('128 B')).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(successSpy).toHaveBeenCalledWith('上传成功');
  });

  it('rejects files larger than 20 MB without calling upload API', async () => {
    vi.spyOn(attachmentsApi, 'list').mockResolvedValueOnce([]);
    const uploadSpy = vi.spyOn(attachmentsApi, 'upload');
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);

    renderPanel();
    expect(await screen.findByText('暂无附件')).toBeInTheDocument();

    const bigFile = new File(['x'], 'huge.bin', { type: 'application/octet-stream' });
    Object.defineProperty(bigFile, 'size', { value: MAX_ATTACHMENT_SIZE + 1 });
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [bigFile] } });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('文件大小不能超过 20 MB');
  });

  it('triggers authenticated download when clicking 下载', async () => {
    const user = userEvent.setup();
    const item = makeAttachment({ id: 'att-dl', originalName: 'spec.pdf' });
    vi.spyOn(attachmentsApi, 'list').mockResolvedValueOnce([item]);
    const downloadSpy = vi.spyOn(attachmentsApi, 'download').mockResolvedValueOnce(undefined);

    renderPanel();
    expect(await screen.findByText('spec.pdf')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /下\s*载/ }));

    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith('att-dl', 'spec.pdf');
    });
  });

  it('deletes an attachment after Popconfirm confirmation and respects canDelete', async () => {
    const user = userEvent.setup();
    const ownItem = makeAttachment({ id: 'att-own', originalName: 'mine.txt', uploaderId: 'u-1' });
    const otherItem = makeAttachment({
      id: 'att-other',
      originalName: 'other.txt',
      uploaderId: 'u-2',
      uploader: { id: 'u-2', username: 'bob' },
    });

    vi.spyOn(attachmentsApi, 'list')
      .mockResolvedValueOnce([ownItem, otherItem])
      .mockResolvedValueOnce([otherItem]);
    const removeSpy = vi.spyOn(attachmentsApi, 'remove').mockResolvedValueOnce(undefined);
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);

    renderPanel({ canDelete: (att) => att.uploaderId === 'u-1' });

    expect(await screen.findByText('mine.txt')).toBeInTheDocument();
    expect(screen.getByText('other.txt')).toBeInTheDocument();

    const deleteButtons = screen.getAllByRole('button', { name: /删\s*除/ });
    expect(deleteButtons).toHaveLength(1);

    await user.click(deleteButtons[0]);
    expect(await screen.findByText('确认删除该附件？')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /确\s*认/ }));

    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith('att-own');
    });
    await waitFor(() => {
      expect(screen.queryByText('mine.txt')).not.toBeInTheDocument();
    });
    expect(successSpy).toHaveBeenCalledWith('已删除');
  });

  it('uses default auth-based delete rules (uploader or admin) when canDelete is omitted', async () => {
    const ownItem = makeAttachment({ id: 'att-a', originalName: 'a.txt', uploaderId: 'u-1' });
    const otherItem = makeAttachment({ id: 'att-b', originalName: 'b.txt', uploaderId: 'u-2' });
    vi.spyOn(attachmentsApi, 'list').mockResolvedValue([ownItem, otherItem]);

    const { unmount } = renderPanel();
    expect(await screen.findByText('a.txt')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /删\s*除/ })).toHaveLength(1);
    unmount();

    useAuth.setState({
      user: makeUser({ id: 'u-admin', roles: [{ code: 'admin', name: '管理员' }] }),
      ready: true,
    });
    renderPanel();
    expect(await screen.findByText('a.txt')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /删\s*除/ })).toHaveLength(2);
  });

  it('uses authenticated http client for upload FormData and blob download', async () => {
    const created = makeAttachment({ id: 'att-http', originalName: 'data.bin' });
    const postSpy = vi.spyOn(http, 'post').mockResolvedValueOnce({ data: created });
    const file = new File(['abc'], 'data.bin', { type: 'application/octet-stream' });

    const uploaded = await attachmentsApi.upload('project', 'proj-1', file);
    expect(uploaded).toEqual(created);
    expect(postSpy).toHaveBeenCalledTimes(1);
    const [uploadUrl, formData] = postSpy.mock.calls[0];
    expect(uploadUrl).toBe('/attachments');
    expect(formData).toBeInstanceOf(FormData);
    expect((formData as FormData).get('entityType')).toBe('project');
    expect((formData as FormData).get('entityId')).toBe('proj-1');
    expect((formData as FormData).get('file')).toBe(file);

    const blob = new Blob(['binary-content'], { type: 'application/octet-stream' });
    const getSpy = vi.spyOn(http, 'get').mockResolvedValueOnce({
      data: blob,
      headers: { 'content-type': 'application/octet-stream' },
    });
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createUrlMock = vi.fn().mockReturnValue('blob:mock-url');
    const revokeUrlMock = vi.fn();
    URL.createObjectURL = createUrlMock;
    URL.revokeObjectURL = revokeUrlMock;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      await attachmentsApi.download('att-http', 'data.bin');

      expect(getSpy).toHaveBeenCalledWith('/attachments/att-http/download', {
        responseType: 'blob',
      });
      expect(createUrlMock).toHaveBeenCalledWith(blob);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeUrlMock).toHaveBeenCalledWith('blob:mock-url');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
