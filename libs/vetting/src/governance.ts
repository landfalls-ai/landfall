// governance.ts — Main-Context Governance Visibility
// (specs/20260903-101046-shared-context-governance; data-model.md §1–§3, §8).
//
// ONE READ MODEL OVER THREE EXISTING PROJECTIONS. Nothing here decides
// admission, quarantine or a verdict: `projectClaims` (feature 034),
// `projectVetting` (feature 029) and `projectProposals` (Landfall Edge) keep
// those rules, and this file only COMPOSES their outputs into the shape the war
// room's protected widget and the post-incident record render. If two views of
// "the main context" ever disagree, one of them stopped calling this.
//
// It lives beside the quorum code for the reason `index.ts` records for feature
// 034: two libs guarantee two quorum implementations.
//
// The ONE new event family it folds is `governance.pulled` (FR-014): a durable
// record that an agent session or Edge companion RECEIVED the main context.
// It is bookkeeping — never routed, never fed to an agent, never a presence
// signal — and its whole purpose is answering "does this investigator's harness
// have the current picture?" from the timeline alone (Principle IV).
import { GOVERNANCE_EVENT_TYPES, type PullChannel, type RetractionDeliveryMode } from '@landfall/contracts';

import { projectClaims, type ProjectClaimsOptions } from './claims';
import { CLAIM_EVENT_TYPES, VETTING_EVENT_TYPES } from './events';
import { PROPOSAL_EVENT_TYPES, projectProposals, requiredForMajority, tallyHumanVotes, type ProposalEntry } from './proposals';
import type {
  ActorRef,
  AdmissionPolicy,
  AdmissionTrigger,
  Claim,
  ClaimClass,
  ContextItemVetting,
  EvidenceLevel,
  GateMode,
  ParticipantKind,
  QuarantineTrigger,
  VettingEvent,
} from './types';
import { isHumanKind, onAuthorsSide, voterKey } from './types';
import { projectVetting } from './vetting';

export { GOVERNANCE_EVENT_TYPES };

// ---------------------------------------------------------------------------
// Shapes (data-model.md §1–§2)
// ---------------------------------------------------------------------------

export type ContextItemKind2 = 'finding' | 'proposal';
export type ContextItemState = 'waiting' | 'in-context' | 'removed' | 'rejected' | 'withdrawn';

/** Display attribution. NEVER a raw actor id on the wire (research R9). */
export interface ActorDisplay {
  displayName: string;
  kind: ParticipantKind;
  /** The agent label when the actor is an agent, so a reader can tell "Dana's
   * Claude Code session" from "Dana". */
  agentLabel?: string;
  /** The owning human's id — resolved to a name by the service, never rendered. */
  humanActorId: string;
}

export interface FindingBar {
  kind: 'corroboration';
  corroborators: number;
  requireMember: boolean;
  requireHuman: boolean;
  contradictions: number;
}
export interface ProposalBar {
  kind: 'majority';
  joinedHumans: number;
  required: number;
}

export interface GovernancePosition {
  by: ActorDisplay;
  position: 'support' | 'oppose';
  reason?: string;
  at: string;
  castVia?: string;
  /** 2026-09-28 (operator directive): the author's own vote, implied by
   * posting the finding. Counted in the tally as one "for"; it can never be the
   * vote that meets the bar on its own (the bar still needs `bar.corroborators`
   * voices other than the author). */
  byPosting?: true;
}
export interface GovernanceSignal {
  by: ActorDisplay;
  position: 'support' | 'oppose';
  confidence: number;
  examinedArtifacts: string[];
  reason?: string;
  at: string;
}
export interface GovernanceVerification {
  outcome: 'succeeded' | 'failed';
  descriptorRef: string;
  detail: string;
  by: 'verification-service';
  at: string;
}

export type EntryReason = AdmissionTrigger | 'majority' | 'gate-off' | 'gate-shadow';

export interface EntryTrail {
  at: string;
  atSeq: number;
  reason: EntryReason;
  requiredBar: FindingBar | ProposalBar;
  snapshot?: { joinedHumanCount: number; required: number; humanFor: number; humanAgainst: number };
  contributions: GovernancePosition[];
  verifiedBy: GovernanceVerification[];
  overriddenBy?: ActorDisplay;
  /** The admin's reason when `reason === 'human-override'` (feature 20260904-095747, D2). */
  overrideReason?: string;
}

export interface RemovalTrail {
  flaggedBy: ActorDisplay;
  flagReason: string;
  flaggedAt: string;
  votes: Array<{ by: ActorDisplay; stance: 'concur' | 'dissent'; reason?: string; at: string }>;
  quarantinedAt: string;
  quarantinedAtSeq: number;
  trigger: QuarantineTrigger;
  rejectionReason: string;
  restored?: { by: ActorDisplay; reason: string; at: string; atSeq: number };
}

export interface PullSummary {
  member: ActorDisplay;
  agentInstanceId: string;
  channel: PullChannel;
  at: string;
  throughSeq: number;
}

export type ContextItemRef = { kind: 'finding'; seq: number } | { kind: 'proposal'; proposalId: string; openedAtSeq: number; decidedAtSeq?: number };

