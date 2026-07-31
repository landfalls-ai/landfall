// kinds.ts — per-engagement-kind admission policy as DATA, plus the
// non-overridable PRODUCT FLOOR (feature 034).
//
// Three policy layers (operator-confirmed clarification, BRIEF Q7):
//   1. shipped product defaults per kind      — KIND_POLICIES, here
//   2. tenant-admin override                  — Organization.admissionPolicy (audited)
//   3. per-engagement override                — `admission.policy.tightened`, STRICTER ONLY
// …and a hard floor no layer can cross. `clampToFloor` is applied INSIDE
// `decideAdmission` (not merely validated at the write path), so a caller that
// skips validation — or a value that reached the database by any other route —
// still cannot weaken the gate (FR-029, defense in depth).
//
// Adding a new engagement kind is a table entry here and nothing else (FR-027).

import { CLAIM_CLASSES, type AdmissionPolicy, type ClaimClass, type ClassBar, type EngagementKind } from './types';

const MINUTE = 60_000;

function bar(
  corroborators: number,
  requireHumanInChain: boolean,
  requireMemberCorroborator: boolean,
  verificationSubstitutesOneCorroborator = true,
): ClassBar {
  return { corroborators, requireHumanInChain, requireMemberCorroborator, verificationSubstitutesOneCorroborator };
}

/**
 * The shipped defaults, one row per engagement kind.
 *
 * `incident` is SPEED-BIASED with a short freshness window: an outage cannot wait
 * for deliberation, and a claim about a system that is actively changing goes
 * stale fast. `feature` is DELIBERATION-BIASED with no decay: design claims do not
 * rot on a 30-minute clock and there is time to corroborate properly.
 * `security` is DETECTION-BIASED: observations get in cheaply (a detection you
 * suppress is worse than one you over-report) while directives — the things that
 * change a production system — carry the strictest bar in the table.
 */
export const KIND_POLICIES: Record<EngagementKind, AdmissionPolicy> = {
  incident: {
    kind: 'incident',
    bars: {
      observation: bar(1, true, false),
      correlation: bar(1, true, false),
      causal: bar(2, true, true),
      directive: bar(2, true, true),
    },
    freshnessMs: 30 * MINUTE,
    demoteOnStale: false,
    autoAdmitVerifiedObservations: true,
  },
  feature: {
    kind: 'feature',
    bars: {
      observation: bar(1, true, false),
      correlation: bar(2, true, true),
      causal: bar(2, true, true),
      directive: bar(2, true, true),
    },
    freshnessMs: null,
    demoteOnStale: false,
    autoAdmitVerifiedObservations: false,
  },
  security: {
    kind: 'security',
    bars: {
      observation: bar(1, true, false),
      correlation: bar(1, true, false),
      causal: bar(2, true, true),
      directive: bar(3, true, true),
    },
    freshnessMs: 240 * MINUTE,
    demoteOnStale: false,
    autoAdmitVerifiedObservations: true,
  },
  'network-op': {
    kind: 'network-op',
    bars: {
      observation: bar(1, true, false),
      correlation: bar(1, true, false),
      causal: bar(2, true, true),
      directive: bar(2, true, true),
    },
    freshnessMs: 15 * MINUTE,
    demoteOnStale: true,
    autoAdmitVerifiedObservations: true,
  },
  change: {
    kind: 'change',
    bars: {
      observation: bar(1, true, false),
      correlation: bar(2, true, true),
      causal: bar(2, true, true),
      directive: bar(2, true, true),
    },
    freshnessMs: null,
    demoteOnStale: false,
    autoAdmitVerifiedObservations: false,
  },
};

/**
 * The minimum any EFFECTIVE policy may express. Nothing — no tenant admin, no
 * per-engagement override, no direct caller of `decideAdmission` — can go below
 * this. The operator confirmed the floor's exact contents.
 *
 * Two of the four floor rules are STRUCTURAL rather than fields, because a field
 * could be forgotten: the staging boundary itself has no "off" switch anywhere in
 * the policy shape, and auto-admission is hard-limited to `observation` class
 * with a successful PLATFORM verification inside `decideAdmission`.
 */
export const PRODUCT_FLOOR: {
  bars: Record<ClaimClass, Partial<ClassBar>>;
  /** The highest class an all-agent chain may ever reach (structural, invariant 1). */
  maxAgentOnlyClass: ClaimClass;
  /** Auto-admission is confined to this class (structural). */
  autoAdmitOnlyClass: ClaimClass;
} = {
  bars: {
    // Rule 1: a human is required somewhere in {author} ∪ {corroborators}, for
    // EVERY class. This is what makes "agents alone can never admit" structural.
    observation: { requireHumanInChain: true },
    correlation: { requireHumanInChain: true },
    // Rule 2 + 3: the two highest-blast-radius classes additionally require an
    // organization MEMBER corroborator and can never have their corroborator
    // count zeroed.
    causal: { requireHumanInChain: true, requireMemberCorroborator: true, corroborators: 1 },
    directive: { requireHumanInChain: true, requireMemberCorroborator: true, corroborators: 1 },
  },
  maxAgentOnlyClass: 'observation',
  autoAdmitOnlyClass: 'observation',
};

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Raise anything below the product floor. Total: a malformed/partial policy is
 * repaired rather than rejected, because this runs on the DECISION path where
 * throwing would fail open. Never lowers anything.
 */
