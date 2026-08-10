// #1045 — a small data-source badge (e.g. "AWS", "DD") shown next to a chat
// query line or a widget's title, so it's visible at a glance which
// integration a decision/investigation/widget relies on. Presentational +
// pure, same shape as UserIcon: renders nothing when there is no source to
// show, rather than a placeholder.
import React from 'react';
import { sourceMeta } from '../lib/sourceMeta';

interface SourceBadgeProps {
  /** The signals source id (e.g. "cloudwatch") — same id agent.query's
   * `source` field and a widget's `provenance.source` already carry. */
  sourceId?: string | null;
}

export function SourceBadge({ sourceId }: SourceBadgeProps): React.ReactElement | null {
  const meta = sourceMeta(sourceId);
  if (!meta) return null;
  return (
    <span className="ds-source-badge" title={meta.label} aria-label={meta.label}>
      {meta.glyph}
    </span>
  );
}
