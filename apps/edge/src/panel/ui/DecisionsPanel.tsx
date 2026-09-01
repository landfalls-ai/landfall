// DecisionsPanel.tsx — open proposals, agent evidence and human votes
// (Landfall Edge T111; FR-024, FR-030, US4 AS4).
//
// ⚠️ THE STRUCTURE IS IN `decisions-view.ts`; THIS FILE IS THE VISUAL HALF.
// FR-024 and US4 AS4 ask for signals and votes to be *visually and structurally*
// distinct, and the two halves are separated on purpose: the structural
// separation (two lists, off two event types, never merged into one array of
// "positions") is a property with a test behind it, and a property that lives
// only in JSX is one any refactor reverses silently.
//
// The visual half, and why each choice is what it is:
//
//   • VOTES COME FIRST, in their own section with its own label. A person
//     scanning this panel mid-incident is looking for what the ROOM decided, and
//     putting the agents' evidence above it would put four confident-sounding
//     machine positions between them and the two human ones that count.
//   • AGENT SIGNALS ARE LABELLED AS EVIDENCE AND CARRY THEIR CONFIDENCE AND THE
//     ARTIFACTS THEY LOOKED AT. Those two fields are the honest difference
//     between "a machine examined these three things and thinks X" and "a person
//     decided X", and showing them is what stops the first from reading as the
//     second.
//   • THE TONES DIFFER, not just the position in the list. A support vote is
//     `success`, an oppose vote is `danger`, and EVERY agent signal is `neutral`
//     whichever way it points — because a green agent signal beside a green
//     human vote is exactly the false consensus FR-025 exists to prevent, drawn
//     rather than counted.
//   • AN OPEN PROPOSAL IS RENDERED AS OPEN with its live tally and current
//     denominator, never as stalled or expired (T114). The wording is
//     `standingOf`'s, tested, for that reason.
//
// ⚠️ VOTES ARE CAST FROM HERE, AND FROM A BRIDGED CHAT WORKSPACE — NOT FROM THE
// HARNESS'S OWN TERMINAL (spec.md:402, explicitly out of scope). `onVote`
// enqueues through the daemon's `vote` write verb, which supplies NO identity
// and returns acceptance rather than a verdict: the outcome arrives back through
// the ordinary mirror update, so there is exactly one path by which state
// becomes true. This component therefore does not optimistically flip a row —
// it disables the buttons until the mirror says otherwise.
import { useState, type JSX } from 'react';

import { Card, Chip, SectionLabel } from '@landfall/warroom-ui';

import type { DecisionRow, SignalRow, VoteRow } from './decisions-view';

export interface DecisionsPanelProps {
  rows: DecisionRow[];
  /** Enqueue a vote. Returns when the daemon has DURABLY accepted it — not when
   * the control plane has seen it, which may be much later or never. */
  onVote(proposalId: string, position: 'support' | 'oppose'): Promise<void>;
}

export function DecisionsPanel({ rows, onVote }: DecisionsPanelProps): JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <section className="edge-decisions">
      <SectionLabel>Decisions</SectionLabel>
      {rows.map((row) => (
        <DecisionCard key={row.proposalId} row={row} onVote={onVote} />
      ))}
    </section>
  );
}

function DecisionCard({
  row,
  onVote,
}: {
  row: DecisionRow;
  onVote: DecisionsPanelProps['onVote'];
}): JSX.Element {
  const [pending, setPending] = useState(false);

  const cast = async (position: 'support' | 'oppose'): Promise<void> => {
    setPending(true);
    try {
      await onVote(row.proposalId, position);
    } finally {
      // Deliberately NOT re-enabled on success: the row stays disabled until the
      // mirror carries the vote back. An optimistic flip here would be this
      // panel's own opinion about incident state, which is the second source of
      // truth the whole design refuses.
      setPending(row.state === 'open');
    }
  };

  return (
    <Card>
      <p className="edge-decision__statement">{row.statement}</p>
      <p className="edge-decision__standing">{row.standing}</p>
      <footer className="edge-decision__meta">
        <Chip tone="accent">{row.subject}</Chip>
        <span>opened by {row.openedBy}</span>
      </footer>

      {/* HUMANS FIRST, and in their own section. */}
      {row.votes.length > 0 ? (
        <div className="edge-decision__votes">
          <SectionLabel>Votes</SectionLabel>
          {row.votes.map((vote) => (
            <VoteLine key={`${row.proposalId}:${vote.seq}`} vote={vote} />
          ))}
        </div>
      ) : null}

      {/* AGENT EVIDENCE, labelled as evidence, never as a vote. */}
      {row.signals.length > 0 ? (
        <div className="edge-decision__signals">
          <SectionLabel>Agent evidence (not votes)</SectionLabel>
          {row.signals.map((signal) => (
            <SignalLine key={`${row.proposalId}:s:${signal.seq}`} signal={signal} />
          ))}
        </div>
      ) : null}

      {row.state === 'open' ? (
        <div className="edge-decision__actions">
          <button type="button" disabled={pending} onClick={() => void cast('support')}>
            Agree
          </button>
          <button type="button" disabled={pending} onClick={() => void cast('oppose')}>
            Disagree
          </button>
          {row.awaitingYourVote ? <span className="edge-decision__nudge">Your call</span> : null}
        </div>
      ) : null}
    </Card>
  );
}

function VoteLine({ vote }: { vote: VoteRow }): JSX.Element {
  return (
    <div className="edge-decision__vote">
      {/* Tone by POSITION — a human decision is the thing with a direction. */}
      <Chip tone={vote.position === 'support' ? 'success' : 'danger'}>
        {vote.position === 'support' ? 'for' : 'against'}
      </Chip>
      <span>{vote.displayName}</span>
      {vote.castVia === 'chat-bridge' ? <Chip>from chat</Chip> : null}
      {vote.reason ? <span className="edge-decision__reason">{vote.reason}</span> : null}
    </div>
  );
}

function SignalLine({ signal }: { signal: SignalRow }): JSX.Element {
  return (
    <div className="edge-decision__signal">
      {/* ⚠️ ALWAYS NEUTRAL, WHICHEVER WAY IT POINTS. A green agent signal beside
          a green human vote is false consensus drawn rather than counted, which
          is the FR-025 failure in visual form. */}
      <Chip tone="neutral">{signal.position === 'support' ? 'supports' : 'contradicts'}</Chip>
      <span>{signal.displayName}</span>
      <span className="edge-decision__confidence">{Math.round(signal.confidence * 100)}% confident</span>
      {signal.examinedArtifacts.length > 0 ? (
        <span className="edge-decision__artifacts">looked at {signal.examinedArtifacts.join(', ')}</span>
      ) : null}
    </div>
  );
}
