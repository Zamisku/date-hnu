import { useQuery } from '@tanstack/react-query';
import { Divider, Select, Tabs, Typography } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { projectsApi } from '../api/projects';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { LocalDocsPanel } from '../components/MarkdownEditor';
import { PageShell } from '../components/PageShell';
import { ProjectDocs } from './ProjectDocs';

type DocsTabKey = 'local' | 'github';

export function DocsPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const projectId = params.get('project') ?? undefined;
  const docId = params.get('doc') ?? undefined;

  const activeTab: DocsTabKey =
    tabParam === 'github'
      ? 'github'
      : tabParam === 'local'
        ? 'local'
        : projectId
          ? 'github'
          : 'local';

  const projects = useQuery({
    queryKey: ['doc-projects'],
    queryFn: projectsApi.docProjects,
    enabled: activeTab === 'github',
  });
  const current = (projects.data ?? []).find((item) => item.id === projectId) ?? projects.data?.[0];

  const handleTabChange = (key: string) => {
    if (key === 'github') {
      setParams(projectId ? { tab: 'github', project: projectId } : { tab: 'github' });
      return;
    }
    setParams(docId ? { tab: 'local', doc: docId } : {});
  };

  return (
    <PageShell maxWidth={1180}>
      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        items={[
          {
            key: 'local',
            label: '站内文档',
            children: (
              <LocalDocsPanel
                initialDocId={docId}
                renderDocFooter={(doc, perms) => (
                  <>
                    <Divider style={{ margin: '0 0 16px' }} />
                    <AttachmentPanel
                      entityType="document"
                      entityId={doc.id}
                      canUpload={perms.canEdit}
                      canDelete={perms.canDelete ? () => true : undefined}
                    />
                  </>
                )}
              />
            ),
          },
          {
            key: 'github',
            label: 'GitHub 文档',
            children: (
              <>
                <Typography.Paragraph type="secondary">
                  文档直接读自项目关联的 GitHub 仓库，不在这里编辑。
                </Typography.Paragraph>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择项目"
                  style={{ width: 360, marginBottom: 16 }}
                  value={current?.id}
                  onChange={(id) => setParams({ project: id })}
                  options={(projects.data ?? []).map((item) => ({
                    value: item.id,
                    label: `${item.name}（${item.githubRepo}）`,
                  }))}
                />
                {current ? (
                  <ProjectDocs projectId={current.id} githubRepo={current.githubRepo} />
                ) : (
                  <Typography.Text type="secondary">还没有关联 GitHub 的项目。</Typography.Text>
                )}
              </>
            ),
          },
        ]}
      />
    </PageShell>
  );
}
