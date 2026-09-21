// ContextTimeline — the Context tab's timeline (Main-Context Governance,
// feature 20260903-101046; design revision 2026-09-03, "War Room.dc.html"):
// ONE feed, newest first, on a single left rail. Every point carries a
// coloured marker for its kind (green = entered, red = removed, grey ring =
// waiting for a vote, small dot = lifecycle), item points are cards whose
// head is a button that expands the statement, the vote and the record,
// lifecycle points are one plain line. The legend above it spotlights a kind
// instead of filtering the list away, so the sequence stays readable.
//
// PURE OVER THE PROJECTION. `buildTimelineEntries` folds the view into one
// newest-first list: every main-context transition (entered / removed /
// restored / rejected / withdrawn), every item still WAITING (placed at the
// time it was proposed), the declaration and each lifecycle stage.
import React from 'react';

import { AgentMark, Badge } from '../ds';
import type { ContextItem, ContextItemRef, GovernanceProjection, TransitionKind } from '../api/governance';
import { ItemControls, ItemDetail, LEVEL_TONE, WaitingVoteButtons, isOwnClaim, viewerPosition, voteEffectText, type ItemActions } from './ItemList';
import { barText } from './ItemHistory';
import { clockTime, confidenceText, proposerLabel, refKey, relativeTime } from './format';
import { sectionOf } from './status';
import './governance.css';

/** `pinned` (feature 20260921-101054, FR-016): a chat row a member pinned to
 * the timeline — a lifecycle point built by `governance/pinned.ts`, not a
 * governance transition. */
export type TimelineEntryKind = TransitionKind | 'waiting' | 'pinned';

/** The four colours of the legend. */
export type TimelineTone = 'entered' | 'removed' | 'waiting' | 'lifecycle';

export interface TimelineEntry {
  key: string;
  at: string;
  seq: number;
  kind: TimelineEntryKind;
  label: string;
  item?: ContextItem;
}

export const TONES: readonly TimelineTone[] = ['entered', 'removed', 'waiting', 'lifecycle'];

export const TONE_LABEL: Record<TimelineTone, string> = {
  entered: 'Entered',
  removed: 'Removed',
  waiting: 'Waiting',
  lifecycle: 'Lifecycle',
};

export function toneOf(kind: TimelineEntryKind): TimelineTone {
  switch (kind) {
    case 'entered':
    case 'restored':
      return 'entered';
    case 'removed':
    case 'rejected':
      return 'removed';
    case 'waiting':
      return 'waiting';
    default:
      return 'lifecycle';
  }
}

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
  return sortTimelineEntries(entries);
}

/** Newest first, by seq then time. Exported so callers that add entries from
 * another fold (pinned rows) can merge them into the same order. */
