// The context-confidence fabric (feature 034) — the admission gate.
//
// A CLAIM (a finding, hypothesis, causal claim or directive — never ordinary
// chat) is STAGED by default: it sits in an opt-in, clearly-labeled staging area
// and reaches neither the main feed nor any other participant's agent context
// until it earns admission. Admission is a decision the server computes from the
// timeline, so everything here is a read of a projection or an append to it.
//
// ⚠️ `EvidenceLevel` is an ordered LATTICE, not a score. It is reported to
// EXPLAIN an outcome; it never decides one, and it is NOT the `[0,1]`
// `PathConfidence.score` in `./vetting` (a steering preference, feature 029).
import { fetchJson, fetchVoid, incidentPath, orgPath } from './client';
import type { VettingActor } from './vetting';

export type ClaimClass = 'observation' | 'correlation' | 'causal' | 'directive';
export type AdmissionState = 'staged' | 'admitted' | 'withdrawn';
export type EvidenceLevel = 'unsupported' | 'asserted' | 'corroborated' | 'reproduced';
export type AdmissionTrigger = 'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered' | 'autonomous-mode';
export type Position = 'corroborate' | 'contest';
export type EngagementKind = 'incident' | 'feature' | 'security' | 'network-op' | 'change';
/** The three states of the gate for an organization (#253). `shadow` is
 * report-only: real bars evaluated, nothing excluded from anyone. */
export type GateMode = 'off' | 'shadow' | 'on';

export interface Contribution {
  signal:
    | 'corroboration'
    | 'provenance-class'
    | 'reproducibility'
    | 'contradiction'
    | 'human-override'
    | 'grandfathered'
    | 'tool-error-taint'
    | 'autonomous-agreement';
  weight: number;
  why: string;
  actor?: VettingActor;
}

/** The machine-checkable gap, so the UI renders AFFORDANCES rather than parsing
 * the prose sentence next to it. */
export interface Shortfall {
  text: string;
  missing: {
    corroborators?: number;
    memberCorroborator?: boolean;
    humanInChain?: boolean;
    verification?: boolean;
    contradiction?: number[];
    toolErrorTaint?: boolean;
  };
}

export interface ClassBar {
  corroborators: number;
  requireHumanInChain: boolean;
  requireMemberCorroborator: boolean;
  verificationSubstitutesOneCorroborator: boolean;
}

export interface AdmissionOutcome {
  admit: boolean;
  level: EvidenceLevel;
  contributions: Contribution[];
  shortfall?: Shortfall;
  requiredBar: ClassBar;
  trigger?: AdmissionTrigger;
}

export interface AdmissionDecision {
  claimSeq: number;
  state: AdmissionState;
  trigger: string;
  decidedBy?: VettingActor;
  shortfall?: Shortfall;
  at: string;
}

export interface Claim {
  seq: number;
  class: ClaimClass;
  author: VettingActor;
  statement: string;
  provenance: Array<{ sourceType: string; sourceSeq?: number; quote: string }>;
  descriptorRef?: string;
  state: AdmissionState;
  contradicts: number[];
  history: AdmissionDecision[];
  at: string;
  outcome?: AdmissionOutcome;
  stale?: boolean;
  evidenceAgeMs?: number;
}

export interface AdmissionPolicy {
  kind: EngagementKind;
  bars: Record<ClaimClass, ClassBar>;
  freshnessMs: number | null;
  demoteOnStale: boolean;
  autoAdmitVerifiedObservations: boolean;
}

export interface ClaimsView {
  claims: Claim[];
  admittedSeqs: number[];
  staleSeqs: number[];
  pendingStagedCount: number;
  engagementOpen: boolean;
  /** The EFFECTIVE gate (product switch AND tenant flag). When false the whole
   * feature is a pass-through and the staging area should not be shown at all.
   *
   * False in SHADOW as well as OFF — shadow excludes nothing, so the staging
   * area stays hidden there too. Read `mode` to tell them apart (#253). */
  gateEnabled: boolean;
  /** #253. `shadow` = report-only: everything is in the feed exactly as it is
   * with the gate off, and `wouldExcludeSeqs` says what an enabled gate would
   * have held. Optional so a response from a server predating shadow mode still
   * parses. */
  mode?: GateMode;
  /** #253. Feed rows to badge "would be held in staging". Empty unless shadow. */
  wouldExcludeSeqs?: number[];
  policy: AdmissionPolicy;
  /** Feature 20260920-132909 (US2/FR-011): whether agent-only admission of
   * plain observations is currently on for this room. Optional so a response
   * from a server predating this feature still parses. */
  isAutonomousModeOn?: boolean;
}

