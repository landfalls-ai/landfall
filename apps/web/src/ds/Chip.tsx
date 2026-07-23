import React from 'react';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

interface ChipProps {
  tone?: Tone;
  dashed?: boolean;
  onClick?: () => void;
  title?: string;
  children: React.ReactNode;
}

/** Pill chip; renders as a button when clickable. */
export function Chip({ tone = 'neutral', dashed, onClick, title, children }: ChipProps): React.ReactElement {
  const classes = ['ds-chip'];
  if (tone !== 'neutral') classes.push(`ds-chip--${tone}`);
  if (dashed) classes.push('ds-chip--dashed');
  if (onClick) {
    return (
      <button type="button" className={classes.join(' ')} onClick={onClick} title={title}>
        {children}
      </button>
    );
  }
  return (
    <span className={classes.join(' ')} title={title}>
      {children}
    </span>
  );
}
