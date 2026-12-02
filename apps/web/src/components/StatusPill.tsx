import type { ReactNode } from 'react';

export type StatusPillTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger';

const TONE: Record<StatusPillTone, { fg: string; bg: string; dot: string }> = {
  neutral: { fg: 'var(--ink-2)', bg: 'var(--bg-tinted)', dot: 'var(--ink-3)' },
  info: { fg: 'var(--sig-info)', bg: 'var(--sig-info-bg)', dot: 'var(--sig-info)' },
  ok: { fg: 'var(--sig-ok)', bg: 'var(--sig-ok-bg)', dot: 'var(--sig-ok)' },
  warn: { fg: 'var(--sig-warn)', bg: 'var(--sig-warn-bg)', dot: 'var(--sig-warn)' },
  danger: { fg: 'var(--sig-danger)', bg: 'var(--sig-danger-bg)', dot: 'var(--sig-danger)' },
};

export interface StatusPillProps {
  tone?: StatusPillTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}

export function StatusPill({ tone = 'neutral', dot = false, children, className }: StatusPillProps) {
  const colors = TONE[tone];
  const classes = className ? `status-pill ${className}` : 'status-pill';
  return (
    <span className={classes} style={{ color: colors.fg, background: colors.bg }}>
      {dot ? <span className="status-pill-dot" style={{ background: colors.dot }} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
