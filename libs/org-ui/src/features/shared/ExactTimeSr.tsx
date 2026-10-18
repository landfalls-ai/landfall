// ExactTimeSr: the exact time behind a relative one ("3 days ago"), as visually hidden text
// (specs/20261018-ui-overhaul, review-phase-5 note 9). A `title` alone is a hover tooltip: touch
// never shows it and screen readers do not read it reliably. Put this inside the same `<time>`;
// the `title` stays for the pointer. Renders nothing for a missing or unparseable time.
import React from 'react';
import { exactTime } from './relativeTime';

export function ExactTimeSr({ iso }: { iso: string | null | undefined }): React.ReactElement | null {
  const exact = exactTime(iso);
  return exact ? <span className="ds-table-sr">{`, ${exact}`}</span> : null;
}