export interface ClaimExplanation {
  claimSeq: number;
  class: ClaimClass;
  state: AdmissionState;
  author: VettingActor;
  stale: boolean;
  evidenceAgeMs?: number;
  outcome?: AdmissionOutcome;
  history: AdmissionDecision[];
}

export interface AdmissionPolicyView {
  /** ENFORCING. Stays false in shadow — see `mode` (#253). */
  enabled: boolean;
  mode?: GateMode;
  enabledAt?: string;
  kinds: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>;
  defaults: Record<EngagementKind, AdmissionPolicy>;
  floor: { bars: Record<ClaimClass, Partial<ClassBar>>; maxAgentOnlyClass: ClaimClass; autoAdmitOnlyClass: ClaimClass };
  productEnabled: boolean;
}

const base = (slug: string, incident: string): string => `${incidentPath(slug, incident)}/claims`;

export async function getClaims(slug: string, incident: string): Promise<ClaimsView> {
  return fetchJson(base(slug, incident));
}

export async function getClaimExplanation(slug: string, incident: string, seq: number): Promise<ClaimExplanation> {
  return fetchJson(`${base(slug, incident)}/${seq}/explanation`);
}

/** `confidence` (feature 20260903-101046, data-model §5) is the proposer's
 * own stated 0..1 confidence, recorded on `claim.staged` and surfaced as
 * `statedConfidence` in the governance view. It is a statement, not a vote:
 * the admission decision ignores it. */
export async function stageClaim(
  slug: string,
  incident: string,
  input: { claimClass?: ClaimClass; statement: string; descriptorRef?: string; contradicts?: number[]; confidence?: number },
): Promise<void> {
  await fetchVoid(base(slug, incident), { method: 'POST', body: input });
}

export async function positionClaim(slug: string, incident: string, seq: number, input: { position: Position; reason?: string }): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/${seq}/position`, { method: 'POST', body: input });
}

/** Ask the PLATFORM to re-resolve the claim's descriptor. The caller cannot
 * supply the result — that is the whole point (research.md D6). */
export async function verifyClaim(slug: string, incident: string, seq: number): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/${seq}/verify`, { method: 'POST', body: {} });
}

export async function withdrawClaim(slug: string, incident: string, seq: number): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/${seq}/withdraw`, { method: 'POST', body: {} });
}

export async function overrideClaim(slug: string, incident: string, seq: number, input: { decision: 'admit' | 'demote'; reason?: string }): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/${seq}/override`, { method: 'POST', body: input });
}

/** `POST …/claims/autonomous-mode/enable` — a human explicitly turns agent-only
 * admission of plain observations on for this room (feature 20260920-132909,
 * US2/FR-005/FR-007). Admin-only server-side (403 for a non-admin member or
 * an agent-attributed session) — this is the bar-WEAKENING direction. */
export async function enableAutonomousMode(slug: string, incident: string, reason?: string): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/autonomous-mode/enable`, { method: 'POST', body: { ...(reason ? { reason } : {}) } });
}

/** `POST …/claims/autonomous-mode/disable` — any human/member may turn it back
 * off, regardless of admin status; disabling only ever restores the stricter
 * default. */
export async function disableAutonomousMode(slug: string, incident: string): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/autonomous-mode/disable`, { method: 'POST', body: {} });
}

/** `POST …/claims/:seq/admit` — an ADMIN admits a waiting item directly, with
 * a required reason (feature 20260904-095747, D2 / FR-007;
 * `contracts/admin-admit.md`). Admin-only server-side (403 for a member) and
 * refused with a 409 naming the setting when the organization has turned
 * direct admission off; the Context tab shows the control only when both
 * hold, but neither is decided here. The reason is what the history and the
 * postmortem print as "admitted by <admin>: <reason>". */
export async function adminAdmitClaim(slug: string, incident: string, seq: number, reason: string): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/${seq}/admit`, { method: 'POST', body: { reason } });
}

// ---- tenant policy administration (admin-gated) --------------------------

export async function getAdmissionPolicy(slug: string): Promise<AdmissionPolicyView> {
  return fetchJson(`${orgPath(slug)}/admission-policy`);
}

export async function setAdmissionPolicy(
  slug: string,
  input: {
    enabled?: boolean;
    /** The three-state gate (#253). Supersedes `enabled` when both are sent;
     * the server has accepted it since shadow mode shipped, the UI writes it
     * since Main-Context Governance (feature 20260903-101046, FR-027). */
    mode?: GateMode;
    kinds?: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>;
  },
): Promise<AdmissionPolicyView> {
  return fetchJson(`${orgPath(slug)}/admission-policy`, { method: 'PATCH', body: input });
}
