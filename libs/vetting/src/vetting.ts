// vetting.ts — the confidence & context-vetting PROJECTION (feature 029). Pure +
// total: a fold of the incident timeline into `{ items, quarantinedSeqs,
// incidentOpen }`. Deterministic (same events → same result) and it NEVER throws
// on unknown/legacy events. It NEVER mutates or deletes the referenced timeline
// event — quarantine only adds a targetSeq to `quarantinedSeqs` (hide-not-delete,
// FR-018). It NEVER changes trust-as-content — an item that is or isn't
// quarantined is still untrusted data; this projection only decides membership.
//
// Confirmed quorum (via policy.decideQuarantine): quarantine on
//   net-concur ≥ threshold AND ≥ minVoters distinct concurring voters (≥1 human),
//   OR a self-retraction, OR a human override. A human override/restore beats the
// tally, and latest-decision-wins per item (a restored item can be re-contested).

import { DEFAULT_POLICY, decideQuarantine, type QuarantinePolicy } from './policy';
import { humanSupport, tallyPositions } from './quorum';
import {
  voterKey,
  type ActorRef,
  type ConfidenceTally,
  type ContextItemKind,
  type ContextItemVetting,
  type Flag,
  type QuarantineDecision,
  type VettingEvent,
  type VettingProjection,
  type VettingState,
  type Vote,
  type VoteStance,
} from './types';
import { VETTING_EVENT_TYPES } from './events';

const UNKNOWN_ACTOR: ActorRef = { humanActorId: '', agentInstanceId: '', displayName: 'unknown' };

/** Resolve an ActorRef from any timeline event's payload/actor fields. Never
 * surfaces a raw id — falls back to a role label when no displayName is present. */
function resolveActor(e: VettingEvent | undefined): ActorRef {
  if (!e) return { ...UNKNOWN_ACTOR };
  const p = e.payload ?? {};
  const humanActorId = String((p['humanActorId'] as string) ?? (e.actorType === 'human' ? e.actorId ?? '' : '') ?? '');
  const agentInstanceId = String((p['agentInstanceId'] as string) ?? (e.actorType === 'system' ? e.actorId ?? '' : '') ?? '');
  const rawKind = p['kind'] as ActorRef['kind'] | undefined;
  const kind: ActorRef['kind'] = rawKind ?? (e.actorType === 'system' ? 'agent' : undefined);
  const edgeAgentLabel = p['edgeAgentLabel'] ? String(p['edgeAgentLabel']) : undefined;
  const explicitName = p['displayName'] ? String(p['displayName']) : '';
  const fallbackName =
    explicitName ||
    edgeAgentLabel ||
    (e.actorId === 'diagnosis-agent' ? 'Diagnosis Agent' : '') ||
    (kind === 'agent' ? 'Agent' : 'Participant');
  return { humanActorId, agentInstanceId, edgeAgentLabel, displayName: fallbackName, kind };
}

/** Derive the tally from the current one-active-vote-per-voter map.
 *
 * The distinct-actor counting itself lives in quorum.ts, shared verbatim with
 * feature 034's decideAdmission (034 research.md D1 — one quorum implementation,
 * not two). `votes` is already keyed by voterKey, so the re-keying inside
 * tallyPositions is a no-op here and the result is identical to the inline
 * counting this replaced. `concurByKind.human` stays `member + guest` (an actor
 * whose kind is unresolved still counts as human, as before). */
function computeTally(targetSeq: number, votes: Map<string, Vote>): ConfidenceTally {
  const tally = tallyPositions([...votes.values()].map((v) => ({ actor: v.actor, support: v.stance === 'concur' })));
  return {
    targetSeq,
    concur: tally.support,
    dissent: tally.oppose,
    net: tally.net,
    distinctVoters: tally.distinct,
    concurByKind: { human: humanSupport(tally), agent: tally.byKind.agent },
  };
}

interface Acc {
  targetSeq: number;
  targetKind: ContextItemKind;
  poster: ActorRef;
  state: VettingState;
  flags: Flag[];
  votes: Map<string, Vote>;
  history: QuarantineDecision[];
  rejectionReason?: string;
}

