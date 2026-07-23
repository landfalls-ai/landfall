import React from 'react';
import type { Tone } from './Chip';

interface StatusDotProps {
  tone?: Tone;
  pulse?: boolean;
}

/** 7px status dot, optionally pulsing (LIVE indicators, presence). */
export function StatusDot({ tone = 'neutral', pulse }: StatusDotProps): React.ReactElement {
  const classes = ['ds-dot'];
  if (tone !== 'neutral') classes.push(`ds-dot--${tone}`);
  if (pulse) classes.push('ds-dot--pulse');
  return <span className={classes.join(' ')} aria-hidden="true" />;
}

/** Maps an incident lifecycle status to the design's status-dot tone. */
export function statusTone(status: string | null | undefined): Tone {
  const s = (status ?? '').toLowerCase();
  if (s === 'open' || s.includes('investigat')) return 'warning';
  if (s.includes('identif')) return 'accent';
  if (s.includes('monitor') || s.includes('resolv') || s.includes('closed')) return 'success';
  return 'neutral';
}
