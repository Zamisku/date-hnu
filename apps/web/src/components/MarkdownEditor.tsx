import { DeleteOutlined, EditOutlined, FileTextOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Empty, Input, Modal, Popconfirm, Radio, Select, Space, Spin, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import DOMPurify from 'dompurify';
import 'github-markdown-css/github-markdown-dark.css';
import { marked } from 'marked';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { errorMessage } from '../api/client';
import { localDocsApi, type CreateLocalDocInput, type LocalDocView, type UpdateLocalDocInput } from '../api/localDocs';
import { projectsApi, type ProjectRole } from '../api/projects';
import { useAuth } from '../store/auth';

export type MarkdownEditorMode = 'edit' | 'split' | 'preview';

export interface MarkdownEditorProps {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  minHeight?: number;
  defaultMode?: MarkdownEditorMode;
}

function renderSanitizedMarkdown(markdown: string): string {
  const rawHtml = marked.parse(markdown, { async: false, gfm: true, breaks: true });
  return DOMPurify.sanitize(rawHtml);
}

/** 通用 Markdown 编辑器与安全预览组件（marked + DOMPurify） */
export function MarkdownEditor({
  value,
  onChange,
  readOnly = false,
  placeholder = '输入 Markdown 内容...',
  minHeight = 320,
  defaultMode = 'split',
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<MarkdownEditorMode>(defaultMode);
  const sanitizedHtml = useMemo(() => renderSanitizedMarkdown(value), [value]);

  if (readOnly) {
    if (!value.trim()) {
      return <Typography.Text type="secondary">暂无正文内容</Typography.Text>;
    }
    return (
      <div
        data-testid="markdown-preview"
        className="markdown-body"
        style={{ background: 'transparent' }}
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          支持 GitHub 风格 Markdown
        </Typography.Text>
        <Radio.Group
          size="small"
          optionType="button"
          value={mode}
          onChange={(e) => setMode(e.target.value as MarkdownEditorMode)}
          options={[
            { label: '编辑', value: 'edit' },
            { label: '分栏', value: 'split' },
            { label: '预览', value: 'preview' },
          ]}
        />
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: mode === 'split' ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)',
          gap: 12,
          alignItems: 'stretch',
        }}
      >
        {mode !== 'preview' && (
          <Input.TextArea
            aria-label="Markdown 正文"
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            placeholder={placeholder}
            style={{
              minHeight,
              fontFamily: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace",
              resize: 'vertical',
            }}
            rows={14}
          />
        )}
        {mode !== 'edit' && (
          <div
            data-testid="markdown-preview"
            style={{
              minHeight,
              padding: 12,
              border: '1px solid #30363d',
              borderRadius: 6,
              background: '#010409',
              overflow: 'auto',
            }}
          >
            {value.trim() ? (
              <div
                className="markdown-body"
                style={{ background: 'transparent' }}
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />
            ) : (
              <Typography.Text type="secondary">暂无预览内容</Typography.Text>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export interface LocalDocsPanelProps {
  /** 指定项目 ID 时仅列出/创建该项目下的站内文档；省略时展示工作区及有权限访问的项目文档 */
  projectId?: string;
  /** 是否允许新建/编辑文档（默认 true；项目只读观察者或无写权限用户传 false） */
  canWrite?: boolean;
  /** 项目模式下标识当前用户是否为项目负责人（可删除项目内他人文档） */
  isProjectOwner?: boolean;
  /** 初始选中的文档 ID（如来自 URL ?doc=） */
  initialDocId?: string;
  /** 可选：文档阅读视图底部扩展槽。第二参数可忽略，兼容只接收 doc 的调用方。 */
  renderDocFooter?: (doc: LocalDocView, perms: { canEdit: boolean; canDelete: boolean }) => ReactNode;
}

type ScopeFilter = 'all' | 'workspace' | 'project';

function canEditDocument(
  doc: LocalDocView,
  opts: {
    scopedProjectId?: string;
    canWrite: boolean;
    meId?: string;
    isAdmin: boolean;
    projectRoleMap: Map<string, ProjectRole | null>;
  },
): boolean {
  if (!opts.canWrite) return false;
  if (opts.scopedProjectId) return true;
  if (!doc.projectId) {
    if (!opts.meId) return true;
    return doc.authorId === opts.meId || opts.isAdmin;
  }
  const role = opts.projectRoleMap.get(doc.projectId);
  if (role !== undefined) {
    return role === 'owner' || role === 'member';
  }
  if (!opts.meId) return true;
  return doc.authorId === opts.meId;
}

function canDeleteDocument(
  doc: LocalDocView,
  opts: {
    scopedProjectId?: string;
    canWrite: boolean;
    isProjectOwner?: boolean;
    meId?: string;
    isAdmin: boolean;
    projectRoleMap: Map<string, ProjectRole | null>;
  },
): boolean {
  if (opts.isAdmin) return true;
  if (!opts.canWrite) return false;
  if (opts.scopedProjectId) {
    if (opts.isProjectOwner) return true;
    if (!opts.meId) return true;
    return doc.authorId === opts.meId;
  }
  if (!doc.projectId) {
    if (!opts.meId) return true;
    return doc.authorId === opts.meId;
  }
  const role = opts.projectRoleMap.get(doc.projectId);
  if (role === 'owner') return true;
  if (role === 'viewer' || role === null) return false;
  if (!opts.meId) return true;
  return doc.authorId === opts.meId;
}

/** 站内 Markdown 文档管理面板（支持工作区全局模式与项目内嵌模式） */
export function LocalDocsPanel({
  projectId,
  canWrite = true,
  isProjectOwner = false,
  initialDocId,
  renderDocFooter,
}: LocalDocsPanelProps) {
  const me = useAuth((s) => s.user);
  const isAdmin = !!me?.roles.some((r) => r.code === 'admin');
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | undefined>(initialDocId);
  const [keyword, setKeyword] = useState('');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');

  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newProjectId, setNewProjectId] = useState<string>('');

  useEffect(() => {
    if (initialDocId) setSelectedId(initialDocId);
  }, [initialDocId]);

  const docsQuery = useQuery({
    queryKey: ['local-docs', projectId ?? 'all'],
    queryFn: () => localDocsApi.list(projectId),
  });

  const allDocs = useMemo(() => docsQuery.data ?? [], [docsQuery.data]);
  const hasProjectDocs = useMemo(() => allDocs.some((d) => d.projectId !== null), [allDocs]);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: projectsApi.list,
    enabled: !projectId && (createOpen || hasProjectDocs),
  });

  const projectRoleMap = useMemo(() => {
    const map = new Map<string, ProjectRole | null>();
    for (const p of projectsQuery.data ?? []) {
      map.set(p.id, p.myRole);
    }
    return map;
  }, [projectsQuery.data]);

  const writableProjects = useMemo(
    () => (projectsQuery.data ?? []).filter((p) => p.myRole === 'owner' || p.myRole === 'member'),
    [projectsQuery.data],
  );

  const filteredDocs = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return allDocs.filter((doc) => {
      if (!projectId) {
        if (scopeFilter === 'workspace' && doc.projectId !== null) return false;
        if (scopeFilter === 'project' && doc.projectId === null) return false;
      }
      if (q && !doc.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allDocs, keyword, projectId, scopeFilter]);

  const effectiveId =
    selectedId && allDocs.some((d) => d.id === selectedId)
      ? selectedId
      : initialDocId && allDocs.some((d) => d.id === initialDocId)
        ? initialDocId
        : filteredDocs[0]?.id ?? allDocs[0]?.id;

  const selectedFromList = useMemo(
    () => allDocs.find((d) => d.id === effectiveId),
    [allDocs, effectiveId],
  );

  const detailQuery = useQuery({
    queryKey: ['local-doc', effectiveId],
    queryFn: () => localDocsApi.get(effectiveId ?? ''),
    enabled: !!effectiveId,
    placeholderData: selectedFromList,
  });

  const currentDoc = detailQuery.data ?? selectedFromList;
  const isEditing = !!currentDoc && editingDocId === currentDoc.id;

  const createMut = useMutation({
    mutationFn: (input: CreateLocalDocInput) => localDocsApi.create(input),
    onSuccess: (created) => {
      message.success('文档已创建');
      setCreateOpen(false);
      setNewTitle('');
      setNewContent('');
      setNewProjectId('');
      setSelectedId(created.id);
      setEditingDocId(null);
      queryClient.setQueryData(['local-doc', created.id], created);
      void queryClient.invalidateQueries({ queryKey: ['local-docs'] });
    },
    onError: (e) => message.error(errorMessage(e, '创建文档失败')),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateLocalDocInput }) => localDocsApi.update(id, patch),
    onSuccess: (updated) => {
      message.success('文档已保存');
      setEditingDocId(null);
      queryClient.setQueryData(['local-doc', updated.id], updated);
      void queryClient.invalidateQueries({ queryKey: ['local-docs'] });
    },
    onError: (e) => message.error(errorMessage(e, '保存文档失败')),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => localDocsApi.remove(id),
    onSuccess: (_, deletedId) => {
      message.success('文档已删除');
      if (selectedId === deletedId) setSelectedId(undefined);
      if (editingDocId === deletedId) setEditingDocId(null);
      queryClient.removeQueries({ queryKey: ['local-doc', deletedId] });
      void queryClient.invalidateQueries({ queryKey: ['local-docs'] });
    },
    onError: (e) => message.error(errorMessage(e, '删除文档失败')),
  });

  const canCreate = canWrite;

  const canEditCurrent = currentDoc
    ? canEditDocument(currentDoc, {
        scopedProjectId: projectId,
        canWrite,
        meId: me?.id,
        isAdmin,
        projectRoleMap,
      })
    : false;

  const canDeleteCurrent = currentDoc
    ? canDeleteDocument(currentDoc, {
        scopedProjectId: projectId,
        canWrite,
        isProjectOwner,
        meId: me?.id,
        isAdmin,
        projectRoleMap,
      })
    : false;

  const handleStartEdit = () => {
    if (!currentDoc) return;
    setDraftTitle(currentDoc.title);
    setDraftContent(currentDoc.content);
    setEditingDocId(currentDoc.id);
  };

  const handleSaveEdit = () => {
    if (!currentDoc) return;
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      message.warning('请输入文档标题');
      return;
    }
    updateMut.mutate({
      id: currentDoc.id,
      patch: { title: trimmed, content: draftContent },
    });
  };

  const handleCreateSubmit = () => {
    const trimmed = newTitle.trim();
    if (!trimmed) {
      message.warning('请输入文档标题');
      return;
    }
    const targetProjectId = projectId ?? (newProjectId || undefined);
    createMut.mutate({
      title: trimmed,
      content: newContent,
      ...(targetProjectId ? { projectId: targetProjectId } : {}),
    });
  };

  const handleCloseCreate = () => {
    setCreateOpen(false);
    setNewTitle('');
    setNewContent('');
    setNewProjectId('');
  };

  if (docsQuery.isLoading) return <Spin />;
  if (docsQuery.isError) {
    return <Typography.Text type="danger">{errorMessage(docsQuery.error, '无法读取站内文档')}</Typography.Text>;
  }

  return (
    <>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <Card
          size="small"
          style={{ width: 320, flexShrink: 0 }}
          title={projectId ? '项目文档' : '站内文档'}
          extra={
            canCreate ? (
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
                新建文档
              </Button>
            ) : null
          }
          styles={{ body: { padding: 12 } }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            <Input
              allowClear
              size="small"
              placeholder="搜索文档标题"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {!projectId && (
              <Radio.Group
                size="small"
                optionType="button"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value as ScopeFilter)}
                options={[
                  { label: '全部', value: 'all' },
                  { label: '工作区', value: 'workspace' },
                  { label: '项目', value: 'project' },
                ]}
              />
            )}
          </div>

          {filteredDocs.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无站内文档" />
          ) : (
            <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {filteredDocs.map((doc) => {
                const active = doc.id === effectiveId;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    role="listitem"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      setSelectedId(doc.id);
                      setEditingDocId(null);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 6,
                      border: '1px solid',
                      borderColor: active ? 'rgba(255,255,255,0.24)' : 'transparent',
                      background: active ? 'rgba(255,255,255,0.08)' : 'transparent',
                      color: 'inherit',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <Typography.Text
                        strong
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <FileTextOutlined style={{ marginRight: 6 }} />
                        {doc.title}
                      </Typography.Text>
                      {!projectId && (
                        <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                          {doc.project ? doc.project.name : '工作区'}
                        </Tag>
                      )}
                    </div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {doc.author?.username ?? '未知作者'} · {dayjs(doc.updatedAt).format('YYYY-MM-DD HH:mm')}
                    </Typography.Text>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <Card
          style={{ flex: 1, minWidth: 0 }}
          title={
            !currentDoc ? (
              '选择一个文档'
            ) : isEditing ? (
              <Input
                aria-label="文档标题"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="输入文档标题"
                maxLength={200}
              />
            ) : (
              <Space wrap size={8}>
                <span>{currentDoc.title}</span>
                {!projectId && <Tag>{currentDoc.project ? currentDoc.project.name : '工作区'}</Tag>}
              </Space>
            )
          }
          extra={
            currentDoc ? (
              isEditing ? (
                <Space>
                  <Button onClick={() => setEditingDocId(null)} disabled={updateMut.isPending}>
                    取消
                  </Button>
                  <Button type="primary" icon={<SaveOutlined />} loading={updateMut.isPending} onClick={handleSaveEdit}>
                    保存
                  </Button>
                </Space>
              ) : (
                <Space wrap>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {currentDoc.author?.username ?? '未知作者'} · 更新于{' '}
                    {dayjs(currentDoc.updatedAt).format('YYYY-MM-DD HH:mm')}
                  </Typography.Text>
                  {canEditCurrent && (
                    <Button size="small" icon={<EditOutlined />} onClick={handleStartEdit}>
                      编辑
                    </Button>
                  )}
                  {canDeleteCurrent && (
                    <Popconfirm
                      title="删除这篇文档？删除后无法恢复。"
                      okText="确认"
                      cancelText="取消"
                      onConfirm={() => deleteMut.mutate(currentDoc.id)}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />} loading={deleteMut.isPending}>
                        删除
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              )
            ) : null
          }
        >
          {!currentDoc ? (
            <Empty
              description={canCreate ? '点击左侧「新建文档」开始撰写 Markdown 文档' : '暂无可查看的文档'}
            />
          ) : detailQuery.isError && !selectedFromList ? (
            <Typography.Text type="danger">{errorMessage(detailQuery.error, '无法读取文档详情')}</Typography.Text>
          ) : isEditing ? (
            <MarkdownEditor value={draftContent} onChange={setDraftContent} />
          ) : (
            <>
              <MarkdownEditor value={currentDoc.content} readOnly />
              {renderDocFooter ? (
                <div style={{ marginTop: 16 }}>
                  {renderDocFooter(currentDoc, { canEdit: canEditCurrent, canDelete: canDeleteCurrent })}
                </div>
              ) : null}
            </>
          )}
        </Card>
      </div>

      <Modal
        title={projectId ? '新建项目文档' : '新建站内文档'}
        open={createOpen}
        onCancel={handleCloseCreate}
        width={880}
        footer={
          <Space>
            <Button onClick={handleCloseCreate} disabled={createMut.isPending}>
              取消
            </Button>
            <Button type="primary" loading={createMut.isPending} onClick={handleCreateSubmit}>
              创建
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <Typography.Text style={{ display: 'block', marginBottom: 4 }}>文档标题</Typography.Text>
            <Input
              aria-label="新文档标题"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="输入文档标题"
              maxLength={200}
            />
          </div>

          {!projectId && writableProjects.length > 0 && (
            <div>
              <Typography.Text style={{ display: 'block', marginBottom: 4 }}>所属范围</Typography.Text>
              <Select
                aria-label="所属范围"
                style={{ width: '100%' }}
                value={newProjectId}
                onChange={setNewProjectId}
                options={[
                  { value: '', label: '工作区（全员可读）' },
                  ...writableProjects.map((p) => ({ value: p.id, label: `项目：${p.name}` })),
                ]}
              />
            </div>
          )}

          <div>
            <Typography.Text style={{ display: 'block', marginBottom: 4 }}>正文</Typography.Text>
            <MarkdownEditor value={newContent} onChange={setNewContent} minHeight={260} />
          </div>
        </div>
      </Modal>
    </>
  );
}