/** A decision's stated reason, only when one was given (so a replay of an
 * event without one still compares equal to the history it produced before). */
function reasonOf(p: Record<string, unknown>): { reason?: string } {
  const r = typeof p['reason'] === 'string' ? p['reason'].trim() : '';
  return r ? { reason: r } : {};
}

/** The reason that should be recorded as carrying a quarantine (latest non-empty flag). */
function latestReason(flags: Flag[]): string {
  for (let i = flags.length - 1; i >= 0; i--) if (flags[i].reason) return flags[i].reason;
  return flags.length ? flags[flags.length - 1].reason : '';
}

/**
 * Project the incident timeline into the vetting state. `events` may be the full
 * timeline (real usage — needed to resolve each item's poster) or just the vetting
 * events (unit tests). Unknown/legacy events are ignored.
 */
export function projectVetting(
  events: VettingEvent[],
  opts?: { incidentOpen?: boolean; policy?: QuarantinePolicy },
): VettingProjection {
  const policy = opts?.policy ?? DEFAULT_POLICY;
  const list = [...(events ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const bySeq = new Map<number, VettingEvent>();
  for (const e of list) if (typeof e.seq === 'number') bySeq.set(e.seq, e);

  const items = new Map<number, Acc>();
  const ensure = (targetSeq: number, targetKind: ContextItemKind): Acc => {
    let acc = items.get(targetSeq);
    if (!acc) {
      acc = {
        targetSeq,
        targetKind,
        poster: resolveActor(bySeq.get(targetSeq)),
        state: 'clean',
        flags: [],
        votes: new Map(),
        history: [],
      };
      items.set(targetSeq, acc);
    }
    if (targetKind) acc.targetKind = targetKind;
    return acc;
  };

  // Re-evaluate the tally-derived state after a flag/vote. Only promotes toward
  // quarantine (never auto-restores); a human restore/override is handled by its
  // own event. Contestable-again: a NEW concurring vote after a restore re-crosses.
  const evaluate = (acc: Acc, at: string): void => {
    const tally = computeTally(acc.targetSeq, acc.votes);
    if (acc.state === 'quarantined') return;
    const outcome = decideQuarantine(tally, acc.flags, policy);
    if (outcome.quarantine) {
      acc.state = 'quarantined';
      acc.rejectionReason = latestReason(acc.flags);
      acc.history.push({
        targetSeq: acc.targetSeq,
        state: 'quarantined',
        trigger: outcome.trigger ?? 'tally',
        tallySnapshot: tally,
        at,
      });
    } else if (acc.state === 'clean' && acc.flags.length) {
      acc.state = 'flagged';
    }
  };

  for (const e of list) {
    const p = e.payload ?? {};
    const at = String((p['at'] as string) ?? e.occurredAt ?? '');
    switch (e.type) {
      case VETTING_EVENT_TYPES.flagged: {
        const targetSeq = Number(p['targetSeq']);
        if (!Number.isFinite(targetSeq)) break;
        const targetKind = (String(p['targetKind'] ?? 'chat.message') as ContextItemKind);
        const acc = ensure(targetSeq, targetKind);
        acc.flags.push({
          targetSeq,
          targetKind,
          reason: String(p['reason'] ?? ''),
          actor: resolveActor(e),
          selfRetraction: Boolean(p['selfRetraction']),
          at,
        });
        if (acc.state === 'clean') acc.state = 'flagged';
        evaluate(acc, at);
        break;
      }
      case VETTING_EVENT_TYPES.voted: {
        const targetSeq = Number(p['targetSeq']);
        if (!Number.isFinite(targetSeq)) break;
        const acc = ensure(targetSeq, (String(p['targetKind'] ?? '') as ContextItemKind) || 'chat.message');
        const actor = resolveActor(e);
        const stance = (p['stance'] === 'dissent' ? 'dissent' : 'concur') as VoteStance;
        // one active vote per voter — the latest replaces the prior stance.
        const reason = typeof p['reason'] === 'string' && p['reason'] ? String(p['reason']) : undefined;
        acc.votes.set(voterKey(actor), { targetSeq, stance, actor, at, ...(reason ? { reason } : {}) });
        evaluate(acc, at);
        break;
      }
      case VETTING_EVENT_TYPES.quarantined: {
        const targetSeq = Number(p['targetSeq']);
        if (!Number.isFinite(targetSeq)) break;
        const acc = ensure(targetSeq, (String(p['targetKind'] ?? '') as ContextItemKind) || 'chat.message');
        if (acc.state !== 'quarantined') {
          acc.state = 'quarantined';
          const trigger = p['trigger'] === 'self-retraction' ? 'self-retraction' : p['trigger'] === 'human-override' ? 'human-override' : 'tally';
          acc.rejectionReason = String(p['rejectionReason'] ?? '') || latestReason(acc.flags);
          acc.history.push({ targetSeq, state: 'quarantined', trigger, at, seq: e.seq });
        }
        break;
      }
      case VETTING_EVENT_TYPES.restored: {
        const targetSeq = Number(p['targetSeq']);
        if (!Number.isFinite(targetSeq)) break;
        const acc = ensure(targetSeq, (String(p['targetKind'] ?? '') as ContextItemKind) || 'chat.message');
        acc.state = 'restored';
        acc.history.push({ targetSeq, state: 'restored', trigger: 'restore', decidedBy: resolveActor(e), at, seq: e.seq, ...reasonOf(p) });
        break;
      }
      case VETTING_EVENT_TYPES.override: {
        const targetSeq = Number(p['targetSeq']);
        if (!Number.isFinite(targetSeq)) break;
        const acc = ensure(targetSeq, (String(p['targetKind'] ?? '') as ContextItemKind) || 'chat.message');
        const decision = p['decision'] === 'restore' ? 'restore' : 'quarantine';
        acc.state = decision === 'restore' ? 'restored' : 'quarantined';
        if (decision === 'quarantine') acc.rejectionReason = String(p['reason'] ?? '') || latestReason(acc.flags);
        acc.history.push({ targetSeq, state: acc.state, trigger: 'human-override', decidedBy: resolveActor(e), at, seq: e.seq, ...reasonOf(p) });
        break;
      }
      default:
        break; // unknown/legacy events (incl. path.confidence.voted) never touch quarantine
    }
  }

  const itemList: ContextItemVetting[] = [...items.values()].map((acc) => ({
    targetSeq: acc.targetSeq,
    targetKind: acc.targetKind,
    poster: acc.poster,
    state: acc.state,
    tally: computeTally(acc.targetSeq, acc.votes),
    // Landfall Edge T185 (FR-050): the per-voter records were held in the
    // accumulator and discarded HERE, which is why the wrong-context section
    // could count votes but never name a voter. Sorted by `voterKey` — the key
    // the map is already keyed by — so a replay compares equal (Principle IV);
    // Map iteration is insertion-ordered and two replays insert identically, but
    // sorting STATES the guarantee rather than depending on it.
    votes: [...acc.votes.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v),
    flags: acc.flags,
    history: acc.history,
    ...(acc.rejectionReason ? { rejectionReason: acc.rejectionReason } : {}),
  }));

  const quarantinedSeqs = itemList.filter((i) => i.state === 'quarantined').map((i) => i.targetSeq);

  const incidentOpen = opts?.incidentOpen ?? deriveIncidentOpen(list);

  return { items: itemList, quarantinedSeqs, incidentOpen };
}

/** Fast membership check for the agent-context filter + feed filter. */
export function isQuarantined(projection: VettingProjection, seq: number): boolean {
  return projection.quarantinedSeqs.includes(seq);
}

/** Derive open/closed from the timeline (a resolved/closed status freezes vetting). */
function deriveIncidentOpen(events: VettingEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'status.changed') {
      const status = String((e.payload ?? {})['status'] ?? '').toLowerCase();
      if (status === 'resolved' || status === 'closed') return false;
      if (status === 'open' || status === 'investigating' || status === 'mitigating') return true;
    }
  }
  return true;
}
