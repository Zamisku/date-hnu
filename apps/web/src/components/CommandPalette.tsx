import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { SearchResult } from '../api/search';
import { searchApi } from '../api/search';
import { hasPermission, useAuth } from '../store/auth';
import { useAppearance } from '../store/appearance';
import { SearchIcon } from './Icons';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

interface PaletteEntry {
  id: string;
  group: string;
  label: string;
  hint: string;
  run: () => void;
}

const SEARCH_DEBOUNCE_MS = 220;

function useDebounced(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const themeMode = useAppearance((s) => s.themeMode);
  const toggleTheme = useAppearance((s) => s.toggleTheme);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const trimmed = query.trim();
  const debounced = useDebounced(trimmed, SEARCH_DEBOUNCE_MS);

  const live = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => searchApi.query(debounced),
    enabled: open && debounced.length >= 1,
  });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [trimmed]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const entries = useMemo(() => {
    const go = (to: string) => {
      onClose();
      navigate(to);
    };
    const allowed = (code: string) => hasPermission(user, code);
    const needle = trimmed.toLowerCase();
    const matches = (label: string) => !needle || label.toLowerCase().includes(needle);

    const navigation: PaletteEntry[] = [
      { id: 'nav-workbench', group: '导航', label: '工作台', hint: '页面', run: () => go('/') },
      { id: 'nav-personal', group: '导航', label: '个人任务', hint: '页面', run: () => go('/personal-tasks') },
      { id: 'nav-projects', group: '导航', label: '项目', hint: '页面', run: () => go('/projects') },
      { id: 'nav-bounties', group: '导航', label: '项目悬赏', hint: '页面', run: () => go('/bounties') },
      { id: 'nav-docs', group: '导航', label: '文档', hint: '页面', run: () => go('/docs') },
      { id: 'nav-messages', group: '导航', label: '消息', hint: '页面', run: () => go('/messages') },
      { id: 'nav-announcements', group: '导航', label: '公告', hint: '页面', run: () => go('/announcements') },
      ...(allowed('report.submit')
        ? [{ id: 'nav-reports', group: '导航', label: '汇报', hint: '页面', run: () => go('/reports') }]
        : []),
      ...(allowed('approval.submit')
        ? [{ id: 'nav-approvals', group: '导航', label: '办事', hint: '页面', run: () => go('/approvals') }]
        : []),
      { id: 'nav-directory', group: '导航', label: '通讯录', hint: '页面', run: () => go('/directory') },
      ...(allowed('user.manage')
        ? [{ id: 'nav-users', group: '导航', label: '用户管理', hint: '页面', run: () => go('/admin/users') }]
        : []),
      ...(allowed('audit.view')
        ? [{ id: 'nav-audit', group: '导航', label: '操作日志', hint: '页面', run: () => go('/admin/audit') }]
        : []),
    ];

    const actions: PaletteEntry[] = [
      { id: 'act-task', group: '快捷', label: '新建任务', hint: '操作', run: () => go('/personal-tasks?create=1') },
      ...(allowed('project.create')
        ? [{ id: 'act-project', group: '快捷', label: '新建项目', hint: '操作', run: () => go('/projects?create=1') }]
        : []),
      ...(allowed('report.submit')
        ? [{ id: 'act-report', group: '快捷', label: '写汇报', hint: '操作', run: () => go('/reports?create=1') }]
        : []),
      {
        id: 'act-theme',
        group: '快捷',
        label: '切换浅色/暗色主题',
        hint: themeMode === 'dark' ? '当前暗色' : '当前浅色',
        run: () => {
          toggleTheme();
          onClose();
        },
      },
    ];

    const list: PaletteEntry[] = [];
    if (trimmed.length >= 1) {
      list.push({
        id: 'search-all',
        group: '搜索',
        label: `搜索「${trimmed}」`,
        hint: '全部结果',
        run: () => go(`/search?q=${encodeURIComponent(trimmed)}`),
      });
    }
    list.push(...navigation.filter((item) => matches(item.label)));
    list.push(...actions.filter((item) => matches(item.label)));
    if (trimmed.length >= 1 && debounced === trimmed && live.data) {
      list.push(...liveEntries(live.data, go));
    }
    return list;
  }, [debounced, live.data, navigate, onClose, themeMode, toggleTheme, trimmed, user]);

  const current = entries.length === 0 ? 0 : Math.min(active, entries.length - 1);

  useEffect(() => {
    if (!open) return;
    const node = document.getElementById(`cmd-opt-${entries[current]?.id}`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [current, entries, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((index) => Math.min(entries.length - 1, index + 1));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => Math.max(0, index - 1));
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const selected = entries[current];
        if (selected) {
          selected.run();
          return;
        }
        if (trimmed.length >= 1) {
          onClose();
          navigate(`/search?q=${encodeURIComponent(trimmed)}`);
        }
        return;
      }
      if (event.key === 'Tab') {
        const root = panelRef.current;
        if (!root) return;
        const focusable = Array.from(
          root.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])'),
        ).filter((node) => !node.hasAttribute('disabled'));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const activeNode = document.activeElement;
        if (event.shiftKey && (activeNode === first || !root.contains(activeNode))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && activeNode === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, entries, navigate, onClose, open, trimmed]);

  if (!open) return null;

  const searching = trimmed.length >= 1 && (debounced !== trimmed || (live.isFetching && !live.data));
  const groups = groupEntries(entries);

  return createPortal(
    <div
      className="cmd-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="cmd-panel"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
      >
        <div className="cmd-search">
          <SearchIcon width="15" height="15" />
          <input
            ref={inputRef}
            className="cmd-input"
            role="combobox"
            aria-expanded={open}
            aria-controls="cmd-list"
            aria-autocomplete="list"
            aria-activedescendant={entries[current] ? `cmd-opt-${entries[current].id}` : undefined}
            placeholder="搜索页面、项目、任务、人员或切换外观…"
            value={query}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd className="cmd-kbd">ESC</kbd>
        </div>
        <div className="cmd-list" id="cmd-list" role="listbox" aria-label="命令结果">
          {groups.map((group) => (
            <div key={group.title}>
              <div className="cmd-group">{group.title}</div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  id={`cmd-opt-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={item.index === current}
                  className={item.index === current ? 'cmd-item is-active' : 'cmd-item'}
                  onMouseEnter={() => setActive(item.index)}
                  onClick={() => item.run()}
                >
                  <span className="cmd-item-label">{item.label}</span>
                  <span className="cmd-hint">{item.hint}</span>
                </button>
              ))}
            </div>
          ))}
          {searching ? <div className="cmd-empty">正在搜索…</div> : null}
          {live.isError && trimmed.length >= 1 ? <div className="cmd-empty">搜索暂时不可用，回车可打开搜索页</div> : null}
          {entries.length === 0 ? <div className="cmd-empty">无匹配结果</div> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function groupEntries(entries: PaletteEntry[]) {
  const groups: { title: string; items: (PaletteEntry & { index: number })[] }[] = [];
  entries.forEach((entry, index) => {
    const last = groups[groups.length - 1];
    const item = { ...entry, index };
    if (!last || last.title !== entry.group) groups.push({ title: entry.group, items: [item] });
    else last.items.push(item);
  });
  return groups;
}

function liveEntries(data: SearchResult, go: (to: string) => void): PaletteEntry[] {
  const items: PaletteEntry[] = [];
  for (const person of data.users) {
    items.push({
      id: `user-${person.id}`,
      group: '人员',
      label: `${person.username}（${person.email}）`,
      hint: '人员',
      run: () => go(`/messages?with=${person.id}`),
    });
  }
  for (const project of data.projects) {
    items.push({
      id: `project-${project.id}`,
      group: '项目',
      label: project.name,
      hint: '项目',
      run: () => go(`/projects/${project.id}`),
    });
  }
  for (const task of data.tasks) {
    items.push({
      id: `task-${task.id}`,
      group: '任务',
      label: `${task.title} · ${task.project.name}`,
      hint: '任务',
      run: () => go(`/projects/${task.project.id}?task=${task.id}`),
    });
  }
  for (const item of data.announcements) {
    items.push({
      id: `announcement-${item.id}`,
      group: '公告',
      label: item.title,
      hint: '公告',
      run: () => go('/announcements'),
    });
  }
  for (const item of data.approvals) {
    items.push({
      id: `approval-${item.id}`,
      group: '办事',
      label: item.title,
      hint: '办事',
      run: () => go(`/approvals?id=${item.id}`),
    });
  }
  for (const item of data.reports) {
    items.push({
      id: `report-${item.id}`,
      group: '汇报',
      label: item.title,
      hint: '汇报',
      run: () => go(`/reports?id=${item.id}`),
    });
  }
  for (const item of data.personalTasks) {
    items.push({
      id: `personal-${item.id}`,
      group: '个人任务',
      label: item.title,
      hint: '个人任务',
      run: () => go('/personal-tasks'),
    });
  }
  data.messages.forEach((item, index) => {
    items.push({
      id: `message-${item.conversationId}-${index}`,
      group: '消息',
      label: `${item.username}：${item.body}`,
      hint: '消息',
      run: () => go(`/messages?id=${item.conversationId}`),
    });
  });
  for (const item of data.documents) {
    items.push({
      id: `document-${item.id}`,
      group: '文档',
      label: `${item.name}（${item.githubRepo}）`,
      hint: '文档',
      run: () => go(`/docs?project=${item.id}`),
    });
  }
  return items;
}
