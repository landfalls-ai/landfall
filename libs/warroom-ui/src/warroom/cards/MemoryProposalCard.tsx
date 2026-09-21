// MemoryProposalCard — feature 20260921-101054-war-room-chat-context (FR-028,
// T053). The BODY of a `memory.proposed` row: the caller (messageRenderers.tsx)
// wraps it in `AgentRow` so the row gets the square Beacon mark and "Beacon"
// name — the shared agent-row anatomy FR-032 asks every card to use. Up to
// three facts, each independently Accept / Edit / Reject-able with an optional
// expiry; a fact a later `memory.proposal.decided` already covers renders its
// outcome instead of the controls. No buttons for a read-only viewer (FR-034)
// — the fact content and any already-recorded outcome still render.
import React, { useRef } from 'react';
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

export interface MemoryDecideInput {
  factKey: string;
  decision: 'accepted' | 'edited' | 'rejected';
  edited?: { title?: string; summary?: string };
  expiresAt?: string;
}

/** The server stamps `displayName` from the profile, falling back to the
 * email — the local part reads as a name, the domain does not (#1305). A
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

/** `''` (no expiry) / `'7'` / `'30'` / `'90'` days → an ISO datetime that many
 * days from `now`, or `undefined` for no expiry. Exported for the picker's
 * own test coverage. */
export function expiryToIso(value: string | undefined, now: Date = new Date()): string | undefined {
  const days = Number(value);
  if (!value || !Number.isFinite(days) || days <= 0) return undefined;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

function FactBlock({
  fact,
  decision,
  onDecide,
  readOnly,
}: {
  fact: MemoryFact;
  decision?: MemoryDecisionInfo;
  onDecide?: (input: MemoryDecideInput) => void;
  readOnly?: boolean;
}): React.ReactElement {
  const expiryRef = useRef<HTMLSelectElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);

  if (decision) {
    const who = friendlyName(decision.displayName);
    const outcome =
      decision.decision === 'rejected'
        ? `dismissed by ${who}`
        : decision.expiresAt
          ? `kept until ${fmtDate(decision.expiresAt)}`
          : `kept by ${who}`;
    return (
      <div className="wr-card-fact wr-card-fact--decided" data-testid="memory-fact">
        <div className="wr-card-fact-title">{fact.title}</div>
        <div className="wr-card-fact-outcome">{outcome}</div>
      </div>
    );
  }

  const showControls = !readOnly && !!onDecide;
  return (
    <div className="wr-card-fact" data-testid="memory-fact">
      <div className="wr-card-fact-title">{fact.title}</div>
      <div className="wr-card-fact-summary wr-md">{renderMarkdown(fact.summary)}</div>
      {showControls ? (
        <div className="wr-card-fact-actions">
          <select
            ref={expiryRef}
            className="wr-card-expiry"
            defaultValue=""
            aria-label={`Expiry for ${fact.title}`}
          >
            <option value="">no expiry</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
          <button
            type="button"
            className="wr-card-btn wr-card-btn--accept"
            onClick={() =>
              onDecide?.({
                factKey: fact.key,
                decision: 'accepted',
                expiresAt: expiryToIso(expiryRef.current?.value),
              })
            }
          >
            Accept
          </button>
          <details className="wr-card-edit">
            <summary className="wr-card-btn wr-card-btn--edit">Edit</summary>
            <div className="wr-card-edit-body">
              <input
                ref={titleRef}
                className="wr-card-edit-title"
                defaultValue={fact.title}
                aria-label="Fact title"
              />
              <textarea
                ref={summaryRef}
                className="wr-card-edit-summary"
                defaultValue={fact.summary}
                aria-label="Fact summary"
              />
              <button
                type="button"
                className="wr-card-btn wr-card-btn--accept"
                onClick={() =>
                  onDecide?.({
                    factKey: fact.key,
                    decision: 'edited',
                    edited: { title: titleRef.current?.value, summary: summaryRef.current?.value },
                    expiresAt: expiryToIso(expiryRef.current?.value),
                  })
                }
              >
                Save edit
              </button>
            </div>
          </details>
          <button
            type="button"
            className="wr-card-btn wr-card-btn--reject"
            onClick={() => onDecide?.({ factKey: fact.key, decision: 'rejected' })}
          >
            Reject
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface MemoryProposalCardProps {
  /** 1..3, per contracts/events.md's `MemoryProposedPayload`. */
  facts: MemoryFact[];
  /** factKey → the decision already recorded for it. */
  decisions?: Map<string, MemoryDecisionInfo>;
  onDecide?: (input: MemoryDecideInput) => void;
  /** FR-034: a read-only viewer sees the card, never the controls. */
  readOnly?: boolean;
}

export function MemoryProposalCard({
  facts,
  decisions,
  onDecide,
  readOnly,
}: MemoryProposalCardProps): React.ReactElement {
  return (
    <div className="wr-card wr-card--memory" data-testid="memory-proposal-card">
      <div className="wr-headline">Remember this?</div>
      <div className="wr-card-facts">
        {facts.slice(0, 3).map((fact) => (
          <FactBlock
            key={fact.key}
            fact={fact}
            decision={decisions?.get(fact.key)}
            onDecide={onDecide}
            readOnly={readOnly}
          />
        ))}
      </div>
    </div>
  );
}
