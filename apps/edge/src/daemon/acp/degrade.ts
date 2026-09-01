// degrade.ts — FR-040's attach state machine (Landfall Edge T170;
// `data-model.md` §4, spec FR-040, SC-012).
//
// ⚠️ `degraded` IS REQUIRED, NOT DECORATIVE, AND `data-model.md` §4 SAYS WHY IN
// ONE SENTENCE: *"A session that cannot reach `degraded` is a session that can
// block an investigator."* FR-040 says a failed higher tier must fall back to a
// WORKING lower one; SC-012 says a total Landfall failure must not stop the
// harness. Both are about the same thing — the investigator keeps working — and
// a state machine with no fallback edge satisfies neither while looking
// complete.
//
// ⚠️ EVERY FALLBACK IS AN EXPLAINABLE DECISION, DRIVEN BY T151'S PERSISTED
// CAPABILITY RECORD. Not a retry loop, not a guess from the harness id: the
// adapter's own `initialize` answer is what says which tier is honest, so the
// panel can state the tier AND the reason. "Landfall dropped to Default" with no
// reason is a message that teaches an investigator to ignore the tier badge.
//
// ── THE LADDER, AND WHAT IS AT EACH RUNG ───────────────────────────────────
//
//   full     ACP proxy: complete capture, protocol interrupt, guardrails.
//   default  harness hooks + Edge's tool server: automatic capture, turn-
//            boundary delivery, hook-based refusal where the hooks can deny.
//   minimum  the shipped `landfall` CLI, UNMODIFIED (FR-032). Edge neither
//            installs nor removes it, which is why a degrade TO minimum is a
//            statement about what Edge stopped doing, not about what it did.
//   detached Edge mirrors the room and instruments nothing. STILL A WORKING
//            STATE for the investigator — their harness is untouched — which is
//            exactly SC-012.
import type { AttachTier } from '../delivery/downgrade';
import type { AdapterCapabilityRecord } from './capabilities';

/** The session lifecycle `data-model.md` §4 names, spelled once. */
export const ATTACH_STATES = ['attaching', 'attached', 'degraded', 'detached'] as const;
export type AttachState = (typeof ATTACH_STATES)[number];

/** Highest fidelity first. The order a degrade walks DOWN, and the only order
 * it ever walks — see {@link degradeFrom}. */
export const TIER_LADDER: readonly AttachTier[] = ['full', 'default', 'minimum', 'detached'];

export interface AttachStatus {
  state: AttachState;
  /** The tier currently in effect. Meaningful in every state: `attaching`
   * carries the tier being attempted, `detached` carries `detached`. */
  tier: AttachTier;
  harnessId: string;
  /** Why the session is where it is. Present on every state except a clean
   * `attached`, where there is nothing to explain. */
  reason?: string;
  /** The capability record the decision was made against (T151). Absent before
   * `initialize` has answered. */
  capabilities?: AdapterCapabilityRecord;
}

/** The next rung down, or `undefined` at the bottom. */
export function nextTierDown(tier: AttachTier): AttachTier | undefined {
  const index = TIER_LADDER.indexOf(tier);
  if (index < 0) return 'detached';
  return TIER_LADDER[index + 1];
}

/**
 * The session's attach state machine.
 *
 * ⚠️ MONOTONE DOWNWARD WITHIN ONE ATTACH ATTEMPT. `degrade()` can only ever
 * lower the tier; there is deliberately no `promote()`. Raising a tier means
 * re-attaching — `attach()` — which re-reads the adapter's capabilities rather
 * than assuming the thing that failed has healed. A machine that could promote
 * on its own would restore a tier whose failure nobody diagnosed, mid-incident.
 */
export class AttachStateMachine {
  private status: AttachStatus;

  constructor(harnessId = 'unknown') {
    this.status = { state: 'detached', tier: 'detached', harnessId };
  }

  get current(): AttachStatus {
    return this.status;
  }

  /** Begin attaching at a requested tier. */
  attaching(tier: AttachTier, harnessId: string): AttachStatus {
    this.status = { state: 'attaching', tier, harnessId };
    return this.status;
  }