export interface ContextItem {
  kind: ContextItemKind2;
  ref: ContextItemRef;
  /** The seq feature 029 flags: `claim.staged`'s seq, or `proposal.decided`'s. */
  anchorSeq: number;
  state: ContextItemState;
  statement: string;
  /** As written, line breaks kept (spec 20260929-230000); findings only. */
  statementText?: string;
  subject?: string;
  proposer: ActorDisplay;
  proposedAt: string;
  statedConfidence?: number;
  derivedLevel?: EvidenceLevel;
  claimClass?: ClaimClass;
  bar: FindingBar | ProposalBar;
  tally: { for: number; against: number; required: number; humanFor: number; humanAgainst: number };
  positions: GovernancePosition[];
  signals: GovernanceSignal[];
  verifications: GovernanceVerification[];
  entry?: EntryTrail;
  removals: RemovalTrail[];
  pulls: PullSummary[];
  /** Feature 20260920-132909 (US1/FR-004): true when this claim's evidence is
   * tainted by a failed tool call — visible to anyone deciding whether to
   * corroborate a still-waiting item, not just discoverable after the fact. */
  taintedByToolError?: boolean;
  closenessToDecision: number;
  /** The voter keys of everyone whose durable act contributed to this item —
   * author, corroborators, verifier-triggering staging — for FR-021's
   * "depends on" test. Internal to routing; not rendered. */
  contributorKeys: string[];
}

export interface RosterAgent {
  agentInstanceId: string;
  label?: string;
  channel?: PullChannel;
  lastPullAt?: string;
  lastPullThroughSeq?: number;
}
export interface RosterEntry {
  member: ActorDisplay;
  leaseLive: boolean;
  agents: RosterAgent[];
  current: boolean;
  behindSince?: string;
  noAgentBound: boolean;
}

export type TransitionKind = 'entered' | 'removed' | 'restored' | 'rejected' | 'withdrawn' | 'declared' | 'stage';
export interface Transition {
  seq: number;
  at: string;
  kind: TransitionKind;
  item?: ContextItemRef;
  label: string;
}

export interface GovernanceStatus {
  inContext: number;
  waiting: number;
  removed: number;
  lastChangeAt?: string;
  lastChangeSeq: number;
  gateMode: GateMode;
  gateEnabledAt?: string;
  declaredAt?: string;
  stage?: string;
  retractionMode?: RetractionDeliveryMode;
}

export interface GovernanceProjection {
  status: GovernanceStatus;
  items: ContextItem[];
  roster: RosterEntry[];
  transitions: Transition[];
  headSeq: number;
}

/** What the core-api caller folds from `JoinedHumansService.foldRoster`. */
export interface GovernanceRosterInput {
  members: Array<{ humanActorId: string; displayName: string; kind: ParticipantKind; leaseLive: boolean }>;
  /** FR-030's denominator size — the live-lease count. */
  joinedHumanCount: number;
}

export interface ProjectGovernanceOptions {
  gate?: { mode: GateMode; gateEnabledAt?: string; policy?: AdmissionPolicy };
  roster?: GovernanceRosterInput;
  now?: string;
  incidentOpen?: boolean;
  retractionMode?: RetractionDeliveryMode;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v ? v : fallback;
}
function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
function eventAt(e: VettingEvent | undefined): string {
  if (!e) return '';
  return str(e.payload?.['at']) || str(e.occurredAt);
}

/** Flattened payload actor → ActorRef (the `base()` shape every builder writes). */
function actorOf(p: Record<string, unknown> | undefined): ActorRef {
  return {
    humanActorId: str(p?.['humanActorId']),
    agentInstanceId: str(p?.['agentInstanceId']),
    edgeAgentLabel: str(p?.['edgeAgentLabel']) || undefined,
    displayName: str(p?.['displayName']) || undefined,
    kind: (p?.['kind'] as ParticipantKind | undefined) ?? undefined,
  };
}

export function displayOf(a: ActorRef | undefined): ActorDisplay {
  const kind: ParticipantKind = a?.kind === 'agent' ? 'agent' : a?.kind === 'guest' ? 'guest' : 'member';
  const name = a?.displayName || (kind === 'agent' ? 'Agent' : kind === 'guest' ? 'Guest' : 'Member');
  return {
    displayName: name,
    kind,
    ...(kind === 'agent' ? { agentLabel: a?.edgeAgentLabel || a?.displayName || 'agent' } : {}),
    humanActorId: a?.humanActorId ?? '',
  };
}

