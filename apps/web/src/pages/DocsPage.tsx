import { useQuery } from '@tanstack/react-query';
import { Select, Typography } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { projectsApi } from '../api/projects';
import { ProjectDocs } from './ProjectDocs';

export function DocsPage() {
  const [params, setParams] = useSearchParams();
  const projects = useQuery({ queryKey: ['doc-projects'], queryFn: projectsApi.docProjects });
  const projectId = params.get('project') ?? undefined;
  const current = (projects.data ?? []).find((item) => item.id === projectId) ?? projects.data?.[0];

  return (
    <>
      <Typography.Paragraph type="secondary">文档直接读自项目关联的 GitHub 仓库，不在这里编辑。</Typography.Paragraph>
      <Select
        showSearch
        optionFilterProp="label"
        placeholder="选择项目"
        style={{ width: 360, marginBottom: 16 }}
        value={current?.id}
        onChange={(id) => setParams({ project: id })}
        options={(projects.data ?? []).map((item) => ({ value: item.id, label: `${item.name}（${item.githubRepo}）` }))}
      />
      {current ? <ProjectDocs projectId={current.id} githubRepo={current.githubRepo} /> : <Typography.Text type="secondary">还没有关联 GitHub 的项目。</Typography.Text>}
    </>
  );
}
