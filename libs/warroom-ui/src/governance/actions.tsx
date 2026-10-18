// actions.tsx — what a person can do from an open ledger row (spec
// 20260929-201526, FR-013 to FR-020). One action bar per state; every control
// that changes the shared context sends exactly the request it sent before
// this redesign, and a required reason is asked for only when the action is
// chosen, never shown up front.
import React from 'react';

import { Button } from '../ds';
import type { ContextItem } from '../api/governance';
import { actorLabel } from './format';
import { hhmm } from './itemView';
import type { OpenChallenge } from './needs';
import {
  NO_VOTE_TITLE,
  castVote,
  isOwnClaim,
  ownClaimTitle,
  reasonProblem,
  viewerPosition,
  voteEffectText,
  voteErrorText,
  type ItemActions,
} from './votes';

export * from './votes';

/** Which disclosure of an action bar is open. Exposed so tests can render a
 * bar in a given state (the repo renders to a string; there is no DOM). */
export type ActionMode = 'idle' | 'reason' | 'admit' | 'challenge' | 'remove-vote' | 'restore';

interface Common {
  item: ContextItem;
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  pending?: boolean;
  initialMode?: ActionMode;
}

function ReasonField({ id, value, onChange, label }: { id: string; value: string; onChange: (v: string) => void; label: string }): React.ReactElement {
  return <input id={id} className="ds-input" placeholder={label} aria-label={label} value={value} maxLength={600} onChange={(e) => onChange(e.target.value)} />;
}

function useAlive(): React.MutableRefObject<boolean> {
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  return alive;
}

/** The vote pair of a waiting item, adapted to its kind (FR-013). The pressed
 * state comes only from recorded positions; a refused vote never reads as
 * pressed and shows the server's message instead. */
