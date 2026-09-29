// ItemList — one row per main-context item, for every section of the
// governance widget (Main-Context Governance, feature 20260903-101046;
// tasks T024 / T033 / T043; FR-004–FR-009, FR-019).
//
// WHY ONE LIST COMPONENT. Findings and proposals interleave in ONE list with a
// kind badge (spec clarification, session 2026-09-03); the waiting, in-context,
// removed and not-admitted sections differ only in which controls a row
// carries. So there is one row, and `section` chooses its controls.
//
// WHAT A ROW SHOWS (FR-004/005/006): kind, statement, proposer (with the agent
// mark and "via <human>" when an agent proposed it), the STATED confidence and
// the DERIVED level as two separately labeled values (research R12: never one
// score), the bar in words, the tally, every human position, and every agent
// signal in a visually distinct "evidence" row that says "not counted".
//
// CONTROLS FOLLOW THE SERVER'S RULES, NOT INVENT THEM. "Vote out" stays
// disabled until a reason is typed because the server answers 400 to a
// reasonless concur (data-model §4, FR-019). "Restore" is human-only and needs
// a reason for the same reason. Waiting-item votes keep the reason optional
// (FR-007). `canVote === false` disables every control with a tooltip that
// says why (edge case: a participant with no permission to vote).
//
// FIFTY ROWS (FR-009): the row is `React.memo`, holds its own draft text, and
// does no work beyond formatting what the projection already computed.
import React from 'react';

import { AgentMark, Badge, Button } from '../ds';
import type { EvidenceLevel } from '../api/admission';
import type { ContextItem, ContextItemKind, GovernancePosition, GovernanceSignal, ProposalVotePosition, RemovalTrail } from '../api/governance';
import { ItemHistory, barText } from './ItemHistory';
import { actorName, clockTime, confidenceText, refKey, relativeTime } from './format';

export type ItemSection = 'waiting' | 'in-context' | 'removed' | 'not-admitted';

/** The actions a row can fire. Mirrors `UseGovernance`'s action half plus the
 * author-only withdraw, which the hook does not carry (the widget wires it). */
export interface ItemActions {
  /** The three vote actions may return the call's promise. When they do, a
   * refusal (the server's 409 on a vote that cannot count, for one) is shown
   * inline next to the vote buttons with the server's own message. A host
   * that returns nothing still works; its errors surface wherever it shows
   * them. */
  supportFinding: (seq: number, reason?: string) => void | Promise<unknown>;
  contestFinding: (seq: number, reason?: string) => void | Promise<unknown>;
  voteProposal: (proposalId: string, position: ProposalVotePosition, reason?: string) => void | Promise<unknown>;
  flagItem: (anchorSeq: number, kind: ContextItemKind, reason?: string) => void;
  voteOut: (anchorSeq: number, reason: string) => void;
  keepItem: (anchorSeq: number) => void;
  restoreItem: (anchorSeq: number, reason: string) => void;
  withdrawFinding?: (seq: number) => void;
  /** An ADMIN's direct admission of a waiting finding, reason required
   * (feature 20260904-095747, D2 / FR-007). Rendered only when the host says
   * the viewer is an org admin AND the org setting is on. */
  adminAdmit?: (seq: number, reason: string) => void;
  /** Feature 20260920-132909 (US3): any human durably marks an already-
   * admitted claim invalid, with a required reason — distinct from `voteOut`
   * above (a multi-party quorum vote, 029); this is a single human's durable
   * decision (`AdmissionService.override({decision:'demote'})`), the same
   * mechanism that can also correct something agents admitted alone. */
  demoteClaim?: (seq: number, reason: string) => void;
}

export interface ItemListProps {
  items: ContextItem[];
  section: ItemSection;
  actions: ItemActions;
  /** Whether the viewer may vote at all. Controls render disabled, with the
   * reason in their tooltip, when `false` (FR-007 edge case). Default `true`. */
  canVote?: boolean;
  /** The viewer's own human actor id, when the host knows it; unlocks
   * "Withdraw" on the viewer's own waiting findings. */
  viewerHumanActorId?: string;
  /** Item keys (`refKey`) whose history is open. */
  openHistory: ReadonlySet<string>;
  onToggleHistory: (key: string) => void;
  /** ISO "now", injected for reproducible renders. */
  now?: string;
}

