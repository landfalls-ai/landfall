import React from 'react';
import type { Tone } from './Chip';

interface BadgeProps {
  tone?: Tone;
  small?: boolean;
  title?: string;
  children: React.ReactNode;
}

/** Rounded-rect (6px) badge — severity chips, delta badges, statuses. */
export function Badge({ tone = 'neutral', small, title, children }: BadgeProps): React.ReactElement {
  const classes = ['ds-badge'];
  if (tone !== 'neutral') classes.push(`ds-badge--${tone}`);
  if (small) classes.push('ds-badge--sm');
  return (
    <span className={classes.join(' ')} title={title}>
      {children}
    </span>
  );
}

/** Maps an incident severity string (e.g. "SEV-2", "sev1", "critical") to a badge tone. */
export function severityTone(severity: string): Tone {
  const s = severity.toLowerCase();
  if (s.includes('1') || s.includes('crit')) return 'danger';
  if (s.includes('2') || s.includes('high')) return 'warning';
  return 'neutral';
}