  /**
   * The adapter answered `initialize`. The tier is confirmed against what it
   * ACTUALLY advertised, not against what was requested.
   *
   * ⚠️ AN ADAPTER THAT ADVERTISES NEITHER `embeddedContext` NOR `steering` STILL
   * ATTACHES AT FULL, AND THAT IS CORRECT. `discover.ts` records the same
   * measurement: a Full attach to Cursor is genuinely available and genuinely
   * cannot deliver inbound context. The tier is about the MECHANISM (Edge is in
   * the ACP path, so capture is complete and `session/request_permission`
   * reaches the PDP); the capabilities are about what that mechanism can carry.
   * Demoting the tier because a capability is missing would take away the
   * guardrail and the capture too — punishing the investigator for their
   * adapter's prompt support.
   */
  attached(capabilities: AdapterCapabilityRecord): AttachStatus {
    const caveats: string[] = [];
    if (!capabilities.embeddedContext) caveats.push('room updates cannot reach your agent\'s turn');
    if (!capabilities.steering) caveats.push('urgent updates cannot interrupt a running turn');

    this.status = {
      state: 'attached',
      tier: this.status.tier === 'detached' ? 'full' : this.status.tier,
      harnessId: capabilities.harnessId,
      capabilities,
      ...(caveats.length > 0
        ? {
            reason:
              `attached, with limits measured from ${capabilities.harnessId} adapter ` +
              `${capabilities.adapterVersion}: ${caveats.join('; ')}`,
          }
        : {}),
    };
    return this.status;
  }

  /**
   * Fall back one rung, with a reason.
   *
   * ⚠️ THE REASON IS MANDATORY AND IS SURFACED. FR-012's discipline, applied to
   * the tier itself: a degradation that is not told is a degradation the
   * investigator discovers when an interruption does not arrive.
   */
  degrade(reason: string): AttachStatus {
    const next = nextTierDown(this.status.tier) ?? 'detached';
    this.status = {
      state: next === 'detached' ? 'detached' : 'degraded',
      tier: next,
      harnessId: this.status.harnessId,
      reason,
      ...(this.status.capabilities ? { capabilities: this.status.capabilities } : {}),
    };
    return this.status;
  }

  /** The session ended, or Edge let go of it. */
  detach(reason = 'detached'): AttachStatus {
    this.status = { state: 'detached', tier: 'detached', harnessId: this.status.harnessId, reason };
    return this.status;
  }
}

/**
 * Where a failed attach at `tier` lands, as a pure function.
 *
 * Exported beside the class because FR-040's rule — a higher tier that fails
 * lands on a WORKING lower one — is worth asserting directly rather than only
 * through a sequence of method calls.
 */
export function degradeFrom(tier: AttachTier): AttachTier {
  return nextTierDown(tier) ?? 'detached';
}

/**
 * The sentence the panel shows for a status.
 *
 * ⚠️ IT NEVER SAYS "LANDFALL IS WORKING" ON A DEGRADED SESSION. `detached` in
 * particular is a working state FOR THE INVESTIGATOR and a non-working one for
 * Landfall, and conflating the two is how somebody stops watching the tier
 * badge — the same failure `GuardrailStatus` (T171) exists to prevent one level
 * down.
 */
export function describeAttachStatus(status: AttachStatus): string {
  switch (status.state) {
    case 'attaching':
      return `Attaching to ${status.harnessId} at the ${status.tier} tier…`;
    case 'attached':
      return status.reason
        ? `Attached to ${status.harnessId} at the ${status.tier} tier — ${status.reason}.`
        : `Attached to ${status.harnessId} at the ${status.tier} tier.`;
    case 'degraded':
      return (
        `Dropped to the ${status.tier} tier on ${status.harnessId}: ${status.reason ?? 'no reason recorded'}. ` +
        'Your harness keeps working; Landfall is doing less.'
      );
    case 'detached':
    default:
      return (
        `Not attached to ${status.harnessId}${status.reason ? `: ${status.reason}` : ''}. ` +
        'Your harness works normally and Landfall is not instrumenting it.'
      );
  }
}
