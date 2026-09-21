// ContextStrip — the room's context chips (feature 20260921-101054, FR-022,
// FR-023, FR-034). What the incident has been declared to be about: a
// repository, an architecture component, a telemetry source, a time window,
// an artifact, a past incident — each a chip with the kind's mark, its
// label, who attached it, and (for a writer) a remove control that appends
// `context.detached`. Mounted twice by `RoomPanel`: at the top of the room
// under the roster, and compact above the composer.
//
// A stale chip (the component was deleted from the map, FR-024) stays,
// marked, until someone removes it. An empty strip renders nothing at all: a
// permanent "no context" line is furniture.
import React from 'react';
import { fmtTime } from '../lib/format';
import { fallbackAttachmentLabel, type AttachmentKind, type RoomAttachment } from '../lib/projections/attachments';
import './context.css';

export const ATTACHMENT_KIND_MARK: Record<AttachmentKind, string> = {
  repo: '⎇',
  component: '▣',
  source: '◉',
  window: '◷',
  artifact: '▤',
  past_incident: '↺',
};

export const ATTACHMENT_KIND_LABEL: Record<AttachmentKind, string> = {
  repo: 'Repository',
  component: 'Component',
  source: 'Source',
  window: 'Time window',
  artifact: 'Artifact',
  past_incident: 'Past incident',
};

/** The chip text: the server-enriched label, or a label built from the ref. */
export function attachmentLabel(a: Pick<RoomAttachment, 'kind' | 'ref' | 'label'>): string {
  const label = a.label.trim();
  return label || fallbackAttachmentLabel(a);
}

/** A time window reads as its bounds in local time; other kinds as their label. */
export function windowText(ref: Record<string, string>): string {
  const since = ref['since'] ? fmtTime(ref['since']) : '?';
  const until = ref['until'] ? fmtTime(ref['until']) : '?';
  return `${since} → ${until}`;
}

export interface ContextStripProps {
  attachments: readonly RoomAttachment[];
  /** FR-034: rows and chips render for everyone; the remove control only for
   * a writer. */
  readOnly?: boolean;
  /** The row above the composer: tighter, no group label. */
  compact?: boolean;
  onDetach?: (attachedSeq: number) => void;
  /** Seqs whose removal is in flight (dimmed, control disabled). */
  pendingSeqs?: ReadonlySet<number>;
}

export function ContextStrip({ attachments, readOnly = false, compact = false, onDetach, pendingSeqs }: ContextStripProps): React.ReactElement | null {
  if (attachments.length === 0) return null;
  const canRemove = !readOnly && typeof onDetach === 'function';
  return (
    <div
      className={`wr-ctxstrip${compact ? ' wr-ctxstrip--compact' : ''}`}
      role="group"
      aria-label="Incident context"
      data-testid={compact ? 'context-strip-compact' : 'context-strip'}
      data-count={attachments.length}
    >
      {!compact && <span className="wr-ctxstrip-label">Context</span>}
      {attachments.map((a) => {
        const text = a.kind === 'window' && (a.ref['since'] || a.ref['until']) && !a.label.trim() ? windowText(a.ref) : attachmentLabel(a);
        const who = a.by.displayName ?? 'someone';
        const pending = pendingSeqs?.has(a.seq) === true;
        const title = `${ATTACHMENT_KIND_LABEL[a.kind]}: ${text}${a.kind === 'window' ? ` (${windowText(a.ref)})` : ''} · attached by ${who}${a.stale ? ' · no longer in the architecture map' : ''}`;
        return (
          <span
            key={a.seq}
            className={`wr-ctxstrip-chip wr-ctxstrip-chip--${a.kind}${a.stale ? ' is-stale' : ''}${pending ? ' is-pending' : ''}`}
            data-kind={a.kind}
            data-seq={a.seq}
            title={title}
          >
            <span className="wr-ctxstrip-mark" aria-hidden="true">
              {ATTACHMENT_KIND_MARK[a.kind]}
            </span>
            <span className="wr-ctxstrip-text">{text}</span>
            {a.stale && (
              <span className="wr-ctxstrip-stale" title="This component is no longer in the architecture map; scoping falls back to the whole incident">
                stale
              </span>
            )}
            {!compact && <span className="wr-ctxstrip-by">by {who}</span>}
            {canRemove && (
              <button
                type="button"
                className="wr-ctxstrip-remove"
                aria-label={`Remove ${text}`}
                title="Remove from the incident's context"
                disabled={pending}
                onClick={() => onDetach?.(a.seq)}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}