export const LEVEL_TONE: Record<EvidenceLevel, 'danger' | 'neutral' | 'accent' | 'success'> = {
  unsupported: 'danger',
  asserted: 'neutral',
  corroborated: 'accent',
  reproduced: 'success',
};

const NO_VOTE_TITLE = 'You are not permitted to vote in this room';

function tallyText(item: ContextItem): string {
  return `${item.tally.for} for · ${item.tally.against} against`;
}

function Positions({ positions }: { positions: GovernancePosition[] }): React.ReactElement | null {
  if (positions.length === 0) return null;
  return (
    <ul className="gov-positions" style={{ flexBasis: '100%', margin: 0, paddingLeft: 16, fontSize: 12, color: 'var(--t2)' }}>
      {positions.map((p, i) => (
        <li key={i}>
          <span className="ds-mono">{p.position === 'support' ? '+' : '−'}</span> {actorName(p.by)} <Badge small tone="neutral">{p.by.kind}</Badge>{' '}
          {p.byPosting ? 'posted it (counts as a vote for)' : p.position === 'support' ? 'supports' : 'opposes'}
          {p.reason && !p.byPosting ? ` — “${p.reason}”` : ''}
          {p.castVia ? ` · via ${p.castVia}` : ''}
        </li>
      ))}
    </ul>
  );
}

