// Dialog.tsx: a modal dialog for the second brain's Connect dialog and quick
// switcher (feature 20261002-second-brain-vault). The design system's `Modal`
// closes on Escape and on a click outside; this one also keeps the keyboard
// inside it, names itself for a screen reader, and gives the focus back to
// whatever opened it. It reuses the same overlay and surface classes, so it
// looks like every other dialog in the product.
import React, { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab at the last control goes to the first, Shift+Tab at the first goes to the last. Pure, for the test. */
export function trapTarget(count: number, activeIndex: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (activeIndex === -1) return shift ? count - 1 : 0;
  if (shift && activeIndex === 0) return count - 1;
  if (!shift && activeIndex === count - 1) return 0;
  return null;
}

export interface DialogProps {
  /** The id of the element inside that titles the dialog. */
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  /** A class on the surface, beside `ds-modal`. */
  className?: string;
  /** A class on the overlay, beside `ds-modal-overlay`. */
  overlayClassName?: string;
  children: React.ReactNode;
}

export function Dialog({ labelledBy, describedBy, onClose, className, overlayClassName, children }: DialogProps): React.ReactElement {
  const surface = useRef<HTMLDivElement>(null);

  // Focus moves in when the dialog opens and back to the opener when it closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = surface.current;
    if (el && !el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el;
      first.focus();
    }
    return () => {
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const el = surface.current;
    if (!el) return;
    const controls = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((c) => c.offsetParent !== null || c === document.activeElement);
    const target = trapTarget(controls.length, controls.indexOf(document.activeElement as HTMLElement), e.shiftKey);
    if (controls.length === 0) {
      e.preventDefault();
      el.focus();
    } else if (target !== null) {
      e.preventDefault();
      controls[target]!.focus();
    }
  };

  return (
    <div
      className={`ds-modal-overlay${overlayClassName ? ` ${overlayClassName}` : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={surface}
        className={`ds-modal${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
