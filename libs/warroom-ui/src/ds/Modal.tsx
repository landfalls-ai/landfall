// Modal. specs/20261018-ui-overhaul (research R1, senior review 1).
//
// A centered dialog over a scrim, rebuilt on Radix Dialog. What the old
// hand-rolled version lacked and this one has: a focus trap, focus returning to
// what opened it, a real accessible name, and Esc / outside-click dismissal that
// stacks correctly with other layers. The props are the ones it always had.
//
// Rendered IN PLACE, never through `Dialog.Portal`: the portal renders nothing
// under `react-dom/server`, which is how every test in this repo renders, and the
// open-Modal assertions in `DeclareIncidentDialog.test.tsx` and
// `AgentShareDialog.test.tsx` need the content to be in the markup. The scrim is
// `position: fixed`, so an `overflow: hidden` ancestor does not clip it.
//
// The scrim is a plain element wrapping the content, not `Dialog.Overlay`, for
// two reasons. The existing `.ds-modal-overlay` flex centring, and the CSS that
// targets `.ds-modal-overlay` / `.ds-modal`, keep working unchanged. And
// `Dialog.Overlay` mounts `react-remove-scroll`, whose scroll-bar measuring reads
// `document` while rendering, which throws under the repo's Jest window polyfill
// (no `document`). A click on the scrim is a pointer-down outside the content,
// which Radix reports as a dismissal. The cost is that the page behind can still
// scroll, exactly as it could before this rebuild.
//
// Accessible name: Radix links the dialog to its title element (`aria-labelledby`,
// set from a layout effect, so a string render shows the title but not the link).
// A string `title` names the dialog. When `title` is not a
// string (or there is none), `label` is required and names it. A `label` given
// next to a string title wins, for the rare case where the visible heading is
// shorter than the name a screen reader should hear.
//
// Description: an optional `description` (a sentence, or a few paragraphs) renders as
// Radix `Dialog.Description` under the title, so Radix links `aria-describedby` to it
// and a screen reader hears it with the name. It is a `div`, so paragraphs may sit inside.
// Use it for what the dialog says before it asks (a confirmation's consequence).
//
// Esc: `escapeThisLayer` (see `layers.ts`). A hand-rolled layer inside the Modal (a Menu,
// a marked popover) gets the key first and the Modal yields; otherwise the Modal closes and
// stops the key, so a hand-rolled layer around it stays open.
import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { escapeThisLayer } from './layers';
import { useReturnFocus } from './returnFocus';

type ModalNaming =
  | { title: string; label?: string }
  | { title?: Exclude<React.ReactNode, string>; label: string };

type ModalProps = ModalNaming & {
  onClose: () => void;
  /** What the dialog says before it asks. Announced with the dialog's name (`aria-describedby`). */
  description?: React.ReactNode;
  width?: number;
  children: React.ReactNode;
};

export function Modal({ title, label, description, onClose, width, children }: ModalProps): React.ReactElement {
  const returnFocus = useReturnFocus(true);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const hasTitle = title !== undefined && title !== null && title !== false;
  // Radix points `aria-labelledby` at the title. An explicit label replaces that.
  const labelProps = hasTitle && label !== undefined ? { 'aria-label': label, 'aria-labelledby': undefined } : {};

  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()}>
      {/* Radix's modal layer disables pointer events on <body>; the scrim must still take the click. */}
      <div className="ds-modal-overlay" style={{ pointerEvents: 'auto' }}>
        <Dialog.Content
          className="ds-modal"
          style={width ? { maxWidth: width } : undefined}
          aria-modal="true"
          onCloseAutoFocus={returnFocus}
          ref={contentRef}
          onEscapeKeyDown={(e) => escapeThisLayer(e, contentRef.current)}
          {...labelProps}
        >
          {hasTitle ? (
            <Dialog.Title asChild>
              <div className="ds-modal-title">{title}</div>
            </Dialog.Title>
          ) : (
            <Dialog.Title className="ds-modal-name">{label}</Dialog.Title>
          )}
          {description !== undefined && description !== null && description !== false && (
            <Dialog.Description asChild>
              <div className="ds-modal-desc">{description}</div>
            </Dialog.Description>
          )}
          {children}
        </Dialog.Content>
      </div>
    </Dialog.Root>
  );
}
