// SidePanel — feature 20260921-092354 (research R2). The design system's
// first docked panel: an `<aside>` that sits beside content (a flex sibling,
// so it pushes rather than covers), with a title row, a close control and a
// scrolling body. Escape closes. Focus management is the caller's (it knows
// which trigger to return focus to); this component only exposes `titleRef`
// so the caller can move focus to the title on open.
//
// The root carries `data-ds-layer`: the panel closes itself on Escape, so a
// Radix Modal, Drawer or Popover around it yields to it instead of closing first
// (`layers.ts`).
import React from 'react';

interface SidePanelProps {
  title: React.ReactNode;
  /** Accessible name of the region, e.g. "Widget info: 5xx rate". */
  label: string;
  onClose: () => void;
  children: React.ReactNode;
  titleRef?: React.Ref<HTMLHeadingElement>;
  className?: string;
}

export function SidePanel({ title, label, onClose, children, titleRef, className }: SidePanelProps): React.ReactElement {
  React.useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside
      className={`ds-sidepanel${className ? ` ${className}` : ''}`}
      role="complementary"
      aria-label={label}
      data-ds-layer=""
    >
      <div className="ds-sidepanel-head">
        <h2 className="ds-sidepanel-title" tabIndex={-1} ref={titleRef}>
          {title}
        </h2>
        <button type="button" className="ds-sidepanel-close" onClick={onClose} aria-label="Close panel" title="Close">
          ×
        </button>
      </div>
      <div className="ds-sidepanel-body">{children}</div>
    </aside>
  );
}
