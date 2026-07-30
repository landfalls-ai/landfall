import React from 'react';

interface CardProps {
  raised?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** The brand's card idiom: 2px hard border, square corners, optional hard shadow. */
export function Card({ raised, className, children }: CardProps): React.ReactElement {
  const classes = ['lf-card'];
  if (raised) classes.push('lf-card--raised');
  if (className) classes.push(className);
  return <div className={classes.join(' ')}>{children}</div>;
}
