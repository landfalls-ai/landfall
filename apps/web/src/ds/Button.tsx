import React from 'react';
import { handleLinkClick } from '../app/navigate';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  small?: boolean;
}

/** Pill button in the four design variants. */
export function Button({
  variant = 'outline',
  small = false,
  className,
  ...rest
}: ButtonProps): React.ReactElement {
  const classes = ['ds-btn', `ds-btn--${variant}`];
  if (small) classes.push('ds-btn--sm');
  if (className) classes.push(className);
  return <button type="button" className={classes.join(' ')} {...rest} />;
}

interface LinkButtonProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  small?: boolean;
}

/** Anchor styled as a pill button (header nav, external links). Internal
 * (relative) hrefs navigate client-side — see `app/navigate.ts` — external
 * links, modifier-clicks, and `target="_blank"` are left to the browser. */
export function LinkButton({
  variant = 'ghost',
  small = false,
  className,
  onClick,
  ...rest
}: LinkButtonProps): React.ReactElement {
  const classes = ['ds-btn', `ds-btn--${variant}`];
  if (small) classes.push('ds-btn--sm');
  if (className) classes.push(className);
  return (
    <a
      className={classes.join(' ')}
      onClick={(e) => {
        onClick?.(e);
        handleLinkClick(e, rest.href);
      }}
      {...rest}
    />
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  danger?: boolean;
}

/** 28px circular icon button (presence controls, composer send). */
export function IconButton({ danger, className, ...rest }: IconButtonProps): React.ReactElement {
  const classes = ['ds-iconbtn'];
  if (danger) classes.push('ds-iconbtn--danger');
  if (className) classes.push(className);
  return <button type="button" className={classes.join(' ')} {...rest} />;
}
