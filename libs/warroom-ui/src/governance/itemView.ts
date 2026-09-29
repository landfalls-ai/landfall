// itemView.ts — what one collapsed ledger row says (spec 20260929-201526,
// FR-002, FR-006, FR-012; review findings 4, 14, 15). Pure.
import type { ActorDisplay, ContextItem, Transition } from '../api/governance';
import { actorLabel, ownerName, refKey } from './format';

export type StateKind = 'in' | 'waiting' | 'you' | 'out' | 'not';

export const STATE_WORD: Record<StateKind, string> = {
  in: 'In context',
  waiting: 'Waiting',
  you: 'Needs your vote',
  out: 'Removed',
  not: 'Not accepted',
};

export type Outcome =
  | { kind: 'accepted' | 'removed' | 'restored' | 'returned'; at: string }
  | { kind: 'you' }
  | { kind: 'tool-error' }
  | { kind: 'waiting' }
  | { kind: 'not-accepted' }
  | { kind: 'none' };

export interface TrailVoter {
  by: ActorDisplay;
  stance: 'for' | 'against';
}

export interface ItemView {
  state: StateKind;
  word: string;
  proposer: ActorDisplay;
  voters: TrailVoter[];
  outcome: Outcome;
  /** For a waiting item: what is still needed, as a sentence. */
  need?: string;
  /** The row's accessible summary of who and what (`data-testid="tally"`). */
  summary: string;
}

/** "10:42" in UTC; the tab says once that times are UTC. */
export function hhmm(iso: string | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function samePerson(a: ActorDisplay, b: ActorDisplay): boolean {
  return a.humanActorId === b.humanActorId && a.kind === b.kind && a.displayName === b.displayName;
}

/** Each person (or other person's agent) who voted, in the order they first
 * voted, with their latest stance. The author's implied vote and the
 * proposer's own voice are the proposer mark, not a voter. */
export function trailVoters(item: ContextItem): TrailVoter[] {
  const order: string[] = [];
  const latest = new Map<string, TrailVoter>();
  for (const p of item.positions) {
    if (p.byPosting || samePerson(p.by, item.proposer)) continue;
    const k = `${p.by.kind}|${p.by.humanActorId}|${p.by.displayName}`;
    if (!latest.has(k)) order.push(k);
    latest.set(k, { by: p.by, stance: p.position === 'support' ? 'for' : 'against' });
  }
  return order.map((k) => latest.get(k)!);
}

/** Whether a finding was marked invalid after entering: a `removed`
 * transition about it that matches none of its removals (review finding 4). */
export function returnedAt(item: ContextItem, transitions: readonly Transition[]): string | undefined {
  if (item.state !== 'waiting' || !item.entry) return undefined;
  const key = refKey(item.ref);
  const seqs = new Set(item.removals.map((r) => r.quarantinedAtSeq));
  let at: string | undefined;
  for (const t of transitions) {
    if (t.kind === 'removed' && t.item && refKey(t.item) === key && !seqs.has(t.seq)) at = t.at;
  }
  return at;
}

/** What a waiting item still needs, as a sentence (review finding 15). */
export function needText(item: ContextItem): string | undefined {
  if (item.state !== 'waiting') return undefined;
  if (item.taintedByToolError) return 'Blocked: it cites a failed tool call';
  const against = trailVoters(item).filter((v) => v.stance === 'against').length;
  const contest = against > 0 ? ` · ${against} said ${item.kind === 'proposal' ? 'no' : 'not relevant'}` : '';
  if (item.bar.kind === 'majority') {
    const more = Math.max(1, item.bar.required - item.tally.humanFor);
    return `Needs ${more} more of ${item.bar.joinedHumans} ${item.bar.joinedHumans === 1 ? 'person' : 'people'} to agree${contest}`;
  }
  const supporters = trailVoters(item).filter((v) => v.stance === 'for').length;
  const more = Math.max(1, item.bar.corroborators - supporters);
  const author = ownerName(item.proposer);
  const count = supporters > 0 ? `${more} more ${more === 1 ? 'person' : 'people'}` : more === 1 ? '1 person' : `${more} people`;
  return `Needs ${count}${author ? ` other than ${author}` : ''}${contest}`;
}

export interface ItemViewContext {
  transitions: readonly Transition[];
  /** Keys (`refKey`) of the items in the needs-your-vote set. */
  needsYou: ReadonlySet<string>;
}

export function itemView(item: ContextItem, ctx: ItemViewContext): ItemView {
  const key = refKey(item.ref);
  const returned = returnedAt(item, ctx.transitions);
  let state: StateKind;
  if (item.state === 'in-context') state = 'in';
  else if (item.state === 'removed') state = 'out';
  else if (item.state === 'rejected') state = 'not';
  else state = ctx.needsYou.has(key) ? 'you' : 'waiting';

  let outcome: Outcome = { kind: 'none' };
  const lastRemoval = item.removals[item.removals.length - 1];
  if (item.state === 'in-context') {
    if (lastRemoval?.restored) outcome = { kind: 'restored', at: lastRemoval.restored.at };
    else if (item.entry) outcome = { kind: 'accepted', at: item.entry.at };
  } else if (item.state === 'removed' && lastRemoval) {
    outcome = { kind: 'removed', at: lastRemoval.quarantinedAt };
  } else if (item.state === 'waiting') {
    if (item.taintedByToolError) outcome = { kind: 'tool-error' };
    else if (returned) outcome = { kind: 'returned', at: returned };
    else if (state === 'you') outcome = { kind: 'you' };
    else outcome = { kind: 'waiting' };
  } else if (item.state === 'rejected') {
    outcome = { kind: 'not-accepted' };
  }

  const voters = trailVoters(item);
  const parts = [`Proposed by ${actorLabel(item.proposer)}.`];
  const forV = voters.filter((v) => v.stance === 'for').map((v) => actorLabel(v.by));
  const against = voters.filter((v) => v.stance === 'against').map((v) => actorLabel(v.by));
  if (forV.length) parts.push(`For: ${forV.join(', ')}.`);
  if (against.length) parts.push(`Against: ${against.join(', ')}.`);
  if (outcome.kind === 'accepted') parts.push(`Accepted ${hhmm(outcome.at)}.`);
  if (outcome.kind === 'restored') parts.push(`Restored ${hhmm(outcome.at)}.`);
  if (outcome.kind === 'removed') parts.push(`Removed ${hhmm(outcome.at)}.`);
  if (outcome.kind === 'returned') parts.push(`Marked invalid ${hhmm(outcome.at)}.`);
  if (outcome.kind === 'you') parts.push('Needs your vote.');
  if (outcome.kind === 'tool-error') parts.push('Cites a failed tool call.');
  if (outcome.kind === 'waiting') parts.push('Waiting.');
  if (outcome.kind === 'not-accepted') parts.push('Not accepted.');

  return { state, word: STATE_WORD[state], proposer: item.proposer, voters, outcome, need: needText(item), summary: parts.join(' ') };
}