/** Agent evidence, visually distinct from human positions and never counted (FR-006). */
function Signals({ signals }: { signals: GovernanceSignal[] }): React.ReactElement | null {
  if (signals.length === 0) return null;
  return (
    <div
      className="gov-evidence"
      data-testid="agent-evidence"
      style={{ flexBasis: '100%', fontSize: 12, padding: '4px 8px', borderLeft: '2px dashed var(--ac, #0b6bcb)', background: 'var(--well, rgba(11,107,203,0.06))' }}
    >
      <span className="ds-muted">
        <AgentMark /> evidence · not counted toward the bar
      </span>
      <ul style={{ margin: '2px 0 0', paddingLeft: 16, color: 'var(--t2)' }}>
        {signals.map((s, i) => (
          <li key={i}>
            {actorName(s.by)} {s.position === 'support' ? 'supports' : 'opposes'} · confidence {confidenceText(s.confidence)} ·{' '}
            {s.examinedArtifacts.length} artifact{s.examinedArtifacts.length === 1 ? '' : 's'}
            {s.reason ? ` — “${s.reason}”` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The removal trail summary shown on a removed row (FR-019): flagger, each voter
 * with stance/reason/time, the removal time, and any restoration. */
function RemovalSummary({ removal }: { removal: RemovalTrail }): React.ReactElement {
  return (
    <div className="gov-removal" data-testid="removal-summary" style={{ flexBasis: '100%', fontSize: 12, color: 'var(--t2)' }}>
      <div>
        flagged by <b>{actorName(removal.flaggedBy)}</b> at {clockTime(removal.flaggedAt)}
        {removal.flagReason ? ` — “${removal.flagReason}”` : ''}
      </div>
      <ul style={{ margin: 0, paddingLeft: 16 }}>
        {removal.votes.map((v, i) => (
          <li key={i}>
            {actorName(v.by)} voted {v.stance === 'concur' ? 'out' : 'keep'} at {clockTime(v.at)}
            {v.reason ? ` — “${v.reason}”` : ''}
          </li>
        ))}
      </ul>
      <div>
        removed at <b>{clockTime(removal.quarantinedAt)}</b>
        {removal.rejectionReason ? ` — “${removal.rejectionReason}”` : ''}
      </div>
      {removal.restored && (
        <div style={{ color: 'var(--ok, #1a7f37)' }}>
          restored by {actorName(removal.restored.by)} at {clockTime(removal.restored.at)} — “{removal.restored.reason}”
        </div>
      )}
    </div>
  );
}

function ReasonInput({ value, onChange, placeholder, required }: { value: string; onChange: (v: string) => void; placeholder: string; required?: boolean }): React.ReactElement {
  return (
    <input
      className="ds-input"
      style={{ flex: 1, minWidth: 160 }}
      placeholder={placeholder}
      value={value}
      aria-label={placeholder}
      aria-required={required}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** The section-specific controls of one item: the reason field and the
 * buttons whose enablement follows the server's rules (FR-007, FR-019). The
 * reason is owned by the caller because a waiting item's inline vote buttons
 * (rendered by the caller, outside this block) send the same typed reason. */
export interface ItemControlsProps {
  item: ContextItem;
  section: ItemSection;
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  reason: string;
  onReason: (v: string) => void;
  /** The viewer is an organization admin (`owner` | `admin` on
   * `GET /me/organizations`). Feature 20260904-095747, D2 / FR-011: a member
   * never sees "Admit", whatever the setting says. Default `false`. */
  viewerIsAdmin?: boolean;
  /** The org's "Admins may admit items directly" setting (FR-009). Default
   * `false`: with no answer from the server there is no control. */
  adminAdmitEnabled?: boolean;
}

/** The admin's direct-admission control (feature 20260904-095747, D2 / FR-007).
 * Its OWN reason field, separate from the vote reason above it: a vote reason
 * is optional, this one is required, and one input cannot honestly say both.
 * "Admit" stays disabled until a reason is typed — the server answers 400 to
 * a reasonless admit, so the button follows the server's rule rather than
 * inventing one (the "Vote out" pattern, FR-019). */
function AdminAdmitControl({ seq, adminAdmit }: { seq: number; adminAdmit: (seq: number, reason: string) => void }): React.ReactElement {
  const [reason, setReason] = React.useState('');
  const trimmed = reason.trim();
  return (
    <span className="gov-admin-admit" data-testid="admin-admit" style={{ display: 'flex', gap: 6, alignItems: 'center', flexBasis: '100%' }}>
      <ReasonInput value={reason} onChange={setReason} placeholder="reason to admit (required)" required />
      <Button
        variant="ghost"
        small
        disabled={!trimmed}
        title={trimmed ? 'Admit this item to the main context now (admin)' : 'A reason is required to admit'}
        onClick={() => adminAdmit(seq, trimmed)}
      >
        ⏎ Admit
      </Button>
    </span>
  );
}

export function ItemControls({ item, section, actions, canVote, viewerHumanActorId, reason, onReason, viewerIsAdmin = false, adminAdmitEnabled = false }: ItemControlsProps): React.ReactElement | null {
  const trimmed = reason.trim();
  const voteTitle = canVote ? undefined : NO_VOTE_TITLE;
  const isFinding = item.ref.kind === 'finding';
  const findingSeq = item.ref.kind === 'finding' ? item.ref.seq : undefined;
  const optionalReason = trimmed ? trimmed : undefined;

  if (section === 'waiting') {
    // Room-trust fixes (2026-09-28): the own-claim rule reaches this block too.
    // A vote reason on a claim you (or your agent) made has nothing to attach
    // to: the server refuses the vote on an agent's claim and never counts it
    // on a hand-staged one, so the field is disabled and says why.
    const own = isOwnClaim(item, viewerHumanActorId);
    return (
      <>
        {own ? (
          <input
            className="ds-input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="your vote already counted"
            aria-label="reason for your vote (disabled on your own claim)"
            title={ownClaimTitle(item)}
            value=""
            disabled
            readOnly
          />
        ) : (
          <ReasonInput value={reason} onChange={onReason} placeholder="reason for your vote (optional)" />
        )}
        {isFinding && item.verifications.length === 0 && (
          <Button variant="ghost" small disabled title="needs a data descriptor">
            ⟳ Request verification
          </Button>
        )}
        {isFinding && viewerHumanActorId !== undefined && viewerHumanActorId === item.proposer.humanActorId && actions.withdrawFinding && (
          <Button variant="ghost" small title="Withdraw this finding (author only)" onClick={() => actions.withdrawFinding?.(findingSeq!)}>
            ⌫ Withdraw
          </Button>
        )}
        {/* Admin admit is a CLAIM route (`…/claims/:seq/admit`): findings only.
            Both conditions are the host's answers, never inferred here. */}
        {isFinding && viewerIsAdmin && adminAdmitEnabled && actions.adminAdmit && (
          <AdminAdmitControl seq={findingSeq!} adminAdmit={actions.adminAdmit} />
        )}
      </>
    );
  }
  if (section === 'in-context') {
    return (
      <>
        <ReasonInput value={reason} onChange={onReason} placeholder="reason (required to vote out)" />
        <Button variant="ghost" small disabled={!canVote} title={voteTitle ?? 'Flag this item as wrong context'} onClick={() => actions.flagItem(item.anchorSeq, item.kind, optionalReason)}>
          ⚑ Flag
        </Button>
        <Button
          variant="ghost"
          small
          disabled={!canVote || !trimmed}
          title={voteTitle ?? (trimmed ? 'Vote to remove this item from the main context' : 'A reason is required to vote an item out')}
          onClick={() => actions.voteOut(item.anchorSeq, trimmed)}
        >
          ✕ Vote out
        </Button>
        <Button variant="ghost" small disabled={!canVote} title={voteTitle ?? 'Keep: this item is valid context'} onClick={() => actions.keepItem(item.anchorSeq)}>
          ✓ Keep
        </Button>
        {/* Feature 20260920-132909 (US3): a single human's durable decision
            (`AdmissionService.override`), distinct from `voteOut`'s
            multi-party quorum above — this is what lets a human immediately
            correct something agents admitted alone (User Story 2), not just
            start a vote. A CLAIM route: findings only, like `adminAdmit`
            above, and it uses the claim's own seq (`findingSeq`), not
            `anchorSeq` (029's separate context-item identity). */}
        {isFinding && actions.demoteClaim && (
          <Button
            variant="ghost"
            small
            disabled={!canVote || !trimmed}
            title={voteTitle ?? (trimmed ? 'Immediately mark this item invalid, with your reason (does not wait for other votes)' : 'A reason is required to mark an item invalid')}
            onClick={() => actions.demoteClaim?.(findingSeq!, trimmed)}
          >
            ⊘ Mark invalid
          </Button>
        )}
        {item.pulls.length > 0 && (
          <span className="ds-muted gov-pulled-by" data-testid="pulled-by" style={{ flexBasis: '100%', fontSize: 12 }}>
            pulled by {item.pulls.map((p) => actorName(p.member)).join(', ')}
          </span>
        )}
      </>
    );
  }
  if (section === 'removed') {
    return (
      <>
        {item.removals.length > 0 && <RemovalSummary removal={item.removals[item.removals.length - 1]} />}
        <ReasonInput value={reason} onChange={onReason} placeholder="reason (required to restore)" required />
        <Button
          variant="ghost"
          small
          disabled={!canVote || !trimmed}
          title={voteTitle ?? (trimmed ? 'Restore this item to the main context (human only)' : 'A reason is required to restore')}
          onClick={() => actions.restoreItem(item.anchorSeq, trimmed)}
        >
          ↺ Restore
        </Button>
      </>
    );
  }
  return <Badge small tone="neutral">{item.state}</Badge>;
}

export const OWN_CLAIM_TITLE = 'Posting this already counted as your vote. It needs a vote from someone other than you.';

/** The same rule for a claim your AGENT made, worded as the server words its
 * 409 (`AdmissionService.position`), so the tooltip and a refusal agree. */
export const OWN_AGENT_CLAIM_TITLE = 'Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.';

function ownClaimTitle(item: Pick<ContextItem, 'proposer'>): string {
  return item.proposer.kind === 'agent' ? OWN_AGENT_CLAIM_TITLE : OWN_CLAIM_TITLE;
}

/** The text of a refused vote: the server's own message (`fetchVoid` throws
 * an `Error` carrying the response body's `message`), else a plain fallback. */
export function voteErrorText(err: unknown): string {
  const m = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return m.trim() || 'Your vote was not recorded.';
}

/**
 * Run one vote action and report a refusal through `onError`, whether the
 * action throws or returns a promise that rejects. An action that returns
 * nothing reports nothing (its host shows its own errors).
 */
export function castVote(run: () => void | Promise<unknown>, onError: (message: string) => void): void {
  let out: void | Promise<unknown>;
  try {
    out = run();
  } catch (err) {
    onError(voteErrorText(err));
    return;
  }
  if (out && typeof (out as Promise<unknown>).then === 'function') {
    (out as Promise<unknown>).then(undefined, (err: unknown) => onError(voteErrorText(err)));
  }
}

/** Whether the viewer proposed this item themselves or through their own agent
 * (feature 20260904-095747, D3): the bar excludes both the same way. */
export function isOwnClaim(item: Pick<ContextItem, 'proposer'>, viewerHumanActorId?: string): boolean {
  return Boolean(viewerHumanActorId && item.proposer.humanActorId === viewerHumanActorId);
}

/** The viewer's standing position on an item, if the host knows who they are.
 * One live vote per person: voting again replaces it (FR-007). */
export function viewerPosition(item: Pick<ContextItem, 'positions'>, viewerHumanActorId?: string): 'support' | 'oppose' | undefined {
  if (!viewerHumanActorId) return undefined;
  for (let i = item.positions.length - 1; i >= 0; i -= 1) {
    const p = item.positions[i];
    // The author's implied vote (posting it) is never a pressed button.
    if (p.byPosting) continue;
    if (p.by.humanActorId === viewerHumanActorId) return p.position;
  }
  return undefined;
}

/** The inline vote pair of a waiting item, adapted to its kind (FR-007). The
 * viewer's standing vote renders as the pressed button; both disable while a
 * vote is in flight, so a click has a visible effect even before the refetch. */
export function WaitingVoteButtons({
  item,
  actions,
  canVote,
  reason,
  viewerHumanActorId,
  pending = false,
  refusal,
}: {
  item: ContextItem;
  actions: ItemActions;
  canVote: boolean;
  reason?: string;
  viewerHumanActorId?: string;
  pending?: boolean;
  /** A refusal the host already holds for THIS item's last vote (for a host
   * whose actions do not return their promise). Shown inline like one caught
   * here; a new click clears the locally caught one only. */
  refusal?: string | null;
}): React.ReactElement | null {
  // A refused vote's message, shown inline beside the buttons (room-trust
  // fixes, 2026-09-28). Cleared on the next attempt.
  const [error, setError] = React.useState<string | null>(null);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  if (item.state !== 'waiting') return null;
  // Feature 20260904-095747 (D3, FR-012): your vote on your own claim — by hand
  // or through your agent — counts for nothing (and on your agent's claim the
  // server now refuses it with a 409), so the buttons say so instead of
  // pretending.
  const own = isOwnClaim(item, viewerHumanActorId);
  const voteTitle = !canVote ? NO_VOTE_TITLE : own ? ownClaimTitle(item) : undefined;
  const r = reason?.trim() ? reason.trim() : undefined;
  // Pressed state comes ONLY from the recorded positions: a refused vote was
  // never recorded, so it never reads as pressed. On your own claim nothing
  // reads as pressed either, not even a position recorded before the server
  // began refusing it: it never counted.
  const mine = own ? undefined : viewerPosition(item, viewerHumanActorId);
  const disabled = !canVote || pending || own;
  const cast = (run: () => void | Promise<unknown>): void => {
    setError(null);
    castVote(run, (message) => {
      if (alive.current) setError(message);
    });
  };
  const shownError = error ?? refusal ?? null;
  const pair = (
    yes: { label: string; title: string; onClick: () => void | Promise<unknown> },
    no: { label: string; title: string; onClick: () => void | Promise<unknown> },
  ): React.ReactElement => (
    <>
      <Button
        variant={mine === 'support' ? 'primary' : 'ghost'}
        small
        disabled={disabled}
        aria-pressed={mine === 'support'}
        title={voteTitle ?? (mine === 'support' ? 'Your vote' : yes.title)}
        onClick={() => cast(yes.onClick)}
      >
        {yes.label}
      </Button>
      <Button
        variant={mine === 'oppose' ? 'primary' : 'ghost'}
        small
        disabled={disabled}
        aria-pressed={mine === 'oppose'}
        title={voteTitle ?? (mine === 'oppose' ? 'Your vote' : no.title)}
        onClick={() => cast(no.onClick)}
      >
        {no.label}
      </Button>
      {shownError ? (
        <span className="gov-vote-error" data-testid="vote-error" role="alert" style={{ fontSize: 12, color: 'var(--danger, #b42318)' }}>
          {shownError}
        </span>
      ) : null}
    </>
  );
  if (item.ref.kind === 'finding') {
    const seq = item.ref.seq;
    return pair(
      { label: '✓ Relevant', title: 'Relevant: this belongs in the main context', onClick: () => actions.supportFinding(seq, r) },
      { label: '✕ Not relevant', title: 'Not relevant: this should not enter', onClick: () => actions.contestFinding(seq, r) },
    );
  }
  const id = item.ref.proposalId;
  return pair(
    { label: '✓ Support', title: 'Support this proposal', onClick: () => actions.voteProposal(id, 'support', r) },
    { label: '✕ Oppose', title: 'Oppose this proposal', onClick: () => actions.voteProposal(id, 'oppose', r) },
  );
}

/** What the viewer's vote did, in one sentence: a waiting item does not leave
 * the list on a "not relevant" — a contest holds it out (the bar counts it
 * against) until it is corroborated, withdrawn, or expires. Without this, the
 * only trace of a vote was the tally changing (operator report 2026-09-03:
 * "clicking reject doesn't do anything"). */
export function voteEffectText(
  item: Pick<ContextItem, 'kind' | 'tally' | 'bar'> & Partial<Pick<ContextItem, 'proposer'>>,
  mine: 'support' | 'oppose' | undefined,
  own = false,
): string | null {
  // Same words as the disabled buttons' tooltip and the server's 409: the
  // agent wording when the viewer's agent posted it, when the caller says so.
  if (own) return item.proposer ? ownClaimTitle({ proposer: item.proposer }) : OWN_CLAIM_TITLE;
  if (!mine) return null;
  if (item.kind === 'proposal') {
    return mine === 'support'
      ? `You voted support · decided when ${barText(item.bar)} have voted`
      : `You voted oppose · decided when ${barText(item.bar)} have voted`;
  }
  return mine === 'support'
    ? `You voted relevant · enters when it ${barText(item.bar)}`
    : 'You voted not relevant · it stays here, held out of the main context, until it is corroborated, withdrawn or expires';
}

/** Everyone's position, the agent evidence (never counted) and the full
 * history of one item: the part of the detail that is pure record. */
export function ItemDetail({ item }: { item: ContextItem }): React.ReactElement {
  return (
    <>
      <Positions positions={item.positions} />
      <Signals signals={item.signals} />
      <div style={{ flexBasis: '100%', marginTop: 4, paddingLeft: 10, borderLeft: '2px solid var(--bd)' }}>
        <span className="doc-section-title" style={{ fontSize: 12, margin: 0 }}>
          History
        </span>
        <ItemHistory item={item} />
      </div>
    </>
  );
}

interface RowProps {
  item: ContextItem;
  section: ItemSection;
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  historyOpen: boolean;
  /** Stable across renders (the list passes its own prop through); the row
   * supplies its key, so `React.memo` is not defeated by a fresh closure. */
  onToggleHistory: (key: string) => void;
  nowIso: string;
}

function ItemRowImpl({ item, section, actions, canVote, viewerHumanActorId, historyOpen, onToggleHistory, nowIso }: RowProps): React.ReactElement {
  const [reason, setReason] = React.useState('');
  const key = refKey(item.ref);

  // A withdrawn item: one line, no content (FR-012).
  if (item.state === 'withdrawn') {
    return (
      <div className="doc-row gov-row" data-item={key} data-state="withdrawn" style={{ flexWrap: 'wrap', gap: 6 }}>
        <Badge small tone="neutral">{item.kind}</Badge>
        <span className="ds-muted" style={{ flex: 1, fontSize: 12 }}>
          withdrawn by {actorName(item.proposer)} at {clockTime(item.proposedAt)}
        </span>
      </div>
    );
  }

  // COMPACT BY DEFAULT (operator feedback 2026-09-03: "less text, the text can
  // be expanded"). The collapsed row is one line: kind, the statement (ellipsis,
  // full text on hover), the tally, the level. Waiting rows keep their two vote
  // buttons inline so a vote is still one click. Everything else — proposer,
  // bar, stated confidence, positions, evidence, flag/vote-out/restore, the
  // full history — lives behind the chevron.
  const expanded = historyOpen;
  const chevron = (
    <Button variant="ghost" small onClick={() => onToggleHistory(key)} title={expanded ? 'Collapse' : 'Details, evidence and history'} aria-expanded={expanded} aria-label={expanded ? 'Collapse item' : 'Expand item'}>
      {expanded ? '▾' : '▸'}
    </Button>
  );

  return (
    <div className="doc-row gov-row" data-item={key} data-state={item.state} data-expanded={expanded} style={{ flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {chevron}
      <Badge small tone={item.kind === 'proposal' ? 'accent' : 'neutral'}>{item.kind}</Badge>
      <span
        className="gov-statement"
        title={item.statement}
        style={expanded ? { flex: 1, minWidth: 220, color: 'var(--t1)' } : { flex: 1, minWidth: 120, color: 'var(--t1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
      >
        {item.statement}
      </span>
      {item.derivedLevel && (
        <Badge small tone={LEVEL_TONE[item.derivedLevel]} title="Level the admission engine derived from the evidence">
          {item.derivedLevel}
        </Badge>
      )}
      {/* Feature 20260920-132909 (US1/FR-004): visible on the COLLAPSED row,
          not only behind the chevron — anyone deciding whether to
          corroborate must see this without expanding the item. */}
      {item.taintedByToolError && (
        <Badge small tone="danger" title="Cites a finding or hypothesis derived from a failed tool call — cannot be admitted while this stands, regardless of corroboration">
          ⚠ tool error
        </Badge>
      )}
      <span className="ds-mono ds-muted" data-testid="tally" title={barText(item.bar)}>
        {tallyText(item)}
      </span>

      {section === 'waiting' && <WaitingVoteButtons item={item} actions={actions} canVote={canVote} reason={reason} viewerHumanActorId={viewerHumanActorId} />}

      {expanded && (
      <div className="gov-row-detail" data-testid="row-detail" style={{ flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', paddingLeft: 26 }}>
      <span className="ds-muted" style={{ fontSize: 12, flexBasis: '100%' }}>
        {item.proposer.kind === 'agent' && <AgentMark />} {actorName(item.proposer)}
        {item.proposer.kind === 'agent' && (item.proposer.viaAgent || item.proposer.agentLabel)
          ? ` via ${item.proposer.agentLabel ?? item.proposer.viaAgent}`
          : ''}{' '}
        · {relativeTime(item.proposedAt, nowIso) || clockTime(item.proposedAt)}
        {item.subject ? ` · ${item.subject}` : ''}
        {item.claimClass ? ` · ${item.claimClass}` : ''}
        {' · '}
        {barText(item.bar)}
      </span>

      {item.statedConfidence !== undefined && (
        <Badge small tone="neutral" title="Confidence the proposer stated; not a vote, not a level">
          stated {confidenceText(item.statedConfidence)}
        </Badge>
      )}
      {item.derivedLevel && (
        <Badge small tone={LEVEL_TONE[item.derivedLevel]} title="Level the admission engine derived from the evidence">
          level {item.derivedLevel}
        </Badge>
      )}

      <ItemControls item={item} section={section} actions={actions} canVote={canVote} viewerHumanActorId={viewerHumanActorId} reason={reason} onReason={setReason} />
      <ItemDetail item={item} />
      </div>
      )}
    </div>
  );
}

export const ItemRow = React.memo(ItemRowImpl);

export function ItemList({ items, section, actions, canVote = true, viewerHumanActorId, openHistory, onToggleHistory, now }: ItemListProps): React.ReactElement {
  const nowIso = now ?? new Date().toISOString();
  if (items.length === 0) {
    return (
      <span className="ds-muted" style={{ fontSize: 12 }}>
        {section === 'waiting' ? 'Nothing is waiting to join.' : 'Nothing here.'}
      </span>
    );
  }
  return (
    <div className="doc-rows gov-list" data-section={section}>
      {items.map((item) => {
        const key = refKey(item.ref);
        return (
          <ItemRow
            key={key}
            item={item}
            section={section}
            actions={actions}
            canVote={canVote}
            viewerHumanActorId={viewerHumanActorId}
            historyOpen={openHistory.has(key)}
            onToggleHistory={onToggleHistory}
            nowIso={nowIso}
          />
        );
      })}
    </div>
  );
}
