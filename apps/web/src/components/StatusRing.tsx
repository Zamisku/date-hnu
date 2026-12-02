import type { MouseEvent } from 'react';

export type TaskRingStatus = 'todo' | 'doing' | 'review' | 'done' | 'closed';

const STATUS_NAME: Record<TaskRingStatus, string> = {
  todo: '待办',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  closed: '已关闭',
};

export interface StatusRingProps {
  status: TaskRingStatus;
  overdue?: boolean;
  disabled?: boolean;
  size?: number;
  title?: string;
  ariaLabel?: string;
  onClick?: (event: MouseEvent) => void;
}

export function StatusRing({
  status,
  overdue = false,
  disabled = false,
  size = 17,
  title,
  ariaLabel,
  onClick,
}: StatusRingProps) {
  const label = ariaLabel ?? title ?? STATUS_NAME[status];
  const interactive = typeof onClick === 'function';
  const mark = <RingGlyph status={status} overdue={overdue} size={size} />;

  if (!interactive) {
    return (
      <span className="status-ring" title={title} role="img" aria-label={label} data-status={status}>
        {mark}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="status-ring"
      title={title}
      aria-label={label}
      data-status={status}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
    >
      {mark}
    </button>
  );
}

function RingGlyph({ status, overdue, size }: { status: TaskRingStatus; overdue: boolean; size: number }) {
  const danger = 'var(--sig-danger)';
  const ink = overdue ? danger : 'var(--ink-1)';
  const idle = overdue ? danger : 'var(--ink-3)';

  if (status === 'done') {
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="var(--sig-ok)" />
        <path d="M5.8 9.2 8 11.4 12.4 6.8" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (status === 'doing') {
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke={ink} strokeWidth="1.5" />
        <path d="M9 4.5A4.5 4.5 0 0 1 13.5 9H9V4.5Z" fill={ink} />
      </svg>
    );
  }

  if (status === 'review') {
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="var(--sig-warn)" strokeWidth="1.5" strokeDasharray="2.8 2.2" />
        <circle cx="9" cy="9" r="2.2" fill="var(--sig-warn)" />
      </svg>
    );
  }

  if (status === 'closed') {
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="var(--ink-3)" strokeWidth="1.45" opacity="0.55" />
        <path d="M6.2 9h5.6" stroke="var(--ink-3)" strokeWidth="1.45" strokeLinecap="round" opacity="0.75" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7" stroke={idle} strokeWidth="1.45" />
    </svg>
  );
}
