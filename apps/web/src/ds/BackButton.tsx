// Feature 031 US4 — the ONE shared back control. Always rendered top-right (its
// `.ds-backbtn` class is positioned by CSS), consistent label/shape/behavior
// across every sub-page (Postmortem / Comms / Status / canvas sub-investigation).
// Pass exactly one of `href` (full-page nav) or `onBack` (in-page handler).
import React from 'react';
import { handleLinkClick } from '../app/navigate';

interface BackButtonProps {
  href?: string;
  onBack?: () => void;
  /** Accessible + visible label (default "Back"). */
  label?: string;
}

export function BackButton({ href, onBack, label = 'Back' }: BackButtonProps): React.ReactElement {
  const content = (
    <>
      <span aria-hidden="true">←</span> {label}
    </>
  );
  if (href !== undefined) {
    return (
      <a className="ds-backbtn" href={href} aria-label={label} onClick={(e) => handleLinkClick(e, href)}>
        {content}
      </a>
    );
  }
  return (
    <button type="button" className="ds-backbtn" onClick={onBack} aria-label={label}>
      {content}
    </button>
  );
}
