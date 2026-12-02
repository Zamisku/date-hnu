import type { ReactNode } from 'react';

export interface PageShellProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  extra?: ReactNode;
  maxWidth?: number | 'full';
  children: ReactNode;
  className?: string;
}

export function PageShell({
  title,
  subtitle,
  extra,
  maxWidth = 1120,
  children,
  className,
}: PageShellProps) {
  const classes = className ? `page-shell ${className}` : 'page-shell';
  const showHead = title != null || subtitle != null || extra != null;
  return (
    <section
      className={classes}
      style={{
        width: '100%',
        maxWidth: maxWidth === 'full' ? 'none' : maxWidth,
        marginInline: 'auto',
      }}
    >
      {showHead ? (
        <header className="page-shell-head">
          <div>
            {title != null ? <h1 className="page-shell-title">{title}</h1> : null}
            {subtitle != null ? <p className="page-shell-sub">{subtitle}</p> : null}
          </div>
          {extra != null ? <div className="page-shell-extra">{extra}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
