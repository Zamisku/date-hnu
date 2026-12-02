import { useQuery } from '@tanstack/react-query';
import { Card, List, Spin, Typography } from 'antd';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { projectsApi } from '../api/projects';

/** 文档正文来自项目关联的 GitHub 仓库，本站不保存、也不能编辑。 */
export function ProjectDocs({ projectId, githubRepo }: { projectId: string; githubRepo: string }) {
  const [path, setPath] = useState<string>();
  const docs = useQuery({
    queryKey: ['project-docs', projectId, githubRepo],
    queryFn: () => projectsApi.docs(projectId),
    enabled: githubRepo.length > 0,
    staleTime: 5 * 60 * 1000,
  });
  const file = useQuery({
    queryKey: ['project-doc', projectId, path],
    queryFn: () => projectsApi.docFile(projectId, path ?? ''),
    enabled: !!path,
    staleTime: 5 * 60 * 1000,
  });

  if (!githubRepo) return <Typography.Text type="secondary">关联 GitHub 仓库后，这里列出仓库里的文档。</Typography.Text>;
  if (docs.isLoading) return <Spin />;
  if (docs.isError) return <Typography.Text type="danger">{errorMessage(docs.error, '无法读取文档列表')}</Typography.Text>;

  return (
    <div style={{ display: 'flex', alignItems: 'stretch', minHeight: 420, background: 'var(--bg-canvas)' }}>
      <List
        style={{ width: 320, flex: 'none', background: 'var(--bg-rail)', borderRight: '1px solid var(--hairline)' }}
        size="small"
        header={<Typography.Text type="secondary">{docs.data?.repo}</Typography.Text>}
        dataSource={docs.data?.files ?? []}
        locale={{ emptyText: '仓库里没有 markdown、rst 或 txt 文档' }}
        renderItem={(item) => {
          const selected = item.path === path;
          return (
            <List.Item
              className={selected ? 'doc-active' : undefined}
              style={{ cursor: 'pointer', background: selected ? 'var(--bg-active)' : undefined }}
              aria-current={selected ? 'true' : undefined}
              onClick={() => setPath(item.path)}
            >
              {item.path}
            </List.Item>
          );
        }}
      />
      <Card
        style={{ flex: 1, background: 'var(--bg-canvas)', border: 0, boxShadow: 'none' }}
        title={path ?? '选择一个文件'}
        extra={<Typography.Text type="secondary">只读，来自 GitHub</Typography.Text>}
      >
        {file.isLoading && <Spin />}
        {file.isError && <Typography.Text type="danger">{errorMessage(file.error, '无法读取文档')}</Typography.Text>}
        {file.data && <div className="markdown-body" dangerouslySetInnerHTML={{ __html: file.data.html }} />}
      </Card>
    </div>
  );
}
