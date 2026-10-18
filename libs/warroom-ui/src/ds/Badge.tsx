import React from 'react';
import { SEVERITY_TONE, severityLevel, type SeverityTone } from '../lib/severity';
import type { Tone } from './Chip';

/**
 * Chip's tones plus `muted` (specs/20261018-ui-overhaul, T026): a dimmed badge
 * for what is least urgent, SEV4 today. Chips do not take it.
 */
export type BadgeTone = Tone | 'muted';

interface BadgeProps {
  tone?: BadgeTone;
  small?: boolean;
  title?: string;
  children: React.ReactNode;
}

/** Rounded-rect (6px) badge — severity chips, delta badges, statuses. */
export function Badge({
  tone = 'neutral',
  small,
  title,
  children,
}: BadgeProps): React.ReactElement {
  const classes = ['ds-badge'];
  if (tone !== 'neutral') classes.push(`ds-badge--${tone}`);
  if (small) classes.push('ds-badge--sm');
  return (
    <span className={classes.join(' ')} title={title}>
      {children}
    </span>
  );
}

/**
 * Maps an incident severity string (e.g. "SEV-2", "sev1", "critical") to a
 * badge tone through `SEVERITY_TONE`: SEV1 danger, SEV2 warning (amber), SEV3
 * neutral, SEV4 muted. A string that names no level stays neutral.
 */
export function severityTone(severity: string): SeverityTone {
  const level = severityLevel(severity);
  return level ? SEVERITY_TONE[level] : 'neutral';
}
