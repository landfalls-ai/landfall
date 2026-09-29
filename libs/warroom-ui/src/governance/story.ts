// story.ts — one context item's whole history as one ordered list of steps
// (spec 20260929-201526-context-ledger-timeline, FR-010/FR-011/FR-012;
// research R6).
//
// It replaces three places the record used to live: the card, the separate
// positions list, and the nested "Positions, evidence and history" disclosure
// (which listed the same votes a second time). Each vote appears once, each
// step names who and when, agent evidence is marked as not counted, and the
// rules are sentences. Pure: no React.
import type { ActorDisplay, ContextItem, EntryTrail, FindingBar, PullChannel, ProposalBar, Transition } from '../api/governance';
import type { VettingActor } from '../api/vetting';
import { ownerName, refKey } from './format';

export type StoryKind =
  | 'proposed'
  | 'posting'
  | 'vote'
  | 'evidence'
  | 'verification'
  | 'accepted'
  | 'challenged'
  | 'removal-vote'
  | 'removed'
  | 'marked-invalid'
  | 'restored'
  | 'synced'
  | 'still-needed';

export interface StorySync {
  member: ActorDisplay;
  channel: PullChannel;
  at: string;
  /** The agent's label from the roster, when known. */
  agentLabel?: string;
}

export interface StoryStep {
  key: string;
  kind: StoryKind;
  /** Absent only for the trailing `still-needed` step. */
  at?: string;
  actor?: ActorDisplay;
  /** `for` supports the item; `against` opposes it (for a removal vote,
   * `against` is a vote to remove it). */
  stance?: 'for' | 'against';
  /** The sentence after the actor's name, or the whole sentence when there is
   * no actor. */
  text: string;
  /** A reason, a rule or an evidence summary. */
  detail?: string;
  /** Whether it counts toward the rule. Agent evidence never does. */
  counts?: boolean;
  channel?: string;
  /** `synced` only: each member's agent once, with its latest pull. */
  syncs?: StorySync[];
  /** `verification` only. */
  ok?: boolean;
}