export function sortTimelineEntries(entries: TimelineEntry[]): TimelineEntry[] {
  return entries.sort((a, b) => b.seq - a.seq || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** How many points of each colour, for the legend. */
export function countByTone(entries: TimelineEntry[]): Record<TimelineTone, number> {
  const counts: Record<TimelineTone, number> = { entered: 0, removed: 0, waiting: 0, lifecycle: 0 };
  for (const e of entries) counts[toneOf(e.kind)] += 1;
  return counts;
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
  pinned: 'Pinned to the timeline',
};

const MARK: Record<TimelineTone, string> = { entered: '✓', removed: '✕', waiting: '', lifecycle: '' };

const STATE_TONE: Record<TimelineTone, 'success' | 'danger' | 'warning' | 'neutral'> = {
  entered: 'success',
  removed: 'danger',
  waiting: 'warning',
  lifecycle: 'neutral',
};

export interface ContextTimelineProps {
  entries: TimelineEntry[];
  actions: ItemActions;
  canVote?: boolean;
  viewerHumanActorId?: string;
  /** Feature 20260904-095747 (D2): passed through to `ItemControls`, which
   * renders "Admit" on a waiting finding only when both are true. */
  viewerIsAdmin?: boolean;
  adminAdmitEnabled?: boolean;
  now: string;
  /** Entry keys (`TimelineEntry.key`) whose card is open. One item can sit
   * at several points (entered, removed, restored); each opens on its own. */
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Legend spotlight: rows of every other colour are dimmed, not removed. */
  spotlight?: TimelineTone | null;
  /** A governance action is in flight: vote buttons disable. */
  pending?: boolean;
  selected?: ContextItemRef;
  onSelect?: (ref: ContextItemRef) => void;
}

function TimelineCard({
  entry,
  item,
  tone,
  open,
  selected,
  onToggle,
  actions,
  canVote,
  viewerHumanActorId,
  viewerIsAdmin,
  adminAdmitEnabled,
  now,
  pending,
}: {
  entry: TimelineEntry;
  item: ContextItem;
  tone: TimelineTone;
  open: boolean;
  selected: boolean;
  onToggle: () => void;
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  viewerIsAdmin?: boolean;
  adminAdmitEnabled?: boolean;
  now: string;
  pending: boolean;
}): React.ReactElement {
  const [reason, setReason] = React.useState('');
  const [record, setRecord] = React.useState(false);
  const key = refKey(item.ref);
  const section = sectionOf(item);
  const proposer = item.proposer;
  const mine = section === 'waiting' ? viewerPosition(item, viewerHumanActorId) : undefined;
  const effect = section === 'waiting' ? voteEffectText(item, mine, isOwnClaim(item, viewerHumanActorId)) : null;
  return (
    <article className={`gov-tl-card${selected ? ' gov-tl-card--selected' : ''}`} data-item={key} data-expanded={open}>
      <button type="button" className="gov-tl-head" aria-expanded={open} onClick={onToggle} title={open ? 'Collapse' : 'Show the statement, the vote and the record'}>
        <span className="gov-tl-caption">{CAPTION[entry.kind]}</span>
        <Badge small tone={STATE_TONE[tone]}>{entry.kind}</Badge>
        {!open && (
          <span className="gov-tl-preview" title={item.statement}>
            {item.statement}
          </span>
        )}
        <span className="gov-tl-when">
          <span className="ds-mono">{clockTime(entry.at)}</span> · {relativeTime(entry.at, now)}
          <span className="gov-tl-chev" aria-hidden="true">
            {open ? '▴' : '▾'}
          </span>
        </span>
      </button>
      {open && (
        <div className="gov-tl-body" data-testid="row-detail">
          <p className="gov-tl-statement">{item.statement}</p>
          <div className="gov-tl-meta">
            <Badge small tone={item.kind === 'proposal' ? 'accent' : 'neutral'}>{item.kind}</Badge>
            {item.derivedLevel && (
              <Badge small tone={LEVEL_TONE[item.derivedLevel]} title="Level the admission engine derived from the evidence">
                {item.derivedLevel}
              </Badge>
            )}
            {/* Feature 20260920-132909 (US1/FR-004): this is the ONLY card
                rendering path a viewer actually sees (ContextView never
                mounts ItemList/ItemRow, only reuses ItemControls/ItemDetail
                from it) — found live, 2026-09-20, when the badge added to
                ItemRow turned out to be unreachable dead code. */}
            {item.taintedByToolError && (
              <Badge small tone="danger" title="Cites a finding or hypothesis derived from a failed tool call — cannot be admitted while this stands, regardless of corroboration">
                ⚠ tool error
              </Badge>
            )}
            <span>
              raised by {proposer.kind === 'agent' && <AgentMark />} {proposerLabel(proposer)}
            </span>
            {item.statedConfidence !== undefined && <span title="Confidence the proposer stated; not a vote, not a level">· stated {confidenceText(item.statedConfidence)}</span>}
            {item.subject && <span>· {item.subject}</span>}
            <span title={barText(item.bar)}>· {barText(item.bar)}</span>
          </div>
          <div className="gov-tl-actions">
            <span className="ds-mono ds-muted" data-testid="tally" title={barText(item.bar)}>
              {item.tally.for} for · {item.tally.against} against
            </span>
            {section === 'waiting' && (
              <WaitingVoteButtons item={item} actions={actions} canVote={canVote} reason={reason} viewerHumanActorId={viewerHumanActorId} pending={pending} />
            )}
            <ItemControls
              item={item}
              section={section}
              actions={actions}
              canVote={canVote}
              viewerHumanActorId={viewerHumanActorId}
              viewerIsAdmin={viewerIsAdmin}
              adminAdmitEnabled={adminAdmitEnabled}
              reason={reason}
              onReason={setReason}
            />
          </div>
          {effect && (
            <p className="gov-tl-vote-note" data-testid="vote-effect" role="status">
              {effect}
            </p>
          )}
          <div className="gov-tl-record">
            <button type="button" className="gov-tl-record-toggle" aria-expanded={record} onClick={() => setRecord((v) => !v)}>
              {record ? '▾' : '▸'} Positions, evidence and history
            </button>
            {record && (
              <div className="gov-tl-record-body">
                <ItemDetail item={item} />
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function ContextTimeline({
  entries,
  actions,
  canVote = true,
  viewerHumanActorId,
  viewerIsAdmin = false,
  adminAdmitEnabled = false,
  now,
  open,
  onToggle,
  spotlight = null,
  pending = false,
  selected,
  onSelect,
}: ContextTimelineProps): React.ReactElement {
  if (entries.length === 0) {
    return (
      <p className="ds-muted" data-testid="context-timeline-empty" style={{ textAlign: 'center', fontSize: 13 }}>
        Nothing has been proposed to the main context yet.
      </p>
    );
  }
  return (
    <ol className="gov-timeline" data-testid="context-timeline" data-spotlight={spotlight ?? undefined}>
      {entries.map((e) => {
        const tone = toneOf(e.kind);
        const item = tone === 'lifecycle' ? undefined : e.item;
        const itemKey = item ? refKey(item.ref) : undefined;
        const isSelected = Boolean(selected && item && refKey(selected) === itemKey);
        const dim = spotlight !== null && spotlight !== tone;
        const toggle = item
          ? (): void => {
              onSelect?.(item.ref);
              onToggle(e.key);
            }
          : undefined;
        return (
          <li key={e.key} className="gov-tl-row" data-entry={e.kind} data-tone={tone} data-dim={dim || undefined}>
            {/* The marker toggles the card too (the head is the accessible
                control; the marker is a second, larger click target). */}
            <span
              className={`gov-tl-marker gov-tl-marker--${tone}${toggle ? ' gov-tl-marker--clickable' : ''}`}
              aria-hidden="true"
              title={`${CAPTION[e.kind]} · ${clockTime(e.at)}`}
              onClick={toggle}
            >
              {MARK[tone]}
            </span>
            {item ? (
              <TimelineCard
                entry={e}
                item={item}
                tone={tone}
                open={open.has(e.key)}
                selected={isSelected}
                onToggle={toggle!}
                actions={actions}
                canVote={canVote}
                viewerHumanActorId={viewerHumanActorId}
                viewerIsAdmin={viewerIsAdmin}
                adminAdmitEnabled={adminAdmitEnabled}
                now={now}
                pending={pending}
              />
            ) : (
              <div className="gov-tl-point">
                {/* A withdrawn item carries no content (FR-012): the server
                    strips its statement, so the point is the bare label. */}
                <span>{e.kind === 'withdrawn' && e.item?.statement ? `Withdrawn — ${e.item.statement}` : e.label}</span>
                <span className="ds-muted"> · {relativeTime(e.at, now)}</span>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
