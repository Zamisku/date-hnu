import {
  DeleteOutlined,
  DownloadOutlined,
  PaperClipOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Popconfirm, Space, Spin, Typography, message, theme } from 'antd';
import dayjs from 'dayjs';
import { useRef, useState, type ChangeEvent } from 'react';
import {
  MAX_ATTACHMENT_SIZE,
  attachmentsApi,
  type AttachmentEntityType,
  type AttachmentView,
} from '../api/attachments';
import { errorMessage } from '../api/client';
import { useAuth } from '../store/auth';

export interface AttachmentPanelProps {
  entityType: AttachmentEntityType;
  entityId: string;
  canUpload?: boolean;
  canDelete?: (att: AttachmentView) => boolean;
  title?: string;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function AttachmentPanel({
  entityType,
  entityId,
  canUpload = true,
  canDelete,
  title = '附件',
}: AttachmentPanelProps) {
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const user = useAuth((s) => s.user);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const queryKey = ['attachments', entityType, entityId] as const;

  const list = useQuery({
    queryKey,
    queryFn: () => attachmentsApi.list(entityType, entityId),
    enabled: Boolean(entityId),
  });

  const uploadMut = useMutation({
    mutationFn: (file: File) => attachmentsApi.upload(entityType, entityId, file),
    onSuccess: () => {
      message.success('上传成功');
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => message.error(errorMessage(err, '上传失败')),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => attachmentsApi.remove(id),
    onSuccess: () => {
      message.success('已删除');
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => message.error(errorMessage(err, '删除失败')),
  });

  function isDeletable(att: AttachmentView): boolean {
    if (canDelete) return canDelete(att);
    if (!user) return false;
    return att.uploaderId === user.id || user.roles.some((role) => role.code === 'admin');
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_SIZE) {
      message.error('文件大小不能超过 20 MB');
      return;
    }
    uploadMut.mutate(file);
  }

  async function handleDownload(att: AttachmentView) {
    setDownloadingId(att.id);
    try {
      await attachmentsApi.download(att.id, att.originalName);
    } catch (err) {
      message.error(errorMessage(err, '下载失败'));
    } finally {
      setDownloadingId((current) => (current === att.id ? null : current));
    }
  }

  const items = list.data ?? [];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <Typography.Title level={5} style={{ margin: 0 }}>
          {title}
          {items.length > 0 ? `（${items.length}）` : ''}
        </Typography.Title>
        {canUpload && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              aria-label="选择附件"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <Button
              size="small"
              icon={<UploadOutlined />}
              loading={uploadMut.isPending}
              onClick={() => fileInputRef.current?.click()}
            >
              上传附件
            </Button>
          </>
        )}
      </div>

      {list.isLoading ? (
        <div style={{ padding: '12px 0', textAlign: 'center' }}>
          <Spin size="small" />
        </div>
      ) : list.isError ? (
        <Typography.Text type="danger">加载附件失败</Typography.Text>
      ) : items.length === 0 ? (
        <Typography.Text type="secondary">暂无附件</Typography.Text>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((att) => (
            <div
              key={att.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '8px 10px',
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    minWidth: 0,
                  }}
                >
                  <PaperClipOutlined style={{ color: token.colorTextSecondary, flexShrink: 0 }} />
                  <Typography.Text
                    strong
                    title={att.originalName}
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {att.originalName}
                  </Typography.Text>
                </div>
                <Space size={8} wrap style={{ marginTop: 2 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {formatFileSize(att.size)}
                  </Typography.Text>
                  {att.uploader?.username && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {att.uploader.username}
                    </Typography.Text>
                  )}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {dayjs(att.createdAt).format('YYYY-MM-DD HH:mm')}
                  </Typography.Text>
                </Space>
              </div>
              <Space size={0} style={{ flexShrink: 0 }}>
                <Button
                  type="link"
                  size="small"
                  icon={<DownloadOutlined />}
                  loading={downloadingId === att.id}
                  onClick={() => void handleDownload(att)}
                >
                  下载
                </Button>
                {isDeletable(att) && (
                  <Popconfirm
                    title="确认删除该附件？"
                    okText="确认"
                    cancelText="取消"
                    onConfirm={() => deleteMut.mutate(att.id)}
                  >
                    <Button
                      type="link"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      loading={deleteMut.isPending && deleteMut.variables === att.id}
                    >
                      删除
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
