import React from 'react';

export type ButtonVariant = 'primary' | 'outline';

interface LinkButtonProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  small?: boolean;
  onDark?: boolean;
}

/** Pixel button (hard 2px border + hard offset shadow), as an anchor. */
export function LinkButton({
  variant = 'outline',
  small = false,
  onDark = false,
  className,
  ...rest
}: LinkButtonProps): React.ReactElement {
  const classes = ['lf-btn', `lf-btn--${variant}`];
  if (small) classes.push('lf-btn--sm');
  if (onDark) classes.push('lf-btn--on-dark');
  if (className) classes.push(className);
  return <a className={classes.join(' ')} {...rest} />;
}
