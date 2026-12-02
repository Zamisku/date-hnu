import { useQuery } from '@tanstack/react-query';
import { Card, Spin, Typography } from 'antd';
import { errorMessage } from '../api/client';
import { projectsApi } from '../api/projects';

/** 按 GitHub 的规则展示仓库 README：.github/、根目录、docs/ */
export function ProjectReadme({ projectId, githubRepo }: { projectId: string; githubRepo: string }) {
  const readme = useQuery({
    queryKey: ['project-readme', projectId, githubRepo],
    queryFn: () => projectsApi.readme(projectId),
    enabled: githubRepo.length > 0,
    staleTime: 5 * 60 * 1000,
  });

  if (!githubRepo) return null;
  if (readme.isLoading) {
    return (
      <Card style={{ marginTop: 16 }}>
        <Spin />
      </Card>
    );
  }
  if (readme.isError || !readme.data) {
    return (
      <Card style={{ marginTop: 16 }}>
        <Typography.Text type="secondary">{errorMessage(readme.error, '无法生成项目介绍')}</Typography.Text>
      </Card>
    );
  }

  return (
    <Card style={{ marginTop: 16, background: 'var(--bg-canvas)', borderColor: 'var(--hairline)' }} title="项目介绍" extra={<Typography.Text type="secondary">来自 {readme.data.path}</Typography.Text>}>
      <div className="markdown-body" dangerouslySetInnerHTML={{ __html: readme.data.html }} />
    </Card>
  );
}
