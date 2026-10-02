// PracticeSheet — the large sheet the demo catalog opens in. The design
// system's `Modal` is a small centered box with no focus handling; this one
// holds a whole catalog, so it is its own shell and does what a dialog owes
// the keyboard: it is labelled by its title, takes focus when it opens,
// keeps Tab inside, closes on Escape, and gives focus back when it closes.
// Rendered through a portal so the page header it is opened from (a sticky
// bar with its own stacking order) cannot sit on top of it.
import React from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function PracticeSheet({
  title,
  onClose,
  children,
  testId = 'practice-sheet',
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  testId?: string;
}): React.ReactElement {
  const titleId = React.useId();
  const sheetRef = React.useRef<HTMLDivElement | null>(null);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;

  React.useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const before = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus?.();
    // Escape must work even when focus has left the sheet (a click on the scrim).
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  /** Tab and Shift+Tab wrap at the sheet's edges. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && typeof document === 'undefined') {
      onClose(); // no document listener in this host (unit tests)
      return;
    }
    if (e.key !== 'Tab') return;
    const sheet = sheetRef.current;
    if (!sheet || typeof sheet.querySelectorAll !== 'function') return;
    const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    );
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === sheet)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const sheet = (
    <div
      className="pr-overlay"
      data-testid={`${testId}-overlay`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        className="pr-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        data-testid={testId}
      >
        <header className="pr-sheet-head">
          <h2 id={titleId} className="pr-sheet-title">
            {title}
          </h2>
          <button type="button" className="pr-sheet-close" onClick={onClose} data-testid={`${testId}-close`}>
            Close
          </button>
        </header>
        <div className="pr-sheet-body">{children}</div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
