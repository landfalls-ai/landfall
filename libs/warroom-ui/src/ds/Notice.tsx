// Notice, specs/20261018-ui-overhaul (T024, contracts/ui-components.md). An
// icon and one line, for text that must stay visible: a consequence, a
// nothing-was-sent state, a warning before a destructive step. Not for help
// text (that is an InfoTip) and not for field errors (that is Field's error).
// Roles: `status` for info and warning, `alert` for danger.
import React from 'react';

export type NoticeTone = 'info' | 'warning' | 'danger';

export interface NoticeProps {
  tone: NoticeTone;
  children: React.ReactNode;
}

function NoticeIcon({ tone }: { tone: NoticeTone }): React.ReactElement {
  const common = {
    className: 'ds-notice-icon',
    width: 16,
    height: 16,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };
  if (tone === 'info') {
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="6.25" />
        <path d="M8 7.25v3.5" />
        <path d="M8 5.1v.01" />
      </svg>
    );
  }
  if (tone === 'warning') {
    return (
      <svg {...common}>
        <path d="M8 2.2 14.2 13H1.8L8 2.2Z" />
        <path d="M8 6.4v3" />
        <path d="M8 11.3v.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.9v3.7" />
      <path d="M8 10.9v.01" />
    </svg>
  );
}

export function Notice({ tone, children }: NoticeProps): React.ReactElement {
  return (
    <div className={`ds-notice ds-notice--${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <NoticeIcon tone={tone} />
      <div className="ds-notice-text">{children}</div>
    </div>
  );
}
