// Attribution — feature 20260817-095429 (FR-001). The ONE presentational way
// to name a participant on every surface. Renders `attributionLabel()`; the
// optional `role` prefix ("shared by", "raised by") and time keep the footer
// idiom the widget/artifact cards already had. Never receives an id.
import React from 'react';
import { attributionLabel, type AttributionInput } from '../../lib/attribution';

interface AttributionProps extends AttributionInput {
  /** Leading verb phrase, e.g. "shared by". */
  role?: string;
  /** Preformatted time (fmtTime output). */
  time?: string;
  /** Extra chip text after the name (e.g. "finding", "note", "query"). */
  tag?: string;
  color?: string;
  className?: string;
}

export function Attribution({ role, time, tag, color, className, ...who }: AttributionProps): React.ReactElement {
  const label = attributionLabel(who);
  return (
    <span className={`lf-attribution${className ? ` ${className}` : ''}`} data-kind={who.kind ?? undefined}>
      {role ? `${role} ` : ''}
      <b style={color ? { color } : undefined}>{label}</b>
      {tag ? <span className="lf-attribution-tag"> · {tag}</span> : null}
      {time ? <span className="lf-attribution-time"> · {time}</span> : null}
    </span>
  );
}
