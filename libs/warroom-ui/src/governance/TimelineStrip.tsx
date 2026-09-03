// TimelineStrip — the investigation timeline INSIDE the main window
// (Main-Context Governance, feature 20260903-101046, US5 / FR-022–FR-024).
//
// A compact horizontal strip: the declaration, each lifecycle stage, and every
// main-context transition (entered / removed / restored / rejected / withdrawn)
// in seq order, with elapsed time since the declaration. Selecting a point
// hands its item ref back to the widget, which opens that item's history.
//
// Pure over the projection it is given — no hook, no fetch — so a 40-point
// strip renders the same way in the room, in a test and in a screenshot. Wide
// content scrolls INSIDE the strip (never the page), which is the one layout
// rule every artifact and widget in this codebase already keeps.
import React from 'react';

import type { ContextItemRef, GovernanceStatus, Transition, TransitionKind } from '../api/governance';

export interface TimelineStripProps {
  status: GovernanceStatus;
  transitions: Transition[];
  /** ISO of "now", injected so a render is reproducible. Defaults to the wall clock. */
  now?: string;
  selected?: ContextItemRef;
  onSelect?: (ref: ContextItemRef, transition: Transition) => void;
}

export const GLYPH: Record<TransitionKind, string> = {
  declared: '◆',
  stage: '▸',
  entered: '●',
  removed: '✕',
  restored: '↺',
  rejected: '○',
  withdrawn: '–',
};

export const TONE: Record<TransitionKind, string> = {
  declared: 'var(--t1, #222)',
  stage: 'var(--t2, #666)',
  entered: 'var(--ok, #1a7f37)',
  removed: 'var(--danger, #b42318)',
  restored: 'var(--accent, #0b6bcb)',
  rejected: 'var(--t2, #666)',
  withdrawn: 'var(--t2, #666)',
};

export function elapsedLabel(fromIso: string | undefined, nowIso: string): string {
  if (!fromIso) return '';
  const ms = Date.parse(nowIso) - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const rem = min % 60;
  if (h < 24) return rem ? `${h}h ${rem}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

function clock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function sameRef(a: ContextItemRef | undefined, b: ContextItemRef | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'finding' && b.kind === 'finding') return a.seq === b.seq;
  if (a.kind === 'proposal' && b.kind === 'proposal') return a.proposalId === b.proposalId;
  return false;
}

export function TimelineStrip({ status, transitions, now, selected, onSelect }: TimelineStripProps): React.ReactElement {
  const nowIso = now ?? new Date().toISOString();
  const ordered = [...transitions].sort((a, b) => a.seq - b.seq);
  const elapsed = elapsedLabel(status.declaredAt, nowIso);
  return (
    <div data-testid="timeline-strip" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="ds-muted" style={{ fontSize: 12, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {status.declaredAt && <span>Declared {clock(status.declaredAt)}Z</span>}
        {status.stage && <span>Stage: {status.stage}</span>}
        {elapsed && <span>Elapsed {elapsed}</span>}
        {status.lastChangeAt && <span>Main context changed {elapsedLabel(status.lastChangeAt, nowIso)} ago</span>}
      </div>
      <div
        role="list"
        aria-label="Investigation timeline"
        style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4, alignItems: 'center', whiteSpace: 'nowrap' }}
      >
        {ordered.length === 0 && <span className="ds-muted" style={{ fontSize: 12 }}>No transitions yet.</span>}
        {ordered.map((t) => {
          const selectable = Boolean(t.item && onSelect);
          const isSelected = sameRef(selected, t.item);
          const body = (
            <>
              <span aria-hidden="true" style={{ color: TONE[t.kind], marginRight: 4 }}>
                {GLYPH[t.kind]}
              </span>
              <span style={{ fontSize: 11 }}>{clock(t.at)}</span>
            </>
          );
          const style: React.CSSProperties = {
            border: `1px solid ${isSelected ? 'var(--accent, #0b6bcb)' : 'var(--bd, #ddd)'}`,
            borderRadius: 12,
            padding: '2px 8px',
            background: isSelected ? 'var(--accent-bg, #eaf2fb)' : 'transparent',
            cursor: selectable ? 'pointer' : 'default',
            font: 'inherit',
            color: 'inherit',
          };
          return selectable ? (
            <button
              key={`${t.seq}:${t.kind}`}
              type="button"
              role="listitem"
              title={t.label}
              aria-label={t.label}
              aria-pressed={isSelected}
              data-transition={t.kind}
              data-seq={t.seq}
              style={style}
              onClick={() => onSelect?.(t.item!, t)}
            >
              {body}
            </button>
          ) : (
            <span key={`${t.seq}:${t.kind}`} role="listitem" title={t.label} aria-label={t.label} data-transition={t.kind} data-seq={t.seq} style={style}>
              {body}
            </span>
          );
        })}
      </div>
    </div>
  );
}
