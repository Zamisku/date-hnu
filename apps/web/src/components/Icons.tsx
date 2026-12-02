import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function Glyph({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function DotMatrixMark(props: IconProps) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" {...props}>
      <circle cx="4.5" cy="4.5" r="1.6" opacity="0.35" />
      <circle cx="10" cy="4.5" r="1.9" opacity="0.72" />
      <circle cx="15.5" cy="4.5" r="1.4" opacity="0.28" />
      <circle cx="4.5" cy="10" r="1.9" opacity="0.72" />
      <circle cx="10" cy="10" r="2.3" />
      <circle cx="15.5" cy="10" r="1.8" opacity="0.62" />
      <circle cx="4.5" cy="15.5" r="1.4" opacity="0.28" />
      <circle cx="10" cy="15.5" r="1.8" opacity="0.62" />
      <circle cx="15.5" cy="15.5" r="2" opacity="0.88" />
    </svg>
  );
}

export function ClockFocusIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.2V8l2 1.2" />
    </Glyph>
  );
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.6 8.15 7.2 9.75 10.5 6.45" />
    </Glyph>
  );
}

export function FolderKanbanIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="2.2" y="2.5" width="11.6" height="11" rx="2" />
      <path d="M6 2.5v11M2.2 6.5h11.6" />
    </Glyph>
  );
}

export function StarBountyIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M8 2.2 9.6 5.6l3.7.5-2.7 2.6.6 3.7L8 10.6l-3.2 1.8.6-3.7-2.7-2.6 3.7-.5L8 2.2Z" />
    </Glyph>
  );
}

export function DocIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M4.2 2.6h5.1L12.6 6v7.4a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 13.4V3.8a1.2 1.2 0 0 1 1.2-1.2Z" />
      <path d="M9.2 2.7V6H12.5M5.4 8.6h5.2M5.4 11h3.6" />
    </Glyph>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3 4.2A1.7 1.7 0 0 1 4.7 2.5h6.6A1.7 1.7 0 0 1 13 4.2v5.1A1.7 1.7 0 0 1 11.3 11H6.6L3.6 13.4V11H4.7A1.7 1.7 0 0 1 3 9.3V4.2Z" />
    </Glyph>
  );
}

export function MegaphoneIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3.2 6.4h2.1l6.4-2.6v8.4L5.3 9.6H3.2A1 1 0 0 1 2.2 8.6V7.4a1 1 0 0 1 1-1Z" />
      <path d="M5.3 9.6v2.2a1.2 1.2 0 0 0 1.2 1.2h.4M12.6 6.2h1.2M12.6 8h1.6M12.6 9.8h1.2" />
    </Glyph>
  );
}

export function ReportIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="3" y="2.4" width="10" height="11.2" rx="1.6" />
      <path d="M5.5 6h5M5.5 8.4h5M5.5 10.8h3.2" />
    </Glyph>
  );
}

export function ApprovalIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M5.2 2.8h5.6a1.4 1.4 0 0 1 1.4 1.4V13a1.4 1.4 0 0 1-1.4 1.4H5.2A1.4 1.4 0 0 1 3.8 13V4.2a1.4 1.4 0 0 1 1.4-1.4Z" />
      <path d="M6.1 8.15 7.35 9.4 9.9 6.8" />
    </Glyph>
  );
}

export function ContactsIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="3.2" y="2.4" width="9.6" height="11.2" rx="1.6" />
      <circle cx="8" cy="6.5" r="1.5" />
      <path d="M5.6 11.2c.4-1.3 1.3-1.9 2.4-1.9s2 .6 2.4 1.9" />
    </Glyph>
  );
}

export function UsersIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="6.1" cy="6" r="1.7" />
      <path d="M3.1 12.2c.35-1.7 1.5-2.5 3-2.5s2.65.8 3 2.5" />
      <circle cx="10.7" cy="6.3" r="1.4" />
      <path d="M10.2 9.8c.9-.2 1.7.05 2.3.7.45.5.7 1.1.8 1.7" />
    </Glyph>
  );
}

export function AuditIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3.2 3.2h6.4M3.2 6.4h4.2M3.2 9.6h3.2" />
      <circle cx="10.4" cy="10.2" r="2.3" />
      <path d="m12.1 11.9 1.7 1.7" />
    </Glyph>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="7.2" cy="7.2" r="4.6" />
      <path d="m10.8 10.8 2.9 2.9" />
    </Glyph>
  );
}

export function SidebarIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </Glyph>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 2v1.2M8 12.8V14M2 8h1.2M12.8 8H14M3.8 3.8l.9.9M11.3 11.3l.9.9M12.2 3.8l-.9.9M4.7 11.3l-.9.9" />
    </Glyph>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M12.8 9.6A5 5 0 0 1 6.4 3.2a5.2 5.2 0 1 0 6.4 6.4Z" />
    </Glyph>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </Glyph>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M8 13.2V3.4M4.2 7.1 8 3.3l3.8 3.8" />
    </Glyph>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M4 4l8 8M12 4 4 12" />
    </Glyph>
  );
}

export function GithubIcon(props: IconProps) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M8 1.4a6.6 6.6 0 0 0-2.09 12.86c.33.06.45-.14.45-.32v-1.12c-1.84.4-2.23-.79-2.23-.79-.3-.76-.73-.96-.73-.96-.6-.41.04-.4.04-.4.66.05 1.01.68 1.01.68.59 1 .1.54 1.55.72.06-.41.23-.68.42-.84-1.47-.17-3.01-.73-3.01-3.27 0-.72.26-1.31.68-1.77-.07-.17-.3-.85.06-1.77 0 0 .56-.18 1.83.68a6.3 6.3 0 0 1 3.33 0c1.27-.86 1.83-.68 1.83-.68.36.92.13 1.6.06 1.77.43.46.68 1.05.68 1.77 0 2.55-1.55 3.1-3.03 3.26.24.21.45.62.45 1.25v1.85c0 .18.12.39.46.32A6.6 6.6 0 0 0 8 1.4Z" />
    </svg>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M4.2 6.6a3.8 3.8 0 0 1 7.6 0c0 2.4.7 3.3.7 3.3H3.5s.7-.9.7-3.3Z" />
      <path d="M6.7 12.2a1.35 1.35 0 0 0 2.6 0" />
    </Glyph>
  );
}

export function LogoutIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M6.4 3.1H4.2A1.4 1.4 0 0 0 2.8 4.5v7a1.4 1.4 0 0 0 1.4 1.4h2.2" />
      <path d="M6.8 8h6.4M10.7 5.4 13.3 8l-2.6 2.6" />
    </Glyph>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="6" cy="8" r="2.5" />
      <path d="M8.3 8H13.4M11.4 8v1.8M13.2 8v1.2" />
    </Glyph>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="5.6" r="2.1" />
      <path d="M3.6 12.8c.5-2.2 2.2-3.3 4.4-3.3s3.9 1.1 4.4 3.3" />
    </Glyph>
  );
}
