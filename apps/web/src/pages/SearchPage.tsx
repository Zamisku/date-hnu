import { useQuery } from '@tanstack/react-query';
import { List, Typography } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { searchApi } from '../api/search';

export function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const result = useQuery({
    queryKey: ['search', q],
    queryFn: () => searchApi.query(q),
    enabled: q.length > 0,
  });
  const data = result.data;
  const groups = data
    ? [
        { title: '人员', items: data.users.map((item) => ({ key: item.id, label: `${item.username}（${item.email}）`, to: `/messages?with=${item.id}` })) },
        { title: '项目', items: data.projects.map((item) => ({ key: item.id, label: item.name, to: `/projects/${item.id}` })) },
        { title: '任务', items: data.tasks.map((item) => ({ key: item.id, label: `${item.title} · ${item.project.name}`, to: `/projects/${item.project.id}?task=${item.id}` })) },
        { title: '公告', items: data.announcements.map((item) => ({ key: item.id, label: item.title, to: '/announcements' })) },
        { title: '办事', items: data.approvals.map((item) => ({ key: item.id, label: item.title, to: `/approvals?id=${item.id}` })) },
        { title: '汇报', items: data.reports.map((item) => ({ key: item.id, label: item.title, to: `/reports?id=${item.id}` })) },
        { title: '个人任务', items: data.personalTasks.map((item) => ({ key: item.id, label: item.title, to: '/personal-tasks' })) },
        { title: '消息', items: data.messages.map((item) => ({ key: item.conversationId + item.body, label: `${item.username}：${item.body}`, to: `/messages?id=${item.conversationId}` })) },
        { title: '文档', items: data.documents.map((item) => ({ key: item.id, label: `${item.name}（${item.githubRepo}）`, to: `/docs?project=${item.id}` })) },
      ].filter((group) => group.items.length > 0)
    : [];

  return (
    <>
      <Typography.Title level={4}>搜索{q ? `：${q}` : ''}</Typography.Title>
      {!q && <Typography.Text type="secondary">在顶栏输入关键词。</Typography.Text>}
      {result.isError && <Typography.Text type="danger">{errorMessage(result.error)}</Typography.Text>}
      {q && !result.isLoading && groups.length === 0 && <Typography.Text type="secondary">没有匹配结果。</Typography.Text>}
      {groups.map((group) => (
        <div key={group.title} style={{ marginTop: 16 }}>
          <Typography.Title level={5}>{group.title}</Typography.Title>
          <List
            size="small"
            dataSource={group.items}
            renderItem={(item) => (
              <List.Item>
                <Link to={item.to}>{item.label}</Link>
              </List.Item>
            )}
          />
        </div>
      ))}
    </>
  );
}
