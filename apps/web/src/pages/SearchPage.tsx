import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { searchApi, type SearchResult } from '../api/search';
import { SearchIcon } from '../components/Icons';
import { PageShell } from '../components/PageShell';
import { StatusPill, type StatusPillTone } from '../components/StatusPill';
import styles from './SearchPage.module.css';

type Category = 'all' | keyof SearchResult;

const TABS: Array<{ key: Category; label: string; tone: StatusPillTone }> = [
  { key: 'all', label: '全部', tone: 'neutral' },
  { key: 'projects', label: '项目', tone: 'info' },
  { key: 'tasks', label: '任务', tone: 'ok' },
  { key: 'documents', label: '文档', tone: 'neutral' },
  { key: 'announcements', label: '公告', tone: 'warn' },
  { key: 'users', label: '人员', tone: 'info' },
  { key: 'approvals', label: '办事', tone: 'warn' },
  { key: 'reports', label: '汇报', tone: 'ok' },
  { key: 'personalTasks', label: '个人任务', tone: 'neutral' },
  { key: 'messages', label: '消息', tone: 'info' },
];

interface Hit {
  key: string;
  label: string;
  to: string;
}

function hitsFor(data: SearchResult): Record<Exclude<Category, 'all'>, Hit[]> {
  return {
    users: data.users.map((item) => ({
      key: item.id,
      label: `${item.username}（${item.email}）`,
      to: `/messages?with=${item.id}`,
    })),
    projects: data.projects.map((item) => ({ key: item.id, label: item.name, to: `/projects/${item.id}` })),
    tasks: data.tasks.map((item) => ({
      key: item.id,
      label: `${item.title} · ${item.project.name}`,
      to: `/projects/${item.project.id}?task=${item.id}`,
    })),
    announcements: data.announcements.map((item) => ({ key: item.id, label: item.title, to: '/announcements' })),
    approvals: data.approvals.map((item) => ({ key: item.id, label: item.title, to: `/approvals?id=${item.id}` })),
    reports: data.reports.map((item) => ({ key: item.id, label: item.title, to: `/reports?id=${item.id}` })),
    personalTasks: data.personalTasks.map((item) => ({ key: item.id, label: item.title, to: '/personal-tasks' })),
    messages: data.messages.map((item, index) => ({
      key: `${item.conversationId}-${index}`,
      label: `${item.username}：${item.body}`,
      to: `/messages?id=${item.conversationId}`,
    })),
    documents: data.documents.map((item) => ({
      key: item.id,
      label: `${item.name}（${item.githubRepo}）`,
      to: `/docs?project=${item.id}`,
    })),
  };
}

function highlight(text: string, query: string): ReactNode {
  const needle = query.trim();
  if (!needle) return text;
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className={styles.mark}>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  );
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const [draft, setDraft] = useState(q);
  const [category, setCategory] = useState<Category>('all');

  useEffect(() => {
    setDraft((current) => (current.trim() === q ? current : q));
  }, [q]);

  const result = useQuery({
    queryKey: ['search', q],
    queryFn: () => searchApi.query(q),
    enabled: q.length > 0,
  });
  const grouped = result.data ? hitsFor(result.data) : null;
  const visibleTabs = TABS.filter((tab) => tab.key === 'all' || (grouped?.[tab.key].length ?? 0) > 0);
  const active = visibleTabs.some((tab) => tab.key === category) ? category : 'all';

  function commit(next: string) {
    setDraft(next);
    const trimmed = next.trim();
    const following = new URLSearchParams(params);
    if (trimmed) following.set('q', trimmed);
    else following.delete('q');
    setParams(following, { replace: true });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    commit(draft.trim());
  }

  return (
    <PageShell maxWidth={860} title="搜索" subtitle={q ? `「${q}」的匹配` : '查找人员、项目、任务、文档与公告'}>
      <form className={`omni-shell ${styles.omni}`} onSubmit={onSubmit}>
        <SearchIcon />
        <input
          className={styles.input}
          value={draft}
          placeholder="搜索项目、任务、文档、公告、人员…"
          aria-label="搜索"
          autoComplete="off"
          onChange={(event) => commit(event.target.value)}
        />
      </form>

      {!q ? <p className={styles.empty}>输入关键词开始搜索。</p> : null}
      {q && result.isLoading ? <p className={styles.empty}>正在搜索…</p> : null}
      {result.isError ? <p className={styles.error}>{errorMessage(result.error)}</p> : null}

      {q && grouped ? (
        <>
          <div className={styles.tabs} role="tablist" aria-label="搜索分类">
            {visibleTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                className="u-tab"
                aria-selected={active === tab.key}
                onClick={() => setCategory(tab.key)}
              >
                {tab.label}
                {tab.key !== 'all' ? <span className="tabular-nums"> {grouped[tab.key].length}</span> : null}
              </button>
            ))}
          </div>
          {active === 'all' && visibleTabs.length === 1 ? <p className={styles.empty}>没有匹配结果。</p> : null}
          {(active === 'all' ? TABS.filter((tab) => tab.key !== 'all') : TABS.filter((tab) => tab.key === active)).map((tab) => {
            if (tab.key === 'all') return null;
            const items = grouped[tab.key];
            if (items.length === 0) {
              return active === 'all' ? null : (
                <p key={tab.key} className={styles.empty}>
                  没有匹配结果。
                </p>
              );
            }
            return (
              <section key={tab.key} className={styles.group}>
                {active === 'all' ? <h2 className={styles.groupTitle}>{tab.label}</h2> : null}
                {items.map((item) => (
                  <Link key={item.key} className={`calm-row ${styles.hit}`} to={item.to}>
                    <StatusPill tone={tab.tone}>{tab.label}</StatusPill>
                    <span className={styles.label}>{highlight(item.label, q)}</span>
                  </Link>
                ))}
              </section>
            );
          })}
        </>
      ) : null}
    </PageShell>
  );
}
