// Buttons. specs/20261018-ui-overhaul (research R1, senior review 3): all three
// components forward their ref, because a Radix `Trigger asChild` anchors its
// popup on the ref of the element it is given. A plain function component drops
// that ref, so the popup would position at the corner of the viewport. The
// props are unchanged except that `IconButton` now requires a `label`.
import React from 'react';
import { handleLinkClick } from '../navigation';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  small?: boolean;
}

/** Pill button in the four design variants. */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'outline', small = false, className, ...rest },
  ref,
) {
  const classes = ['ds-btn', `ds-btn--${variant}`];
  if (small) classes.push('ds-btn--sm');
  if (className) classes.push(className);
  return <button ref={ref} type="button" className={classes.join(' ')} {...rest} />;
});

interface LinkButtonProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  small?: boolean;
}

/** Anchor styled as a pill button (header nav, external links). Internal
 * (relative) hrefs navigate client-side — see `app/navigate.ts` — external
 * links, modifier-clicks, and `target="_blank"` are left to the browser. */
export const LinkButton = React.forwardRef<HTMLAnchorElement, LinkButtonProps>(function LinkButton(
  { variant = 'ghost', small = false, className, onClick, ...rest },
  ref,
) {
  const classes = ['ds-btn', `ds-btn--${variant}`];
  if (small) classes.push('ds-btn--sm');
  if (className) classes.push(className);
  return (
    <a
      ref={ref}
      className={classes.join(' ')}
      onClick={(e) => {
        onClick?.(e);
        handleLinkClick(e, rest.href);
      }}
      {...rest}
    />
  );
});

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  danger?: boolean;
  /** What the button does, in a few words ("Refresh now"). It is the button's
   * accessible name and the text of its tooltip, so a native `title` is not
   * accepted (it would show a second tooltip on top of ours). */
  label: string;
}

/** 28px circular icon button (presence controls, composer send). */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { danger, className, label, ...rest },
  ref,
) {
  const classes = ['ds-iconbtn'];
  if (danger) classes.push('ds-iconbtn--danger');
  if (className) classes.push(className);
  return (
    <Tooltip content={label}>
      <button ref={ref} type="button" aria-label={label} className={classes.join(' ')} {...rest} />
    </Tooltip>
  );
});