const ORDER: Record<StoryKind, number> = {
  proposed: 0,
  posting: 1,
  vote: 2,
  evidence: 3,
  verification: 4,
  accepted: 5,
  challenged: 6,
  'removal-vote': 7,
  removed: 8,
  'marked-invalid': 8,
  restored: 9,
  synced: 10,
  'still-needed': 11,
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The acceptance rule as a sentence (FR-012). `author` is the proposer's
 * person, so "other than" can name them. */
export function ruleSentence(bar: FindingBar | ProposalBar, author?: string): string {
  if (bar.kind === 'majority') return `Accepted once ${bar.required} of ${plural(bar.joinedHumans, 'person', 'people')} in the room agree`;
  const who = author ? `other than ${author} ` : 'other than the author ';
  const n = bar.corroborators;
  let s = `Accepted once ${n === 1 ? '1 person' : `${n} people`} ${who}${n === 1 ? 'confirms' : 'confirm'}`;
  if (bar.requireMember) s += ', one of them an organization member';
  return s;
}

/** The engine's wording of the same rule, for a tooltip. */
export function ruleEngineText(bar: FindingBar | ProposalBar): string {
  if (bar.kind === 'majority') return `majority: ${bar.required} of ${bar.joinedHumans} joined humans`;
  const parts = [`corroborators ${bar.corroborators}`];
  if (bar.requireMember) parts.push('requires a member');
  if (bar.requireHuman) parts.push('requires a human in the chain');
  return parts.join(' · ');
}

/** How the item got in, as a sentence (FR-010). */
export function entrySentence(entry: EntryTrail, item?: Pick<ContextItem, 'positions'>): string {
  switch (entry.reason) {
    case 'bar-met': {
      // The contributions the server recorded, else the confirmations cast
      // by the time it entered (older entries carry no contributions).
      const from = entry.contributions.length > 0 ? entry.contributions : (item?.positions ?? []).filter((p) => Date.parse(p.at) <= Date.parse(entry.at));
      const n = new Set(from.filter((c) => !c.byPosting && c.position === 'support').map((c) => c.by.humanActorId + c.by.kind)).size;
      return n > 0 ? `${n === 1 ? '1 person' : `${n} people`} confirmed it` : 'Its rule was met';
    }
    case 'majority': {
      const s = entry.snapshot;
      return s ? `${s.humanFor} of ${plural(s.joinedHumanCount, 'person', 'people')} in the room agreed (${s.required} needed)` : 'A majority of the room agreed';
    }
    case 'human-override':
      return entry.overrideReason ? `Admitted directly by an admin: “${entry.overrideReason}”` : 'Admitted directly by an admin';
    case 'auto-verified':
      return 'Verified automatically against the data';
    case 'autonomous-mode':
      return 'Accepted by agents alone while autonomous mode was on';
    case 'grandfathered':
      return 'Entered before the admission gate was switched on';
    case 'gate-off':
      return 'Entered at once; the admission gate was off';
    case 'gate-shadow':
      return 'Entered at once; the admission gate was report-only';
    default:
      return 'Accepted';
  }
}

/** The person an item is attributed to: the human behind an agent, or the
 * human themselves. Used for "other than <author>" in the rule. */
export function authorPerson(a: ActorDisplay): string | undefined {
  return ownerName(a);
}

function voteText(item: ContextItem, stance: 'support' | 'oppose'): string {
  if (item.kind === 'proposal') return stance === 'support' ? 'supported it' : 'opposed it';
  return stance === 'support' ? 'confirmed it' : 'said it is not relevant';
}

/** An open challenge's flags, already windowed to after the latest restore
 * (`needs.ts` `openChallenge`). */
export interface StoryChallengeFlag {
  by: ActorDisplay;
  at: string;
  reason?: string;
}

export interface StoryOptions {
  /** This room's transitions; the ones about this item add what the item's
   * own fields cannot say (a finding marked invalid, review finding 4). */
  transitions?: readonly Transition[];
  /** `agentInstanceId` → label, from the roster (review finding 7). */
  agentLabels?: ReadonlyMap<string, string>;
  /** Flags of a challenge that has not removed the item (research R1). */
  openFlags?: readonly StoryChallengeFlag[];
}

/** Build the story of one item. */
export function buildItemStory(item: ContextItem, opts: StoryOptions = {}): StoryStep[] {
  const steps: StoryStep[] = [];
  const key = refKey(item.ref);
  steps.push({ key: 'proposed', kind: 'proposed', at: item.proposedAt, actor: item.proposer, text: item.kind === 'proposal' ? 'proposed a decision' : 'proposed it' });

  item.positions.forEach((p, i) => {
    if (p.byPosting) {
      const owner = ownerName(p.by);
      steps.push({ key: `pos-${i}`, kind: 'posting', at: p.at, stance: 'for', text: owner ? `Posting it counts as ${owner}’s vote` : 'Posting it counts as a vote', counts: true });
      return;
    }
    steps.push({
      key: `pos-${i}`,
      kind: 'vote',
      at: p.at,
      actor: p.by,
      stance: p.position === 'support' ? 'for' : 'against',
      text: voteText(item, p.position),
      detail: p.reason,
      counts: true,
      channel: p.castVia,
    });
  });

  item.signals.forEach((s, i) => {
    const parts = [`${Math.round(s.confidence * 100)}% confident`, plural(s.examinedArtifacts.length, 'artifact') + ' examined'];
    steps.push({
      key: `sig-${i}`,
      kind: 'evidence',
      at: s.at,
      actor: s.by,
      stance: s.position === 'support' ? 'for' : 'against',
      text: s.position === 'support' ? 'added evidence for it' : 'added evidence against it',
      detail: [parts.join(', '), s.reason ? `“${s.reason}”` : ''].filter(Boolean).join(' · '),
      counts: false,
    });
  });

  item.verifications.forEach((v, i) => {
    steps.push({
      key: `ver-${i}`,
      kind: 'verification',
      at: v.at,
      text: v.outcome === 'succeeded' ? 'Verified against the data' : 'Verification failed',
      detail: v.detail || v.descriptorRef,
      ok: v.outcome === 'succeeded',
    });
  });

  if (item.entry) {
    steps.push({ key: 'entry', kind: 'accepted', at: item.entry.at, text: 'Accepted into context', detail: entrySentence(item.entry, item) });
  }

  // `RemovalTrail.votes` is the item's whole vote list on every removal
  // (review finding 6): show each removal only the votes cast between its flag
  // and its removal, and never the same vote twice.
  const shownVotes = new Set<string>();
  item.removals.forEach((r, i) => {
    steps.push({ key: `rem-${i}-flag`, kind: 'challenged', at: r.flaggedAt, actor: r.flaggedBy, text: 'challenged it', detail: r.flagReason || undefined });
    const from = Date.parse(r.flaggedAt);
    const to = Date.parse(r.quarantinedAt);
    r.votes.forEach((v, j) => {
      const t = Date.parse(v.at);
      const vk = `${v.by.humanActorId}|${v.by.kind}|${v.at}`;
      if (shownVotes.has(vk) || (Number.isFinite(from) && t < from) || (Number.isFinite(to) && t > to)) return;
      shownVotes.add(vk);
      steps.push({
        key: `rem-${i}-v-${j}`,
        kind: 'removal-vote',
        at: v.at,
        actor: v.by,
        stance: v.stance === 'concur' ? 'against' : 'for',
        text: v.stance === 'concur' ? 'voted to remove it' : 'voted to keep it',
        detail: v.reason,
        counts: true,
      });
    });
    steps.push({ key: `rem-${i}`, kind: 'removed', at: r.quarantinedAt, text: 'Removed from context', detail: r.rejectionReason || removalTriggerText(r.trigger) });
    if (r.restored) {
      steps.push({ key: `rem-${i}-restored`, kind: 'restored', at: r.restored.at, actor: r.restored.by, text: 'restored it', detail: r.restored.reason });
    }
  });

  // A finding marked invalid (or decayed) goes back to waiting with its entry
  // intact and no removal record; its only trace is a `removed` transition
  // that matches no removal (review finding 4).
  const removalSeqs = new Set(item.removals.map((r) => r.quarantinedAtSeq));
  for (const t of opts.transitions ?? []) {
    if (t.kind !== 'removed' || !t.item || refKey(t.item) !== key || removalSeqs.has(t.seq)) continue;
    steps.push({ key: `invalid-${t.seq}`, kind: 'marked-invalid', at: t.at, text: 'Marked invalid, back to waiting' });
  }

  // An open challenge that has not removed the item yet (research R1).
  if (item.state === 'in-context') {
    (opts.openFlags ?? []).forEach((f, i) => {
      steps.push({ key: `open-flag-${i}`, kind: 'challenged', at: f.at, actor: f.by, text: 'challenged it', detail: f.reason || undefined });
    });
  }

  if (item.pulls.length > 0) {
    const latest = new Map<string, StorySync>();
    for (const p of item.pulls) {
      const k = `${p.member.humanActorId}|${p.channel}`;
      const cur = latest.get(k);
      const agentLabel = opts.agentLabels?.get(p.agentInstanceId);
      if (!cur || Date.parse(p.at) > Date.parse(cur.at)) latest.set(k, { member: p.member, channel: p.channel, at: p.at, ...(agentLabel ? { agentLabel } : {}) });
    }
    const syncs = [...latest.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    steps.push({ key: 'synced', kind: 'synced', at: syncs[0].at, text: 'Reached the agents', syncs });
  }

  // "Proposed" always opens the story, even when a clock skew or a gate-off
  // entry stamped something a moment earlier.
  steps.sort((a, b) => Number(b.kind === 'proposed') - Number(a.kind === 'proposed') || (Date.parse(a.at ?? '') || 0) - (Date.parse(b.at ?? '') || 0) || ORDER[a.kind] - ORDER[b.kind]);

  if (item.state === 'waiting') {
    steps.push({
      key: 'still-needed',
      kind: 'still-needed',
      text: item.taintedByToolError ? 'Cannot be accepted while it cites a failed tool call, whatever the votes' : `Waiting. ${ruleSentence(item.bar, authorPerson(item.proposer))}`,
    });
  } else if (item.state === 'rejected') {
    steps.push({ key: 'still-needed', kind: 'still-needed', text: 'Not accepted' });
  }
  return steps;
}

/** A vetting actor in the governance view's display shape. */
export function vettingActorDisplay(a: VettingActor): ActorDisplay {
  return {
    displayName: a.displayName || 'Participant',
    kind: a.kind ?? 'member',
    humanActorId: a.humanActorId,
    ...(a.kind === 'agent' && a.edgeAgentLabel ? { agentLabel: a.edgeAgentLabel } : {}),
  };
}

function removalTriggerText(trigger: string): string {
  if (trigger === 'self-retraction') return 'Its author retracted it';
  if (trigger === 'override') return 'Marked invalid by a person';
  return 'Enough people voted to remove it';
}

/** The channel a pull came through, in words. */
export function channelText(c: PullChannel | string | undefined): string {
  if (c === 'edge-companion') return 'Edge companion';
  if (c === 'connector') return 'Claude.ai connector';
  if (c === 'agent-session') return 'agent session';
  return 'agent';
}