export function clampToFloor(policy: AdmissionPolicy | undefined): AdmissionPolicy {
  const base = policy ?? KIND_POLICIES.incident;
  const bars = {} as Record<ClaimClass, ClassBar>;
  for (const cls of CLAIM_CLASSES) {
    const floor = PRODUCT_FLOOR.bars[cls] ?? {};
    const given = base.bars?.[cls] ?? KIND_POLICIES.incident.bars[cls];
    bars[cls] = {
      corroborators: Math.max(num(given?.corroborators, 1), num(floor.corroborators, 0)),
      // `true` is the strict value: a floor of `true` forces it on.
      requireHumanInChain: Boolean(given?.requireHumanInChain) || Boolean(floor.requireHumanInChain),
      requireMemberCorroborator: Boolean(given?.requireMemberCorroborator) || Boolean(floor.requireMemberCorroborator),
      verificationSubstitutesOneCorroborator: given?.verificationSubstitutesOneCorroborator !== false,
    };
  }
  const freshnessMs =
    base.freshnessMs === undefined
      ? KIND_POLICIES.incident.freshnessMs
      : base.freshnessMs === null
        ? null
        : Math.max(0, num(base.freshnessMs, 0));
  return {
    kind: base.kind ?? 'incident',
    bars,
    freshnessMs,
    demoteOnStale: Boolean(base.demoteOnStale),
    autoAdmitVerifiedObservations: Boolean(base.autoAdmitVerifiedObservations),
  };
}

/**
 * Fold a per-engagement override onto a base policy, keeping only what makes the
 * gate STRICTER (FR-030). A loosening field is silently ignored, not rejected —
 * so a partly-loosening payload still applies its tightening half, and a purely
 * loosening one is a no-op. The result is floor-clamped as well.
 *
 * Strictness direction per field:
 *   corroborators                          — higher is stricter (max)
 *   requireHumanInChain / requireMember…    — `true` is stricter (OR)
 *   verificationSubstitutesOneCorroborator  — `false` is stricter (AND)
 *   freshnessMs                             — SHORTER is stricter; `null` (no decay) is the loosest
 *   demoteOnStale                           — `true` is stricter (OR)
 *   autoAdmitVerifiedObservations           — `false` is stricter (AND)
 */
export function tightenOnly(base: AdmissionPolicy, override: Partial<AdmissionPolicy> | undefined): AdmissionPolicy {
  const start = clampToFloor(base);
  if (!override) return start;

  const bars = {} as Record<ClaimClass, ClassBar>;
  for (const cls of CLAIM_CLASSES) {
    const b = start.bars[cls];
    const o = override.bars?.[cls];
    bars[cls] = !o
      ? b
      : {
          corroborators: Math.max(b.corroborators, num(o.corroborators, b.corroborators)),
          requireHumanInChain: b.requireHumanInChain || o.requireHumanInChain === true,
          requireMemberCorroborator: b.requireMemberCorroborator || o.requireMemberCorroborator === true,
          verificationSubstitutesOneCorroborator:
            b.verificationSubstitutesOneCorroborator && o.verificationSubstitutesOneCorroborator !== false,
        };
  }

  let freshnessMs = start.freshnessMs;
  if (override.freshnessMs !== undefined && override.freshnessMs !== null && Number.isFinite(override.freshnessMs)) {
    const proposed = Math.max(0, override.freshnessMs);
    freshnessMs = freshnessMs === null ? proposed : Math.min(freshnessMs, proposed);
  }
  // `null` from an override would REMOVE decay — a loosening; ignored.

  return clampToFloor({
    kind: start.kind,
    bars,
    freshnessMs,
    demoteOnStale: start.demoteOnStale || override.demoteOnStale === true,
    autoAdmitVerifiedObservations: start.autoAdmitVerifiedObservations && override.autoAdmitVerifiedObservations !== false,
  });
}

/** The shipped default policy for an engagement kind (unknown kind → incident). */
export function policyForKind(kind: EngagementKind | undefined): AdmissionPolicy {
  return clampToFloor(KIND_POLICIES[kind as EngagementKind] ?? KIND_POLICIES.incident);
}

/**
 * Would this policy cross the product floor? Used by the tenant-admin write path
 * to return 422 with a reason rather than silently clamping (FR-029/SC-011).
 * The decision path clamps regardless — this is the human-facing half.
 */
export function floorViolations(policy: Partial<AdmissionPolicy> | undefined): string[] {
  const out: string[] = [];
  if (!policy) return out;
  for (const cls of CLAIM_CLASSES) {
    const given = policy.bars?.[cls];
    if (!given) continue;
    const floor = PRODUCT_FLOOR.bars[cls] ?? {};
    if (floor.requireHumanInChain && given.requireHumanInChain === false) {
      out.push(`${cls}: requireHumanInChain cannot be disabled — agents alone may never admit a claim`);
    }
    if (floor.requireMemberCorroborator && given.requireMemberCorroborator === false) {
      out.push(`${cls}: requireMemberCorroborator cannot be disabled for ${cls} claims`);
    }
    if (typeof given.corroborators === 'number' && typeof floor.corroborators === 'number' && given.corroborators < floor.corroborators) {
      out.push(`${cls}: corroborators cannot be below ${floor.corroborators}`);
    }
  }
  return out;
}
