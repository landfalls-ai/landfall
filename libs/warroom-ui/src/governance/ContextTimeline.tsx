// ContextTimeline — the Context tab's vertical timeline (Main-Context
// Governance, feature 20260903-101046; operator direction 2026-09-03: a real
// timeline, like a host-cities timeline: a centre line, a time bubble per
// point, cards alternating left and right).
//
// PURE OVER THE PROJECTION. `buildTimelineEntries` folds the view into one
// newest-first list: every main-context transition (entered / removed /
// restored / rejected / withdrawn), every item still WAITING (placed at the
// time it was proposed, with a pulsing bubble because it needs a vote), the
// declaration and each lifecycle stage. A card is the item's compact row
// (`ItemRow`), so the vote buttons and the chevron behave exactly as they do
// everywhere else; the timeline adds only the bubble, the caption and the
// left/right rhythm.
import React from 'react';

import { Badge } from '../ds';
import type { ContextItem, ContextItemRef, GovernanceProjection, TransitionKind } from '../api/governance';
import { ItemRow, type ItemActions } from './ItemList';
import { clockTime, refKey, relativeTime } from './format';
import { sectionOf } from './status';
import './governance.css';

export type TimelineEntryKind = TransitionKind | 'waiting';

export interface TimelineEntry {
  key: string;
  at: string;
  seq: number;
  kind: TimelineEntryKind;
  label: string;
  item?: ContextItem;
}

export type TimelineFilter = 'all' | 'waiting' | 'in-context' | 'removed' | 'not-admitted';

export const FILTER_LABEL: Record<TimelineFilter, string> = {
  all: 'All',
  waiting: 'Waiting',
  'in-context': 'In context',
  removed: 'Removed',
  'not-admitted': 'Not admitted',
};

/** Fold the view into newest-first timeline entries. */
export function buildTimelineEntries(view: Pick<GovernanceProjection, 'items' | 'transitions'>): TimelineEntry[] {
  const byKey = new Map(view.items.map((i) => [refKey(i.ref), i] as const));
  const entries: TimelineEntry[] = view.transitions.map((t) => ({
    key: `${t.kind}:${t.seq}`,
    at: t.at,
    seq: t.seq,
    kind: t.kind,
    label: t.label,
    item: t.item ? byKey.get(refKey(t.item)) : undefined,
  }));
  for (const item of view.items) {
    if (item.state !== 'waiting') continue;
    entries.push({
      key: `waiting:${refKey(item.ref)}`,
      at: item.proposedAt,
      seq: item.anchorSeq,
      kind: 'waiting',
      label: `Waiting: ${item.statement}`,
      item,
    });
  }
  return entries.sort((a, b) => b.seq - a.seq || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export function applyFilter(entries: TimelineEntry[], filter: TimelineFilter): TimelineEntry[] {
  if (filter === 'all') return entries;
  return entries.filter((e) => e.item && sectionOf(e.item) === filter);
}

const CAPTION: Record<TimelineEntryKind, string> = {
  declared: 'Incident declared',
  stage: 'Stage',
  waiting: 'Waiting for a vote',
  entered: 'Entered the main context',
  removed: 'Removed from the main context',
  restored: 'Restored to the main context',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

function bubbleClass(kind: TimelineEntryKind, selected: boolean): string {
  const tone =
    kind === 'waiting' ? 'gov-tl-bubble--waiting' : kind === 'removed' || kind === 'rejected' ? 'gov-tl-bubble--removed' : kind === 'entered' || kind === 'restored' ? 'gov-tl-bubble--entered' : kind === 'declared' || kind === 'stage' || kind === 'withdrawn' ? 'gov-tl-bubble--muted' : '';
  return ['gov-tl-bubble', tone, selected ? 'gov-tl-bubble--selected' : ''].filter(Boolean).join(' ');
}

export interface ContextTimelineProps {
  entries: TimelineEntry[];
  actions: ItemActions;
  canVote?: boolean;
  viewerHumanActorId?: string;
  now: string;
  expanded: ReadonlySet<string>;
  onToggleExpanded: (key: string) => void;
  selected?: ContextItemRef;
  onSelect?: (ref: ContextItemRef) => void;
}

export function ContextTimeline({ entries, actions, canVote = true, viewerHumanActorId, now, expanded, onToggleExpanded, selected, onSelect }: ContextTimelineProps): React.ReactElement {
  if (entries.length === 0) {
    return (
      <p className="ds-muted" data-testid="context-timeline-empty" style={{ textAlign: 'center', fontSize: 13 }}>
        Nothing has been proposed to the main context yet.
      </p>
    );
  }
  return (
    <ol className="gov-timeline" data-testid="context-timeline" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {entries.map((e, index) => {
        const side = index % 2 === 0 ? 'left' : 'right';
        const item = e.item;
        const itemKey = item ? refKey(item.ref) : undefined;
        const isSelected = Boolean(selected && item && refKey(selected) === itemKey);
        const bubble = (
          <button
            type="button"
            className={bubbleClass(e.kind, isSelected)}
            data-kind={e.kind}
            data-seq={e.seq}
            title={`${CAPTION[e.kind]} · ${relativeTime(e.at, now)}`}
            aria-label={`${clockTime(e.at)} ${CAPTION[e.kind]}`}
            onClick={() => {
              if (item) {
                onSelect?.(item.ref);
                onToggleExpanded(itemKey!);
              }
            }}
          >
            {clockTime(e.at)}
          </button>
        );
        return (
          <li key={e.key} className="gov-tl-row" data-entry={e.kind} data-side={side}>
            {bubble}
            {item ? (
              <div className={`gov-tl-card gov-tl-card--${side}`} data-item={itemKey}>
                <div className="gov-tl-cap">
                  <span>{CAPTION[e.kind]}</span>
                  <Badge small tone={e.kind === 'waiting' ? 'warning' : e.kind === 'entered' || e.kind === 'restored' ? 'success' : e.kind === 'removed' || e.kind === 'rejected' ? 'danger' : 'neutral'}>
                    {item.state}
                  </Badge>
                  <span>· {relativeTime(e.at, now)}</span>
                </div>
                <ItemRow
                  item={item}
                  section={sectionOf(item)}
                  actions={actions}
                  canVote={canVote}
                  viewerHumanActorId={viewerHumanActorId}
                  historyOpen={expanded.has(itemKey!)}
                  onToggleHistory={onToggleExpanded}
                  nowIso={now}
                />
              </div>
            ) : (
              <div className={`gov-tl-card gov-tl-card--point gov-tl-card--${side}`}>
                <span>{e.label}</span>
                <span className="ds-muted"> · {relativeTime(e.at, now)}</span>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
