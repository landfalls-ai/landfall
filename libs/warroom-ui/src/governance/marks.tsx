// marks.tsx — an item's state as a shape and a word, and its vote trail
// (spec 20260929-201526, FR-002, FR-006). The shape is decoration; the word is
// always there for a reader and a screen reader.
import React from 'react';

import { ActorMark } from './ActorMark';
import { hhmm, type ItemView, type StateKind } from './itemView';

const MARK_CLASS: Record<StateKind, string> = {
  in: 'gov-mark gov-mark--in',
  waiting: 'gov-mark gov-mark--waiting',
  you: 'gov-mark gov-mark--you',
  out: 'gov-mark gov-mark--out',
  not: 'gov-mark gov-mark--not',
};
const MARK_GLYPH: Record<StateKind, string> = { in: '✓', waiting: '', you: '', out: '✕', not: '–' };

/** The shape alone (the row's accessible name carries the word). */
export function StateShape({ state }: { state: StateKind }): React.ReactElement {
  return (
    <span className={MARK_CLASS[state]} aria-hidden="true">
      {MARK_GLYPH[state]}
    </span>
  );
}

/** The word as a small pill. */
export function StateWord({ state, word }: { state: StateKind; word: string }): React.ReactElement {
  const cls = state === 'in' ? 'in' : state === 'you' ? 'you' : state === 'out' ? 'out' : state === 'not' ? 'not' : 'waiting';
  return <span className={`gov-word gov-word--${cls}`}>{word}</span>;
}

const MAX_VOTERS = 4;

/** Proposer › voters › outcome, read left to right. `data-testid="tally"`
 * carries the plain-sentence summary for readers and tests. */
export function VoteTrail({ view }: { view: ItemView }): React.ReactElement {
  const shown = view.voters.slice(0, MAX_VOTERS);
  const more = view.voters.length - shown.length;
  const o = view.outcome;
  return (
    <span className="gov-trail" data-testid="tally" title={view.summary}>
      <span className="gov-sr">{view.summary}</span>
      <span aria-hidden="true" className="gov-trail-voters">
        <ActorMark actor={view.proposer} small />
      </span>
      {shown.length > 0 && (
        <>
          <span className="gov-trail-sep" aria-hidden="true">
            ›
          </span>
          <span aria-hidden="true" className="gov-trail-voters">
            {shown.map((v, i) => (
              <ActorMark key={i} actor={v.by} small stance={v.stance} />
            ))}
            {more > 0 && <span className="gov-trail-more">+{more}</span>}
          </span>
        </>
      )}
      {o.kind !== 'none' && (
        <span className="gov-trail-sep" aria-hidden="true">
          ›
        </span>
      )}
      {o.kind === 'accepted' && <span aria-hidden="true" className="gov-trail-out--in">accepted {hhmm(o.at)}</span>}
      {o.kind === 'restored' && <span aria-hidden="true" className="gov-trail-out--in">restored {hhmm(o.at)}</span>}
      {o.kind === 'removed' && <span aria-hidden="true" className="gov-trail-out--out">removed {hhmm(o.at)}</span>}
      {o.kind === 'returned' && <span aria-hidden="true" className="gov-trail-out--out">marked invalid {hhmm(o.at)}</span>}
      {o.kind === 'you' && <span aria-hidden="true" className="gov-trail-out--you">you</span>}
      {o.kind === 'waiting' && <span aria-hidden="true">waiting</span>}
      {o.kind === 'not-accepted' && <span aria-hidden="true">not accepted</span>}
      {o.kind === 'tool-error' && (
        <span aria-hidden="true" className="gov-tag gov-tag--danger">
          tool error
        </span>
      )}
    </span>
  );
}
