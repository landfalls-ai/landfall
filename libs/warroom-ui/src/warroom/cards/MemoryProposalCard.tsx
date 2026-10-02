// MemoryProposalCard: the BODY of a `memory.proposed` row. The caller
// (messageRenderers.tsx) wraps it in `AgentRow`, the shared agent-row anatomy
// every card uses.
//
// READ-ONLY since feature 20261002-second-brain-learning-cycle. The card was
// built (feature 20260921-101054, FR-028) to let a member accept, edit or
// reject up to three proposed facts. The second brain now learns from a
// resolved incident by itself and says so with the `LearnedCard`; proposals are
// no longer emitted (contracts/rest.md section 5). A past room still holds its
// `memory.proposed` rows, so the card stays to keep that record readable: the
// facts as they were proposed, and for each one the decision a person recorded
// at the time. No control, no expiry picker, no write path.
import React from 'react';
import { renderMarkdown } from '../markdownNodes';

export interface MemoryFact {
  key: string;
  title: string;
  summary: string;
  subjectType?: string;
  subjectKey?: string;
}

export interface MemoryDecisionInfo {
  decision: 'accepted' | 'edited' | 'rejected';
  displayName?: string;
  expiresAt?: string;
  edited?: { title?: string; summary?: string };
}

export const PROPOSAL_HEADLINE = 'Proposed for the second brain';
export const PROPOSAL_REPLACED_NOTE = 'Proposals were replaced by self-learning: the second brain now learns from a resolved incident by itself. Nothing here needs a decision.';

/** The server stamps `displayName` from the profile, falling back to the
 * email: the local part reads as a name, the domain does not (#1305). A
 * small local copy rather than an import from `messageRenderers.tsx`, which
 * itself renders this card (avoiding a module cycle between the two). */
function friendlyName(name: string | undefined): string {
  const t = (name ?? '').trim();
  if (!t) return 'a member';
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? t.slice(0, at) : t;
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString();
}

/** What became of a proposed fact, in words. */
export function decisionOutcome(decision: MemoryDecisionInfo | undefined): string {
  if (!decision) return 'left undecided';
  const who = friendlyName(decision.displayName);
  if (decision.decision === 'rejected') return `dismissed by ${who}`;
  return decision.expiresAt && fmtDate(decision.expiresAt) ? `kept until ${fmtDate(decision.expiresAt)}` : `kept by ${who}`;
}

function FactBlock({ fact, decision }: { fact: MemoryFact; decision?: MemoryDecisionInfo }): React.ReactElement {
  // An edited fact is shown as it was kept, which is what entered memory.
  const title = decision?.edited?.title?.trim() || fact.title;
  const summary = decision?.edited?.summary?.trim() || fact.summary;
  return (
    <div className={`wr-card-fact${decision ? ' wr-card-fact--decided' : ''}`} data-testid="memory-fact">
      <div className="wr-card-fact-title">{title}</div>
      <div className="wr-card-fact-summary wr-md">{renderMarkdown(summary)}</div>
      <div className="wr-card-fact-outcome">{decisionOutcome(decision)}</div>
    </div>
  );
}

export interface MemoryProposalCardProps {
  /** 1..3, per contracts/events.md's `MemoryProposedPayload`. */
  facts: MemoryFact[];
  /** By factKey: the decision recorded for it at the time. */
  decisions?: Map<string, MemoryDecisionInfo>;
}

export function MemoryProposalCard({ facts, decisions }: MemoryProposalCardProps): React.ReactElement {
  return (
    <div className="wr-card wr-card--memory" data-testid="memory-proposal-card">
      <div className="wr-headline">{PROPOSAL_HEADLINE}</div>
      <div className="wr-card-subtitle">{PROPOSAL_REPLACED_NOTE}</div>
      <div className="wr-card-facts">
        {facts.slice(0, 3).map((fact) => (
          <FactBlock key={fact.key} fact={fact} decision={decisions?.get(fact.key)} />
        ))}
      </div>
    </div>
  );
}
