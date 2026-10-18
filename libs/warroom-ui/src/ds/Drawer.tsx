// Drawer. specs/20261018-ui-overhaul (research R1, senior review 1).
//
// A panel that slides in from the end edge for a form that belongs to the page
// behind it (a new maintenance window, a routing rule): the page stays visible,
// the drawer holds focus until it closes, and focus returns to what opened it.
// Built on Radix Dialog, which supplies the focus trap, focus return, Esc and
// outside-click dismissal and, once mounted in a browser, the `aria-labelledby`
// and `aria-describedby` links to the title and description (Radix sets them from
// a layout effect, so a string render shows the title element but not the links).
//
// Rendered IN PLACE, never through `Dialog.Portal`: the portal renders nothing
// under `react-dom/server`, which is how every test in this repo renders, so an
// `open` drawer could not be asserted. The drawer and its scrim are
// `position: fixed`, so an `overflow: hidden` ancestor does not clip them. The
// scrim is a plain element rather than `Dialog.Overlay`, because that mounts
// `react-remove-scroll`, which reads `document` while rendering and throws under
// the repo's Jest window polyfill (no `document`); a click on it is a pointer-down
// outside the content, which Radix reports as a dismissal.
//
// Sizes: sm 420, md 520, lg 720 px. Under 720 px of viewport the drawer is a
// full-screen sheet. The footer is sticky and holds Cancel and one primary.
//
// Focus: a drawer opens with focus on its TITLE (`tabIndex={-1}`), not on the
// first tabbable element. That element is the close button at the top, so Radix's
// default would announce "Close, button" before anything else and make the first
// Enter close the drawer just opened. Focusing the title reads the dialog's name
// once, and Tab then goes to the first control in the body.
//
// Esc: `escapeThisLayer` (see `layers.ts`). A hand-rolled layer inside the drawer (a Menu,
// a marked popover) gets the key first and the drawer yields; otherwise the drawer closes and
// stops the key, so a hand-rolled layer around it stays open.
import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { escapeThisLayer } from './layers';
import { useReturnFocus } from './returnFocus';

export type DrawerSize = 'sm' | 'md' | 'lg';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The drawer's heading and its accessible name. */
  title: string;
  /** One line under the title, announced with the dialog. */
  description?: string;
  size?: DrawerSize;
  /** Cancel and one primary action. Sticks to the bottom edge. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Radix's `onOpenAutoFocus`: keep it from focusing the first tabbable element (the
 * close button) and focus the title instead.
 */
export function focusTitleInstead(event: Event, title: { focus: () => void } | null): void {
  event.preventDefault();
  title?.focus();
}

export function Drawer({ open, onOpenChange, title, description, size = 'md', footer, children }: DrawerProps): React.ReactElement {
  const returnFocus = useReturnFocus(open);
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {/* Radix's modal layer disables pointer events on <body>; the scrim must still take the click. */}
      {open && <div className="ds-drawer-overlay" style={{ pointerEvents: 'auto' }} />}
      <Dialog.Content
        className={`ds-drawer ds-drawer--${size}`}
        onOpenAutoFocus={(e) => focusTitleInstead(e, titleRef.current)}
        onCloseAutoFocus={returnFocus}
        ref={contentRef}
        onEscapeKeyDown={(e) => escapeThisLayer(e, contentRef.current)}
      >
        <div className="ds-drawer-head">
          <div className="ds-drawer-heading">
            <Dialog.Title className="ds-drawer-title" tabIndex={-1} ref={titleRef}>
              {title}
            </Dialog.Title>
            {description && <Dialog.Description className="ds-drawer-desc">{description}</Dialog.Description>}
          </div>
          <Dialog.Close asChild>
            <button type="button" className="ds-drawer-close" aria-label="Close">
              ×
            </button>
          </Dialog.Close>
        </div>
        <div className="ds-drawer-body">{children}</div>
        {footer && <div className="ds-drawer-footer">{footer}</div>}
      </Dialog.Content>
    </Dialog.Root>
  );
}
