import React from 'react';

export type CardRail = 'accent' | 'strong' | 'warning' | 'success' | 'danger';

interface CardProps {
  /** Left accent rail; `accent` marks agent-built cards per the design. */
  rail?: CardRail;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/** The design's card idiom: surface bg, hairline border, 14px radius. */
export function Card({ rail, className, style, children }: CardProps): React.ReactElement {
  const classes = ['ds-card'];
  if (rail) classes.push(`ds-card--rail-${rail}`);
  if (className) classes.push(className);
  return (
    <div className={classes.join(' ')} style={style}>
      {children}
    </div>
  );
}

/** Inset "well" panel: code blocks, dry-run consoles, draft text. */
export function Well({
  className,
  style,
  children,
}: {
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className={className ? `ds-well ${className}` : 'ds-well'} style={style}>
      {children}
    </div>
  );
}
