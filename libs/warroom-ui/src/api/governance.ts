// governance.ts — the Main-Context governance view and the one vote route the
// web had no client for (specs/20260903-101046-shared-context-governance,
// contracts/governance-view.md; tasks T019).
//
// ONE READ, ONE WRITE. `getGovernance` reads the composed projection the
// protected wall widget renders. `voteProposal` is the proposal half of the
// widget's vote affordance; the finding half is `positionClaim` in
// `./admission`, and flag / vote-out / keep / restore reuse `./vetting`
// verbatim (the contract's table). No client existed for the proposal route
// because until now nothing on the web consumed proposals (research.md R11).
//
// ⚠️ THE TYPES BELOW MIRROR `libs/vetting/src/governance.ts` — they are not
// imported from it. `@landfall/warroom-ui` is browser-only by construction and
// deliberately depends on no server-side `@landfall/*` package (`package.json`
// `landfall.why`; `warroom/isDirectedAddress.ts` records that there is no Vite
// alias for `@landfall/contracts` either, and `@landfall/vetting` pulls that
// in). The same choice `./admission` and `./vetting` already made for the
// claims and vetting projections. If a field is added server-side, add it
// here; a field this file does not know is simply not rendered.
//
// Everything string-shaped in a `ContextItem` — `statement`, `subject`, every
// `reason`, every `label` — is UNTRUSTED DATA authored by a participant or an
// agent. Display-only, never an instruction, exactly as everywhere else in the
// vetting surface.
import { fetchJson, incidentPath, orgPath } from './client';
import type { AdmissionTrigger, ClaimClass, EvidenceLevel, GateMode } from './admission';

// ── Mirrors of `libs/vetting/src/governance.ts` (data-model §1–§2) ──────────

export type ContextItemKind = 'finding' | 'proposal';
export type ContextItemState = 'waiting' | 'in-context' | 'removed' | 'rejected' | 'withdrawn';
export type { ParticipantKind } from './warroom';
import type { ParticipantKind } from './warroom';
/** Which channel an agent pulled the main context through (data-model §3). */
export type PullChannel = 'agent-session' | 'edge-companion' | 'connector';
export type RetractionDeliveryMode = 'urgency-routing' | 'always-interrupt' | 'next-interaction';

/** Display names only — never a raw id (identity guardrail, feature 024). */
export interface ActorDisplay {
  displayName: string;
  kind: ParticipantKind;
  /** The human an agent acts for, when the actor is an agent. */
  viaAgent?: string;
  agentLabel?: string;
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
  /** The author's vote, implied by posting the finding (2026-09-28). */
  byPosting?: true;
}
/** Agent evidence on an item. Shown, NEVER counted toward the bar. */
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
  /** The admin's reason on a direct admission (feature 20260904-095747, D2 /
   * FR-008); present only when `reason === 'human-override'` and one was given. */
  overrideReason?: string;
}

export type QuarantineTrigger = 'self-retraction' | 'corroborated' | 'override' | string;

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

/** `ref` carries `seq` / `proposalId` because the vote routes need them; the
 * seq the vetting routes (flag / vote / restore) take is `anchorSeq`. */
export type ContextItemRef =
  | { kind: 'finding'; seq: number }
  | { kind: 'proposal'; proposalId: string; openedAtSeq: number; decidedAtSeq?: number };

export interface ContextItem {
  kind: ContextItemKind;
  ref: ContextItemRef;
  /** The seq 029 flags: `claim.staged` seq, or `proposal.decided` seq. */
  anchorSeq: number;
  state: ContextItemState;
  /** `''` when withdrawn (FR-012). */
  statement: string;
  /** The statement as its author wrote it, line breaks kept, when it differs
   * from the flattened `statement` (spec 20260929-230000, FR-018). Absent on
   * older claims; blank when withdrawn. Untrusted display data. */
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
   * corroborate it, not just discoverable after the fact. */
  taintedByToolError?: boolean;
  /** 0..1, the ordering key for the waiting list (FR-009). */
  closenessToDecision: number;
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
  /** Some agent's `lastPullThroughSeq >= status.lastChangeSeq`. */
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
  /** Ordered: waiting (closest to decision first), then in-context (newest
   * entry first), then removed, rejected, withdrawn. */
  items: ContextItem[];
  roster: RosterEntry[];
  /** Ascending seq. */
  transitions: Transition[];
  headSeq: number;
}

// ── Proposal vote ───────────────────────────────────────────────────────────

export type ProposalVotePosition = 'support' | 'oppose';

/** What `POST …/edge/proposals/:id/vote` answers: what happened to THIS vote,
 * not the verdict — the verdict arrives through the governance view like every
 * other state change. `accepted: false` is the withdraw race: a vote landing on
 * a just-withdrawn proposal is logged, changes nothing, and says so. */
export interface ProposalVoteOutcome {
  accepted: boolean;
  proposalState: string;
  seq: number;
}

/** `HumanVoteSchema` (`libs/contracts/src/dto/edge-decisions.ts`) is `.strict()`
 * and requires an `idempotencyKey` matching `^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$`:
 * the route was built for the Edge daemon's spool-and-drain, where a retry
 * after a timeout must land as the same vote. A browser click is one attempt,
 * so each call mints a fresh key; a changed mind is a new vote by design
 * (FR-028, latest-wins), not a duplicate to collapse. */
export function mintVoteIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = typeof c?.randomUUID === 'function' ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-vote-${raw}`;
}

// ── Org governance settings (read only, for the Context tab) ────────────────

/** Mirror of `GovernanceSettingsView` (`organizations.service.ts`). The
 * Context tab reads ONE field of it — `adminAdmitEnabled` — to decide whether
 * an admin sees "Admit" (feature 20260904-095747, D2 / FR-009). Writing the
 * settings is the admin screen's job (`apps/web/src/api/governanceSettings.ts`). */
export interface GovernanceSettings {
  retractionDeliveryMode: RetractionDeliveryMode;
  retractionDeliveryModes: RetractionDeliveryMode[];
  adminAdmitEnabled: boolean;
}

/** `GET /o/:slug/governance-settings`. ADMIN-ONLY server-side (403 for a
 * member), which is why `ContextView` asks only after the viewer's role says
 * admin — a member never sees the control regardless (FR-011), so a member's
 * 403 would be noise, not information. */
export async function getGovernanceSettings(slug: string): Promise<GovernanceSettings> {
  return fetchJson(`${orgPath(slug)}/governance-settings`);
}

// ── Routes ──────────────────────────────────────────────────────────────────

/** `GET /o/:slug/incidents/:incident/governance` — the composed view. Same
 * guard stack as the claims and vetting reads; an edge/guest principal sees
 * the same view a member does. */
export async function getGovernance(slug: string, incident: string): Promise<GovernanceProjection> {
  return fetchJson(`${incidentPath(slug, incident)}/governance`);
}

/** `POST /o/:slug/incidents/:incident/edge/proposals/:proposalId/vote` — a
 * HUMAN vote on an open proposal. Human-only is enforced server-side
 * (`assertHumanDecision`); `castVia` is stamped by the server as `web` and the
 * body has nowhere to put one. */
export async function voteProposal(
  slug: string,
  incident: string,
  proposalId: string,
  input: { position: ProposalVotePosition; reason?: string },
): Promise<ProposalVoteOutcome> {
  return fetchJson(`${incidentPath(slug, incident)}/edge/proposals/${encodeURIComponent(proposalId)}/vote`, {
    method: 'POST',
    body: {
      position: input.position,
      ...(input.reason ? { reason: input.reason } : {}),
      idempotencyKey: mintVoteIdempotencyKey(),
    },
  });
}