function isAnchorType(type: string): boolean {
  return type === CLAIM_EVENT_TYPES.staged || type === PROPOSAL_EVENT_TYPES.decided;
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

export function projectGovernance(events: readonly VettingEvent[], opts?: ProjectGovernanceOptions): GovernanceProjection {
  const list = [...(events ?? [])]
    .filter((e) => e && typeof e.type === 'string')
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const bySeq = new Map<number, VettingEvent>();
  for (const e of list) if (typeof e.seq === 'number') bySeq.set(e.seq, e);
  const headSeq = list.length ? (list[list.length - 1].seq ?? 0) : 0;

  const mode: GateMode = opts?.gate?.mode ?? 'on';
  const claimOpts: ProjectClaimsOptions = {
    gateEnabled: mode === 'on',
    ...(mode === 'shadow' ? { shadow: true } : {}),
    ...(opts?.gate?.gateEnabledAt ? { gateEnabledAt: opts.gate.gateEnabledAt } : {}),
    ...(opts?.gate?.policy ? { policy: opts.gate.policy } : {}),
    ...(opts?.now ? { now: opts.now } : {}),
    ...(opts?.incidentOpen !== undefined ? { engagementOpen: opts.incidentOpen } : {}),
  };
  const claims = projectClaims(list, claimOpts);
  const vetting = projectVetting(list, opts?.incidentOpen !== undefined ? { incidentOpen: opts.incidentOpen } : undefined);
  const proposals = projectProposals(list);

  const admitted = new Set(claims.admittedSeqs);
  const quarantined = new Set(vetting.quarantinedSeqs);
  const vettingBySeq = new Map<number, ContextItemVetting>();
  for (const it of vetting.items) vettingBySeq.set(it.targetSeq, it);

  // Side indexes the three projections do not carry.
  const verificationsBySeq = new Map<number, GovernanceVerification[]>();
  const pullsByPair = new Map<string, PullSummary>();
  const agentsByHuman = new Map<string, Map<string, RosterAgent>>();
  const joinedHumans = new Map<string, ActorDisplay>();
  let declaredAt: string | undefined;
  let stage: string | undefined;
  const rawTransitions: Transition[] = [];

  for (const e of list) {
    const p = e.payload ?? {};
    switch (e.type) {
      case CLAIM_EVENT_TYPES.verified: {
        const claimSeq = num(p['claimSeq']);
        if (claimSeq === undefined) break;
        const arr = verificationsBySeq.get(claimSeq) ?? [];
        arr.push({
          outcome: p['outcome'] === 'succeeded' ? 'succeeded' : 'failed',
          descriptorRef: str(p['descriptorRef']),
          detail: str(p['detail']),
          by: 'verification-service',
          at: eventAt(e),
        });
        verificationsBySeq.set(claimSeq, arr);
        break;
      }
      case GOVERNANCE_EVENT_TYPES.pulled: {
        const human = str(p['humanActorId']);
        const agent = str(p['agentInstanceId']);
        if (!human || !agent) break;
        const throughSeq = num(p['throughSeq']) ?? 0;
        // Feature 20260904-095747 (D8): the hosted connector's reads are a third
        // channel; anything else unknown still reads as an agent session.
        const channel: PullChannel = p['channel'] === 'edge-companion' ? 'edge-companion' : p['channel'] === 'connector' ? 'connector' : 'agent-session';
        const at = eventAt(e);
        const key = `${human}::${agent}`;
        const prev = pullsByPair.get(key);
        if (!prev || throughSeq >= prev.throughSeq) {
          pullsByPair.set(key, {
            member: displayOf({ humanActorId: human, agentInstanceId: '', displayName: joinedHumans.get(human)?.displayName ?? str(p['displayName']) ?? undefined, kind: joinedHumans.get(human)?.kind ?? 'member' }),
            agentInstanceId: agent,
            channel,
            at,
            throughSeq,
          });
        }
        const agents = agentsByHuman.get(human) ?? new Map<string, RosterAgent>();
        const a = agents.get(agent) ?? { agentInstanceId: agent, label: str(p['edgeAgentLabel']) || str(p['displayName']) || undefined };
        if (a.lastPullThroughSeq === undefined || throughSeq >= a.lastPullThroughSeq) {
          a.lastPullThroughSeq = throughSeq;
          a.lastPullAt = at;
          a.channel = channel;
        }
        agents.set(agent, a);
        agentsByHuman.set(human, agents);
        break;
      }
      case 'edge.participant.joined': {
        // EVERY `/edge/join` mints an `agentInstanceId` and stamps the HUMAN's
        // kind (`EdgeService.join`: a member's edge agent joins as `member`, a
        // guest's as `guest`; only a standalone agent identity is `agent`). So
        // the binding signal is the presence of an agent instance id, never the
        // kind — reading `kind === 'agent'` here left every member's agent
        // unbound (senior-review finding from the read-route worker).
        const actor = actorOf(p);
        if (!actor.humanActorId) break;
        if (actor.agentInstanceId) {
          const agents = agentsByHuman.get(actor.humanActorId) ?? new Map<string, RosterAgent>();
          if (!agents.has(actor.agentInstanceId)) {
            const label = actor.edgeAgentLabel || (actor.kind === 'agent' ? actor.displayName : undefined);
            agents.set(actor.agentInstanceId, { agentInstanceId: actor.agentInstanceId, ...(label ? { label } : {}) });
          }
          agentsByHuman.set(actor.humanActorId, agents);
        }
        if (actor.kind !== 'agent' && !joinedHumans.has(actor.humanActorId)) {
          joinedHumans.set(actor.humanActorId, displayOf(actor));
        }
        break;
      }
      case 'incident.opened':
      case 'incident.triggered': {
        // A web-declared incident carries `incident.opened`; a trigger-created
        // one (PagerDuty, Datadog, …) carries `incident.triggered`. Either is
        // the declaration for FR-022; the first wins.
        if (declaredAt) break;
        declaredAt = eventAt(e);
        rawTransitions.push({ seq: e.seq ?? 0, at: eventAt(e), kind: 'declared', label: 'Incident declared' });
        break;
      }
      case 'stage.changed': {
        const s = str(p['stage']);
        if (s) {
          stage = s;
          rawTransitions.push({ seq: e.seq ?? 0, at: eventAt(e), kind: 'stage', label: `Stage: ${s}` });
        }
        break;
      }
      default:
        break;
    }
  }

  const items: ContextItem[] = [];

  // ---- findings -----------------------------------------------------------
  for (const claim of claims.claims) {
    items.push(findingItem(claim, { admitted, quarantined, vettingBySeq, verificationsBySeq, bySeq, mode, gateEnabledAt: opts?.gate?.gateEnabledAt }));
  }

  // ---- proposals ----------------------------------------------------------
  const denominator = opts?.roster?.joinedHumanCount ?? 0;
  for (const entry of proposals) {
    items.push(proposalItem(entry, { quarantined, vettingBySeq, bySeq, denominator }));
  }

  // ---- pulls onto items ---------------------------------------------------
  const pulls = [...pullsByPair.values()];
  for (const it of items) {
    if (!it.entry) continue;
    const enteredAt = it.entry.atSeq;
    const latestByMember = new Map<string, PullSummary>();
    for (const pl of pulls) {
      if (pl.throughSeq < enteredAt) continue;
      const prev = latestByMember.get(pl.member.humanActorId);
      if (!prev || pl.throughSeq > prev.throughSeq || (pl.throughSeq === prev.throughSeq && pl.at > prev.at)) {
        latestByMember.set(pl.member.humanActorId, pl);
      }
    }
    it.pulls = [...latestByMember.values()].sort((a, b) => (a.member.humanActorId < b.member.humanActorId ? -1 : 1));
  }

  // ---- transitions --------------------------------------------------------
  const transitions: Transition[] = [...rawTransitions];
  for (const it of items) {
    if (it.entry) {
      transitions.push({ seq: it.entry.atSeq, at: it.entry.at, kind: 'entered', item: it.ref, label: `Entered: ${short(it.statement)}` });
    }
    for (const r of it.removals) {
      transitions.push({ seq: r.quarantinedAtSeq, at: r.quarantinedAt, kind: 'removed', item: it.ref, label: `Removed: ${short(it.statement)}` });
      if (r.restored) {
        transitions.push({ seq: r.restored.atSeq, at: r.restored.at, kind: 'restored', item: it.ref, label: `Restored: ${short(it.statement)}` });
      }
    }
    if (it.kind === 'finding') {
      const claim = claims.claims.find((c) => c.seq === it.anchorSeq);
      for (const h of claim?.history ?? []) {
        if (h.state === 'staged' && h.seq !== undefined && it.entry) {
          transitions.push({ seq: h.seq, at: h.at, kind: 'removed', item: it.ref, label: `Returned to staging: ${short(it.statement)}` });
        }
        if (h.state === 'withdrawn' && h.seq !== undefined) {
          transitions.push({ seq: h.seq, at: h.at, kind: 'withdrawn', item: it.ref, label: 'Withdrawn' });
        }
      }
    } else {
      const ref = it.ref;
      if (ref.kind !== 'proposal') continue;
      if (it.state === 'rejected' && ref.decidedAtSeq !== undefined) {
        transitions.push({ seq: ref.decidedAtSeq, at: eventAt(bySeq.get(ref.decidedAtSeq)), kind: 'rejected', item: ref, label: `Rejected: ${short(it.statement)}` });
      }
      if (it.state === 'withdrawn') {
        const w = list.find((e) => e.type === PROPOSAL_EVENT_TYPES.withdrawn && str(e.payload?.['proposalId']) === ref.proposalId);
        if (w) transitions.push({ seq: w.seq ?? 0, at: eventAt(w), kind: 'withdrawn', item: ref, label: 'Withdrawn' });
      }
    }
  }
  transitions.sort((a, b) => a.seq - b.seq || a.kind.localeCompare(b.kind));

  const changes = transitions.filter((t) => t.kind === 'entered' || t.kind === 'removed' || t.kind === 'restored');
  const last = changes.length ? changes[changes.length - 1] : undefined;
  const lastChangeSeq = last?.seq ?? 0;

  // ---- roster -------------------------------------------------------------
  const roster: RosterEntry[] = [];
  const members = [...(opts?.roster?.members ?? [...joinedHumans.values()].map((m) => ({ humanActorId: m.humanActorId, displayName: m.displayName, kind: m.kind, leaseLive: true })))];
  // Feature 20260904-095747 (D8, review finding 21): a member whose only agent
  // activity is a pull (the hosted connector never joins) is still a member
  // whose harness has the main context — list them, with no live lease.
  const listed = new Set(members.map((m) => m.humanActorId));
  for (const pull of pullsByPair.values()) {
    const id = pull.member.humanActorId;
    if (listed.has(id)) continue;
    listed.add(id);
    members.push({ humanActorId: id, displayName: pull.member.displayName, kind: pull.member.kind, leaseLive: false });
  }
  for (const m of members) {
    const agents = [...(agentsByHuman.get(m.humanActorId)?.values() ?? [])].sort((a, b) => (a.agentInstanceId < b.agentInstanceId ? -1 : 1));
    const best = agents.reduce<number | undefined>((acc, a) => (a.lastPullThroughSeq !== undefined && (acc === undefined || a.lastPullThroughSeq > acc) ? a.lastPullThroughSeq : acc), undefined);
    const hasPull = best !== undefined;
    const current = hasPull && best >= lastChangeSeq;
    roster.push({
      member: { displayName: m.displayName, kind: m.kind, humanActorId: m.humanActorId },
      leaseLive: m.leaseLive,
      agents,
      current,
      ...(!current && hasPull && last ? { behindSince: last.at } : {}),
      noAgentBound: agents.length === 0,
    });
  }
  roster.sort((a, b) => (a.member.humanActorId < b.member.humanActorId ? -1 : 1));

  // ---- ordering (FR-009) --------------------------------------------------
  const rank: Record<ContextItemState, number> = { waiting: 0, 'in-context': 1, removed: 2, rejected: 3, withdrawn: 4 };
  items.sort((a, b) => {
    if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
    if (a.state === 'waiting') {
      if (b.closenessToDecision !== a.closenessToDecision) return b.closenessToDecision - a.closenessToDecision;
      return a.proposedAt < b.proposedAt ? -1 : a.proposedAt > b.proposedAt ? 1 : a.anchorSeq - b.anchorSeq;
    }
    if (a.state === 'in-context') return (b.entry?.atSeq ?? 0) - (a.entry?.atSeq ?? 0);
    return a.anchorSeq - b.anchorSeq;
  });

  const status: GovernanceStatus = {
    inContext: items.filter((i) => i.state === 'in-context').length,
    waiting: items.filter((i) => i.state === 'waiting').length,
    removed: items.filter((i) => i.state === 'removed').length,
    ...(last ? { lastChangeAt: last.at } : {}),
    lastChangeSeq,
    gateMode: mode,
    ...(opts?.gate?.gateEnabledAt ? { gateEnabledAt: opts.gate.gateEnabledAt } : {}),
    ...(declaredAt ? { declaredAt } : {}),
    ...(stage ? { stage } : {}),
    ...(opts?.retractionMode ? { retractionMode: opts.retractionMode } : {}),
  };

  return { status, items, roster, transitions, headSeq };
}

function short(s: string): string {
  const t = (s ?? '').trim();
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}

interface FindingCtx {
  admitted: Set<number>;
  quarantined: Set<number>;
  vettingBySeq: Map<number, ContextItemVetting>;
  verificationsBySeq: Map<number, GovernanceVerification[]>;
  bySeq: Map<number, VettingEvent>;
  mode: GateMode;
  gateEnabledAt?: string;
}

function findingItem(claim: Claim, ctx: FindingCtx): ContextItem {
  const stagedEvent = ctx.bySeq.get(claim.seq);
  const stagedPayload = stagedEvent?.payload ?? {};
  const authorKey = voterKey(claim.author);
  // Feature 20260904-095747 (D1/D3, FR-004): the human an AGENT author acts
  // for is excluded from the tally exactly as `admission.ts` excludes them
  // from the bar, so the card's "0 for" and the bar's "needs a corroborator
  // other than you" can never disagree. 2026-09-29: so is an agent acting for
  // the person who staged it by hand (`onAuthorsSide`, the one rule).
  const positions: GovernancePosition[] = (claim.positions ?? [])
    .filter((c) => !onAuthorsSide(c.actor, claim.author))
    .map((c) => ({ by: displayOf(c.actor), position: c.position === 'corroborate' ? 'support' : 'oppose', ...(c.reason ? { reason: c.reason } : {}), at: c.at }));
  const verifications = ctx.verificationsBySeq.get(claim.seq) ?? [];
  const bar: FindingBar = {
    kind: 'corroboration',
    corroborators: claim.outcome?.requiredBar.corroborators ?? 1,
    requireMember: claim.outcome?.requiredBar.requireMemberCorroborator ?? false,
    requireHuman: claim.outcome?.requiredBar.requireHumanInChain ?? true,
    contradictions: claim.contradicts.length,
  };
  const supporters = positions.filter((p) => p.position === 'support');
  const opposers = positions.filter((p) => p.position === 'oppose');
  // 2026-09-28 (operator directive): whoever posted a finding has voted for it.
  // The author's vote is shown and counted as the first "for", so the card
  // reads "1 for" the moment a finding is posted, and `required` is the author
  // plus the voices the class bar asks for. The bar itself is unchanged: the
  // author can never be the vote that admits their own claim, so every
  // finding still needs someone other than its author to agree.
  const authorVote: GovernancePosition = { by: displayOf(claim.author), position: 'support', reason: 'posted it', at: claim.at, byPosting: true };
  const voters: GovernancePosition[] = claim.state === 'withdrawn' ? positions : [authorVote, ...positions];
  const tally = {
    for: supporters.length + (claim.state === 'withdrawn' ? 0 : 1),
    against: opposers.length,
    required: bar.corroborators + 1,
    humanFor: supporters.filter((p) => isHumanKind(p.by.kind)).length + (claim.state !== 'withdrawn' && isHumanKind(authorVote.by.kind) ? 1 : 0),
    humanAgainst: opposers.filter((p) => isHumanKind(p.by.kind)).length,
  };

  const everAdmitted = ctx.admitted.has(claim.seq) || claim.history.some((h) => h.state === 'admitted');
  let state: ContextItemState;
  if (claim.state === 'withdrawn') state = 'withdrawn';
  else if (everAdmitted && ctx.quarantined.has(claim.seq)) state = 'removed';
  else if (ctx.admitted.has(claim.seq)) state = 'in-context';
  else state = 'waiting';

  let entry: EntryTrail | undefined;
  if (everAdmitted) {
    const admittedDecisions = claim.history.filter((h) => h.state === 'admitted');
    const lastAdmitted = admittedDecisions.length ? admittedDecisions[admittedDecisions.length - 1] : undefined;
    // No materialized `claim.admitted` and the gate not enforcing means the
    // claim passed through: say so in words (FR-011), rather than echoing the
    // pass-through fold's own `grandfathered` label, which is about the gate
    // being ON with an earlier staging time.
    const trigger: EntryReason = lastAdmitted
      ? (lastAdmitted.trigger as AdmissionTrigger)
      : ctx.mode === 'shadow'
        ? 'gate-shadow'
        : ctx.mode === 'off'
          ? 'gate-off'
          : claim.outcome?.trigger ?? 'bar-met';
    entry = {
      at: lastAdmitted?.at || claim.at,
      atSeq: lastAdmitted?.seq ?? claim.seq,
      reason: trigger,
      requiredBar: bar,
      contributions: supporters,
      verifiedBy: verifications,
      ...(lastAdmitted?.decidedBy ? { overriddenBy: displayOf(lastAdmitted.decidedBy) } : {}),
      // Feature 20260904-095747 (D2): the admin's reason for a direct admission.
      ...(lastAdmitted?.reason ? { overrideReason: lastAdmitted.reason } : {}),
    };
  }

  const removals = removalsFor(ctx.vettingBySeq.get(claim.seq), everAdmitted, ctx.bySeq);
  const contributorKeys = [authorKey, ...supporters.map((p) => voterKey({ humanActorId: p.by.humanActorId, agentInstanceId: '', kind: p.by.kind }))];

  const statedConfidence = num(stagedPayload['confidence']);
  return {
    kind: 'finding',
    ref: { kind: 'finding', seq: claim.seq },
    anchorSeq: claim.seq,
    state,
    statement: state === 'withdrawn' ? '' : claim.statement,
    ...(claim.statementText && state !== 'withdrawn' ? { statementText: claim.statementText } : {}),
    proposer: displayOf(claim.author),
    proposedAt: claim.at,
    ...(statedConfidence !== undefined ? { statedConfidence } : {}),
    ...(claim.outcome?.level ? { derivedLevel: claim.outcome.level } : {}),
    claimClass: claim.class,
    bar,
    tally,
    positions: state === 'withdrawn' ? [] : voters,
    signals: [],
    verifications,
    ...(entry ? { entry } : {}),
    removals,
    pulls: [],
    ...(claim.outcome?.shortfall?.missing?.toolErrorTaint ? { taintedByToolError: true } : {}),
    closenessToDecision: state === 'waiting' ? Math.min(1, bar.corroborators > 0 ? Math.max(0, supporters.length - tally.against) / bar.corroborators : 1) : 1,
    contributorKeys: [...new Set(contributorKeys)].sort(),
  };
}

interface ProposalCtx {
  quarantined: Set<number>;
  vettingBySeq: Map<number, ContextItemVetting>;
  bySeq: Map<number, VettingEvent>;
  denominator: number;
}

function proposalItem(entry: ProposalEntry, ctx: ProposalCtx): ContextItem {
  const opened = ctx.bySeq.get(entry.openedAtSeq);
  const openedActor: ActorRef = {
    humanActorId: entry.openedBy.humanActorId,
    agentInstanceId: str(opened?.payload?.['agentInstanceId']),
    displayName: entry.openedBy.displayName,
    edgeAgentLabel: str(opened?.payload?.['edgeAgentLabel']) || undefined,
    kind: entry.openedBy.kind as ParticipantKind,
  };
  const t = tallyHumanVotes(entry);
  const snapshot = entry.decidedSnapshot;
  const joinedHumans = snapshot?.joinedHumanCount ?? ctx.denominator;
  const required = snapshot?.required ?? requiredForMajority(joinedHumans);
  const bar: ProposalBar = { kind: 'majority', joinedHumans, required };
  // FR-008: one ACTIVE position per human, the latest replacing the earlier —
  // `projectProposals` keeps every `proposal.voted` row in `entry.votes` (the
  // record needs them) and `tallyPositions` collapses them; the view must
  // collapse the same way or a changed mind reads as two voters.
  const latestByVoter = new Map<string, (typeof entry.votes)[number]>();
  for (const v of [...entry.votes].sort((a, b) => a.seq - b.seq)) latestByVoter.set(voterKey(v.actor), v);
  const activeVotes = [...latestByVoter.values()].sort((a, b) => a.seq - b.seq);
  const positions: GovernancePosition[] = activeVotes.map((v) => ({
    by: displayOf(v.actor),
    position: v.position,
    ...(v.reason ? { reason: v.reason } : {}),
    at: v.at ?? eventAt(ctx.bySeq.get(v.seq)),
    ...(v.castVia ? { castVia: v.castVia } : {}),
  }));
  const signals: GovernanceSignal[] = entry.signals.map((s) => ({
    by: displayOf(s.actor),
    position: s.position,
    confidence: s.confidence,
    examinedArtifacts: s.examinedArtifacts,
    ...(s.reason ? { reason: s.reason } : {}),
    at: s.at ?? eventAt(ctx.bySeq.get(s.seq)),
  }));
  const anchorSeq = entry.decidedAtSeq ?? entry.openedAtSeq;
  const accepted = entry.state === 'accepted';
  let state: ContextItemState;
  if (entry.state === 'withdrawn') state = 'withdrawn';
  else if (entry.state === 'rejected') state = 'rejected';
  else if (accepted && ctx.quarantined.has(anchorSeq)) state = 'removed';
  else if (accepted) state = 'in-context';
  else state = 'waiting';

  const tally = { for: t.support, against: t.oppose, required, humanFor: t.byKind.member + t.byKind.guest, humanAgainst: t.oppose };
  let entryTrail: EntryTrail | undefined;
  if (accepted && entry.decidedAtSeq !== undefined) {
    entryTrail = {
      at: eventAt(ctx.bySeq.get(entry.decidedAtSeq)),
      atSeq: entry.decidedAtSeq,
      reason: 'majority',
      requiredBar: bar,
      ...(snapshot ? { snapshot: { joinedHumanCount: snapshot.joinedHumanCount, required: snapshot.required, humanFor: snapshot.humanFor, humanAgainst: snapshot.humanAgainst } } : {}),
      contributions: positions.filter((p) => p.position === 'support'),
      verifiedBy: [],
    };
  }
  const removals = removalsFor(ctx.vettingBySeq.get(anchorSeq), accepted, ctx.bySeq);
  const statedConfidence = signals.length ? Math.max(...signals.map((s) => s.confidence)) : undefined;
  const firstSignal = signals.find((s) => s.position === 'support');
  const contributorKeys = [voterKey(openedActor), ...activeVotes.filter((v) => v.position === 'support').map((v) => voterKey(v.actor))];

  return {
    kind: 'proposal',
    ref: { kind: 'proposal', proposalId: entry.proposalId, openedAtSeq: entry.openedAtSeq, ...(entry.decidedAtSeq !== undefined ? { decidedAtSeq: entry.decidedAtSeq } : {}) },
    anchorSeq,
    state,
    statement: state === 'withdrawn' ? '' : entry.statement,
    subject: entry.subject,
    proposer: displayOf(openedActor),
    proposedAt: eventAt(opened),
    ...(firstSignal ? { statedConfidence: firstSignal.confidence } : statedConfidence !== undefined ? { statedConfidence } : {}),
    bar,
    tally,
    positions: state === 'withdrawn' ? [] : positions,
    signals: state === 'withdrawn' ? [] : signals,
    verifications: [],
    ...(entryTrail ? { entry: entryTrail } : {}),
    removals,
    pulls: [],
    closenessToDecision: state === 'waiting' ? (required > 0 ? Math.min(1, Math.max(tally.for, tally.against) / required) : 0) : 1,
    contributorKeys: [...new Set(contributorKeys)].sort(),
  };
}

/** Feature 029's flag → vote → quarantine → restore trail, as removals of a
 * main-context item. Only meaningful for an item that was ever IN context; a
 * quarantined *staged* claim is simply still out (research R2, plan Risks). */
function removalsFor(v: ContextItemVetting | undefined, everIn: boolean, bySeq: Map<number, VettingEvent>): RemovalTrail[] {
  if (!v || !everIn) return [];
  const out: RemovalTrail[] = [];
  const votes = (v.votes ?? []).map((vote) => ({ by: displayOf(vote.actor), stance: vote.stance, ...(vote.reason ? { reason: vote.reason } : {}), at: vote.at }));
  const history = v.history;
  // `projectVetting` DERIVES a quarantine the moment the tally crosses (on the
  // deciding vote) and then ignores the materialized `context.quarantined`
  // because the state already is `quarantined`, so the history entry can carry
  // no seq. The seq the timeline strip and the pull dedupe need is the
  // materialized event's when there is one, else the deciding vote's.
  const materialized = [...bySeq.values()].filter(
    (e) => (e.type === VETTING_EVENT_TYPES.quarantined || e.type === VETTING_EVENT_TYPES.restored || e.type === VETTING_EVENT_TYPES.voted) && num(e.payload?.['targetSeq']) === v.targetSeq,
  );
  const seqFor = (at: string, types: string[]): number => {
    const exact = materialized.find((e) => types.includes(e.type) && eventAt(e) >= at);
    if (exact?.seq !== undefined) return exact.seq;
    const before = [...materialized].reverse().find((e) => eventAt(e) <= at);
    return before?.seq ?? 0;
  };
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (h.state !== 'quarantined') continue;
    const flag = [...v.flags].reverse().find((f) => f.at <= h.at) ?? v.flags[0];
    const restore = history.slice(i + 1).find((r) => r.state === 'restored');
    out.push({
      flaggedBy: displayOf(flag?.actor),
      flagReason: flag?.reason ?? '',
      flaggedAt: flag?.at ?? h.at,
      votes,
      quarantinedAt: h.at,
      quarantinedAtSeq: h.seq ?? seqFor(h.at, [VETTING_EVENT_TYPES.quarantined]),
      trigger: h.trigger,
      rejectionReason: v.rejectionReason ?? flag?.reason ?? '',
      ...(restore
        ? { restored: { by: displayOf(restore.decidedBy), reason: restore.reason ?? '', at: restore.at, atSeq: restore.seq ?? seqFor(restore.at, [VETTING_EVENT_TYPES.restored]) } }
        : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The cheap fold the pull recorder needs (FR-014 dedupe): the seq of the last
// main-context CHANGE. Same rules as the full projection's `lastChangeSeq`, but
// without building items — it runs on every agent read.
// ---------------------------------------------------------------------------

export function lastMainContextChangeSeq(events: readonly VettingEvent[], opts?: { gateEnabled?: boolean }): number {
  const gateEnabled = opts?.gateEnabled ?? true;
  const anchors = new Set<number>();
  let last = 0;
  const list = [...(events ?? [])].filter((e) => e && typeof e.type === 'string').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  for (const e of list) {
    const seq = e.seq ?? 0;
    const p = e.payload ?? {};
    if (isAnchorType(e.type)) anchors.add(seq);
    switch (e.type) {
      case CLAIM_EVENT_TYPES.staged:
        if (!gateEnabled) last = Math.max(last, seq);
        break;
      case CLAIM_EVENT_TYPES.admitted:
      case CLAIM_EVENT_TYPES.demoted:
        last = Math.max(last, seq);
        break;
      case PROPOSAL_EVENT_TYPES.decided:
        if (p['verdict'] === 'accepted') last = Math.max(last, seq);
        break;
      case VETTING_EVENT_TYPES.quarantined:
      case VETTING_EVENT_TYPES.restored: {
        const target = num(p['targetSeq']);
        if (target !== undefined && anchors.has(target)) last = Math.max(last, seq);
        break;
      }
      default:
        break;
    }
  }
  return last;
}

// ---------------------------------------------------------------------------
// Post-incident record section (data-model.md §8, FR-026)
// ---------------------------------------------------------------------------

export interface MainContextSectionEntry {
  kind: ContextItemKind2;
  statement: string;
  proposedBy: string;
  proposedByKind: ParticipantKind;
  proposedAt: string;
  entry?: {
    at: string;
    reason: EntryReason;
    votedBy: Array<{ by: string; kind: ParticipantKind; position: 'support' | 'oppose'; reason?: string }>;
    verifiedBy: Array<{ outcome: 'succeeded' | 'failed'; at: string }>;
    overriddenBy?: string;
  /** The admin's reason (feature 20260904-095747, D2). */
  overrideReason?: string;
  };
  pulledBy: Array<{ by: string; channel: PullChannel; at: string }>;
  removals: Array<{
    flaggedBy: string;
    reason: string;
    votedOutBy: Array<{ by: string; kind: ParticipantKind; reason?: string }>;
    at: string;
    restored?: { by: string; at: string };
  }>;
  finalState: ContextItemState;
}

export interface MainContextSection {
  entries: MainContextSectionEntry[];
  /** Withdrawn items — a COUNT only, never content (mirrors FR-034 of feature 034). */
  withdrawnCount: number;
  note?: string;
}

export function buildMainContextSection(projection: GovernanceProjection): MainContextSection {
  const entries: MainContextSectionEntry[] = [];
  let withdrawnCount = 0;
  for (const it of projection.items) {
    if (it.state === 'withdrawn') {
      withdrawnCount += 1;
      continue;
    }
    entries.push({
      kind: it.kind,
      statement: it.statement,
      proposedBy: it.proposer.displayName,
      proposedByKind: it.proposer.kind,
      proposedAt: it.proposedAt,
      ...(it.entry
        ? {
            entry: {
              at: it.entry.at,
              reason: it.entry.reason,
              votedBy: it.positions.filter((p) => !p.byPosting).map((p) => ({ by: p.by.displayName, kind: p.by.kind, position: p.position, ...(p.reason ? { reason: p.reason } : {}) })),
              verifiedBy: it.entry.verifiedBy.map((v) => ({ outcome: v.outcome, at: v.at })),
              ...(it.entry.overriddenBy ? { overriddenBy: it.entry.overriddenBy.displayName } : {}), ...(it.entry.overrideReason ? { overrideReason: it.entry.overrideReason } : {}),
            },
          }
        : {}),
      pulledBy: it.pulls.map((p) => ({ by: p.member.displayName, channel: p.channel, at: p.at })),
      removals: it.removals.map((r) => ({
        flaggedBy: r.flaggedBy.displayName,
        reason: r.rejectionReason || r.flagReason,
        votedOutBy: r.votes.filter((v) => v.stance === 'concur').map((v) => ({ by: v.by.displayName, kind: v.by.kind, ...(v.reason ? { reason: v.reason } : {}) })),
        at: r.quarantinedAt,
        ...(r.restored ? { restored: { by: r.restored.by.displayName, at: r.restored.at } } : {}),
      })),
      finalState: it.state,
    });
  }
  return {
    entries,
    withdrawnCount,
    ...(entries.length === 0 ? { note: 'No item entered the shared context.' } : {}),
  };
}
