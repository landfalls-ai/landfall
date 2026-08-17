// CardActions — feature 20260817-095429 (FR-015). "Expand" (the same content
// at full viewport height in the existing ds/Modal) and "Open in new tab"
// (a blob URL the card already owns) on artifact and widget cards. Spec 115
// replaced the modal viewer with inline cards and left no full-size path; a
// 10 KB report read through a 560 px frame was the first thing the Landfall
// 51 review flagged. Expand re-renders whatever the caller passes as
// `expanded` (for artifacts: the SAME sandbox="" iframe over the SAME blob URL,
// so no new trust boundary).
import React from 'react';
import { Modal } from '../../ds';

interface CardActionsProps {
  title: string;
  /** Content to show in the full-height overlay. Absent ⇒ no Expand button. */
  expanded?: () => React.ReactNode;
  /** URL to open in a new tab. Absent ⇒ no Open button. */
  openUrl?: string | null;
  /** Extra actions the caller wants in the row (pin, versions…). */
  children?: React.ReactNode;
}

export function CardActions({ title, expanded, openUrl, children }: CardActionsProps): React.ReactElement | null {
  const [open, setOpen] = React.useState(false);
  if (!expanded && !openUrl && !children) return null;
  return (
    <span className="wg-actions">
      {children}
      {openUrl && (
        <button
          type="button"
          className="wg-action"
          title="Open in a new tab"
          onClick={() => window.open(openUrl, '_blank', 'noopener,noreferrer')}
        >
          ↗ open
        </button>
      )}
      {expanded && (
        <button type="button" className="wg-action" title="Expand to full height" onClick={() => setOpen(true)}>
          ⤢ expand
        </button>
      )}
      {open && expanded && (
        <div className="wr-expand">
          <Modal title={title} onClose={() => setOpen(false)}>
            <div className="wr-expand-body">{expanded()}</div>
          </Modal>
        </div>
      )}
    </span>
  );
}