export function WaitingVoteButtons({
  item,
  actions,
  canVote,
  reason,
  viewerHumanActorId,
  pending = false,
}: {
  item: ContextItem;
  actions: ItemActions;
  canVote: boolean;
  reason?: string;
  viewerHumanActorId?: string;
  pending?: boolean;
}): React.ReactElement | null {
  const [error, setError] = React.useState<string | null>(null);
  const alive = useAlive();
  if (item.state !== 'waiting') return null;
  const own = isOwnClaim(item, viewerHumanActorId);
  const title = !canVote ? NO_VOTE_TITLE : own ? ownClaimTitle(item) : undefined;
  const mine = own ? undefined : viewerPosition(item, viewerHumanActorId);
  const disabled = !canVote || pending || own;
  const r = reason?.trim() ? reason.trim() : undefined;
  const cast = (run: () => void | Promise<unknown>): void => {
    setError(null);
    castVote(run, (m) => {
      if (alive.current) setError(m);
    });
  };
  const finding = item.ref.kind === 'finding';
  const yes = finding
    ? { label: '✓ Relevant', title: 'Relevant: this belongs in the shared context', run: () => actions.supportFinding((item.ref as { seq: number }).seq, r) }
    : { label: '✓ Support', title: 'Support this proposal', run: () => actions.voteProposal((item.ref as { proposalId: string }).proposalId, 'support', r) };
  const no = finding
    ? { label: '✕ Not relevant', title: 'Not relevant: this should not enter', run: () => actions.contestFinding((item.ref as { seq: number }).seq, r) }
    : { label: '✕ Oppose', title: 'Oppose this proposal', run: () => actions.voteProposal((item.ref as { proposalId: string }).proposalId, 'oppose', r) };
  return (
    <>
      <Button variant={mine === 'support' ? 'primary' : 'outline'} small disabled={disabled} aria-pressed={mine === 'support'} title={title ?? (mine === 'support' ? 'Your vote' : yes.title)} onClick={() => cast(yes.run)}>
        {yes.label}
      </Button>
      <Button variant={mine === 'oppose' ? 'primary' : 'outline'} small disabled={disabled} aria-pressed={mine === 'oppose'} title={title ?? (mine === 'oppose' ? 'Your vote' : no.title)} onClick={() => cast(no.run)}>
        {no.label}
      </Button>
      {error && (
        <span className="gov-vote-error" data-testid="vote-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

/** A waiting item: vote, add a reason, withdraw (author), admit (admin). */
export function WaitingActions({
  item,
  actions,
  canVote,
  viewerHumanActorId,
  pending = false,
  initialMode = 'idle',
  viewerIsAdmin = false,
  adminAdmitEnabled = false,
}: Common & { viewerIsAdmin?: boolean; adminAdmitEnabled?: boolean }): React.ReactElement {
  const [mode, setMode] = React.useState<ActionMode>(initialMode);
  const [reason, setReason] = React.useState('');
  const own = isOwnClaim(item, viewerHumanActorId);
  const finding = item.ref.kind === 'finding';
  const seq = finding ? (item.ref as { seq: number }).seq : undefined;
  const mine = own ? undefined : viewerPosition(item, viewerHumanActorId);
  const effect = voteEffectText(item, mine, own);
  const canAdmit = finding && viewerIsAdmin && adminAdmitEnabled && Boolean(actions.adminAdmit);
  const canWithdraw = finding && viewerHumanActorId !== undefined && viewerHumanActorId === item.proposer.humanActorId && Boolean(actions.withdrawFinding);
  const id = `gov-reason-${item.anchorSeq}`;
  return (
    <div className="gov-actions" data-testid="item-actions">
      <WaitingVoteButtons item={item} actions={actions} canVote={canVote} reason={mode === 'reason' ? reason : undefined} viewerHumanActorId={viewerHumanActorId} pending={pending} />
      {!own && (
        <Button variant="ghost" small aria-expanded={mode === 'reason'} onClick={() => setMode(mode === 'reason' ? 'idle' : 'reason')}>
          {mode === 'reason' ? 'No reason' : 'Add a reason'}
        </Button>
      )}
      <span className="gov-actions-grow" />
      {canWithdraw && (
        <Button variant="ghost" small title="Withdraw your finding; its text is not kept" onClick={() => actions.withdrawFinding?.(seq!)}>
          Withdraw
        </Button>
      )}
      {canAdmit && (
        <Button variant="ghost" small aria-expanded={mode === 'admit'} title="Admit it now, as an admin, with a reason" onClick={() => setMode(mode === 'admit' ? 'idle' : 'admit')}>
          Admit now…
        </Button>
      )}
      {mode === 'reason' && (
        <span className="gov-reason-row">
          <ReasonField id={id} value={reason} onChange={setReason} label="Reason for your vote (optional)" />
        </span>
      )}
      {mode === 'admit' && canAdmit && (
        <span className="gov-reason-row" data-testid="admin-admit">
          <ReasonField id={`${id}-admit`} value={reason} onChange={setReason} label="Reason to admit (required)" />
          <Button small disabled={!reason.trim()} busy={pending} title={reason.trim() ? 'Admit it to the shared context now' : 'A reason is required to admit'} onClick={() => actions.adminAdmit?.(seq!, reason.trim())}>
            Admit
          </Button>
        </span>
      )}
      {item.taintedByToolError && <p className="gov-effect">Votes are recorded, but it stays out while the tool error stands.</p>}
      {effect && (
        <p className="gov-effect" data-testid="vote-effect" role="status">
          {effect}
        </p>
      )}
    </div>
  );
}

function copyText(text: string): Promise<void> {
  const nav = (globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }).navigator;
  if (nav?.clipboard?.writeText) return nav.clipboard.writeText(text);
  return Promise.reject(new Error('Copying is not available here'));
}

function CopyLink({ link }: { link: string }): React.ReactElement {
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <Button
      variant="ghost"
      small
      title={link}
      onClick={() => {
        copyText(link).then(
          () => setState('copied'),
          () => setState('failed'),
        );
      }}
    >
      {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Copy failed' : 'Copy link'}
    </Button>
  );
}

/** An item in context: "Challenge…" when nobody is challenging it; the open
 * challenge, Keep and "Vote to remove…" when someone is (FR-016, FR-017). */
export function InContextActions({
  item,
  actions,
  canVote,
  viewerHumanActorId,
  pending = false,
  initialMode = 'idle',
  challenge,
  itemLink,
}: Common & { challenge?: OpenChallenge | null; itemLink?: string }): React.ReactElement {
  const [mode, setMode] = React.useState<ActionMode>(initialMode);
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const alive = useAlive();
  const finding = item.ref.kind === 'finding';
  const ownFinding = finding && isOwnClaim(item, viewerHumanActorId);
  const title = canVote ? undefined : NO_VOTE_TITLE;
  const problem = reasonProblem(reason);
  const off = !canVote || pending;
  const id = `gov-reason-${item.anchorSeq}`;
  const done = (): void => {
    setReason('');
    setMode('idle');
  };
  const run = (fn: () => void | Promise<unknown>): void => {
    setError(null);
    let out: void | Promise<unknown>;
    try {
      out = fn();
    } catch (err) {
      setError(voteErrorText(err));
      return;
    }
    if (out && typeof (out as Promise<unknown>).then === 'function') {
      (out as Promise<unknown>).then(
        () => alive.current && done(),
        (err: unknown) => alive.current && setError(voteErrorText(err)),
      );
    } else done();
  };
  const startVote = (): void =>
    run(() =>
      actions.challenge
        ? actions.challenge(item.anchorSeq, item.kind, reason.trim(), { selfRetract: ownFinding })
        : actions.flagItem(item.anchorSeq, item.kind, reason.trim()),
    );

  return (
    <div className="gov-actions" data-testid="item-actions">
      {challenge ? (
        <span className="gov-challenge-open" data-testid="open-challenge">
          <span>
            Challenged by {challenge.flags.map((f) => `${actorLabel(f.by)} at ${hhmm(f.at)}`).join(', ')}
            {challenge.flags[challenge.flags.length - 1]?.reason ? `: “${challenge.flags[challenge.flags.length - 1].reason}”` : ''}
          </span>
          <span className="gov-step-rule">
            {challenge.toRemove} to remove · {challenge.toKeep} to keep
            {challenge.mine ? ` · you voted to ${challenge.mine}` : ''}
          </span>
        </span>
      ) : (
        <span className="gov-actions-note">In the shared context; every agent in the room receives it.</span>
      )}
      <span className="gov-actions-grow" />
      {itemLink && <CopyLink link={itemLink} />}
      {challenge ? (
        <>
          <Button small disabled={off} title={title ?? 'Keep it: it is valid context'} aria-pressed={challenge.mine === 'keep'} onClick={() => run(() => actions.keepItem(item.anchorSeq))}>
            Keep
          </Button>
          <Button small variant="danger" disabled={off} title={title} aria-expanded={mode === 'remove-vote'} onClick={() => setMode(mode === 'remove-vote' ? 'idle' : 'remove-vote')}>
            Vote to remove…
          </Button>
        </>
      ) : (
        <Button small disabled={off} title={title} aria-expanded={mode === 'challenge'} onClick={() => setMode(mode === 'challenge' ? 'idle' : 'challenge')}>
          Challenge…
        </Button>
      )}
      {mode === 'challenge' && !challenge && (
        <>
          <span className="gov-reason-row">
            <ReasonField id={id} value={reason} onChange={setReason} label="Why is this wrong? (required)" />
            <Button small variant="danger" disabled={off || Boolean(problem)} title={title ?? problem ?? undefined} onClick={startVote}>
              {ownFinding ? 'Retract it' : 'Start a removal vote'}
            </Button>
            {finding && actions.demoteClaim && !ownFinding && (
              <Button small variant="danger" disabled={off || Boolean(problem)} title={title ?? problem ?? undefined} onClick={() => run(() => actions.demoteClaim?.((item.ref as { seq: number }).seq, reason.trim()))}>
                Mark invalid now
              </Button>
            )}
            <Button small variant="ghost" onClick={done}>
              Cancel
            </Button>
          </span>
          <p className="gov-effect">
            {ownFinding
              ? 'You posted this finding, so retracting it removes it at once and tells every agent that had it.'
              : `A removal vote asks the room; it stays in context until enough people agree.${finding && actions.demoteClaim ? ' Mark invalid removes it at once, on your word, with your reason on record.' : ''}`}
          </p>
        </>
      )}
      {mode === 'remove-vote' && challenge && (
        <span className="gov-reason-row">
          <ReasonField id={`${id}-remove`} value={reason} onChange={setReason} label="Why remove it? (required)" />
          <Button small variant="danger" disabled={off || Boolean(problem)} title={title ?? problem ?? undefined} onClick={() => run(() => actions.voteOut(item.anchorSeq, reason.trim()))}>
            Vote to remove
          </Button>
          <Button small variant="ghost" onClick={done}>
            Cancel
          </Button>
        </span>
      )}
      {error && (
        <span className="gov-vote-error" data-testid="vote-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** A removed item: why it left, and "Restore…" with a required reason (FR-018). */
export function RemovedActions({ item, actions, canVote, pending = false, initialMode = 'idle' }: Common): React.ReactElement {
  const [mode, setMode] = React.useState<ActionMode>(initialMode);
  const [reason, setReason] = React.useState('');
  const last = item.removals[item.removals.length - 1];
  const title = canVote ? undefined : NO_VOTE_TITLE;
  const off = !canVote || pending;
  return (
    <div className="gov-actions" data-testid="item-actions">
      <span className="gov-actions-note" data-testid="removal-summary">
        {last ? `Removed ${hhmm(last.quarantinedAt)}${last.rejectionReason ? `: “${last.rejectionReason}”` : ''}. Agents that had it were told.` : 'Removed. Agents that had it were told.'}
      </span>
      <span className="gov-actions-grow" />
      <Button small disabled={off} title={title ?? 'Bring it back into the shared context (people only)'} aria-expanded={mode === 'restore'} onClick={() => setMode(mode === 'restore' ? 'idle' : 'restore')}>
        Restore…
      </Button>
      {mode === 'restore' && (
        <span className="gov-reason-row">
          <ReasonField id={`gov-reason-${item.anchorSeq}-restore`} value={reason} onChange={setReason} label="Why should it come back? (required)" />
          <Button
            small
            disabled={off || !reason.trim()}
            title={title ?? (reason.trim() ? 'Restore it to the shared context' : 'A reason is required to restore')}
            onClick={() => {
              actions.restoreItem(item.anchorSeq, reason.trim());
              setReason('');
              setMode('idle');
            }}
          >
            Restore
          </Button>
        </span>
      )}
    </div>
  );
}

/** The action bar for an item, by state. A rejected proposal has none. */
export function ItemActionBar(
  props: Common & { challenge?: OpenChallenge | null; itemLink?: string; viewerIsAdmin?: boolean; adminAdmitEnabled?: boolean },
): React.ReactElement | null {
  const { item } = props;
  if (item.state === 'waiting') return <WaitingActions {...props} />;
  if (item.state === 'in-context') return <InContextActions {...props} />;
  if (item.state === 'removed') return <RemovedActions {...props} />;
  return null;
}
