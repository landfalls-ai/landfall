// downgrade.ts — what a tier and a session can actually EXECUTE (Landfall Edge
// T093; `contracts/acp-extension.md` §3, spec.md Appendix A1, FR-016/FR-032).
//
// The control plane's router will produce `interrupt` decisions that the session
// receiving them cannot carry out. That is not a bug on either side: the router
// decides what the update DESERVES, and it cannot know which harness an
// investigator happens to be running today, or whether the adapter in front of
// it advertised `_meta.steering.supported` this morning. This file is the one
// place the two are reconciled.
//
// ── TWO INDEPENDENT CEILINGS, AND BOTH ARE REAL ────────────────────────────
//
//   1. THE ATTACH TIER (A1). Full proxies ACP and has protocol-level interrupt.
//      Default is hooks plus a tool server: "turn-boundary delivery, NO
//      INTERRUPT". Minimum is the shipped CLI's tool server — "pull-only;
//      depends on the agent choosing to read", which is `available-on-read` and
//      nothing else.
//   2. THE ADAPTER'S OWN CAPABILITIES, measured rather than assumed (T002,
//      recorded in spec.md's A9 discharge and research.md R2). `embeddedContext`
//      is advertised by Claude Agent, Codex, Gemini CLI and Copilot and is FALSE
//      ON CURSOR; `_meta.steering.supported` is true on Claude Agent and Codex
//      ONLY. A harness advertising neither still attaches — and delivers
//      `available-on-read` only. Writing this against the tier alone would claim
//      turn-boundary delivery on Cursor, where the resource block the delivery
//      rides on is not accepted at all.
//
// ── WHY A DOWNGRADE IS RECORDED AND NOT JUST APPLIED ───────────────────────
//
// SC-004 is a promise about WHAT REACHED THE INVESTIGATOR, not about what the
// server decided. The budget is spent at the control plane either way
// (`control-plane.md` §5 — spent once, server-side, or six laptops become six
// budgets), so an interrupt that arrived at a Default-tier session and became a
// next-turn entry has COST an interruption and DELIVERED none. If that is not
// recorded, SC-004's accounting silently overstates what people experienced, and
// the ceiling gets tuned against a number that never happened.
//
// ⚠️ AND THE DOWNGRADE MUST NOT DOUBLE-SPEND ON A RETRY (`acp-extension.md` §3).
// Nothing here writes back to the control plane. A downgrade is a LOCAL record
// and a panel alert; the spend already happened server-side, and a client that
// reported its downgrade as a second event would be a client that turns one
// interruption into two budget entries every time a socket reconnects.
import type { DeliveryTier } from '@landfall/contracts';

/** The attach tiers (FR-032, A1). `detached` is a real state, not an absence:
 * Edge running with no harness attached still mirrors the room. */
export const ATTACH_TIERS = ['full', 'default', 'minimum', 'detached'] as const;
export type AttachTier = (typeof ATTACH_TIERS)[number];

/**
 * What the adapter in front of this session actually accepts.
 *
 * Both default to FALSE, and that direction is the decision: an unmeasured
 * capability is an absent one. `contracts/acp-extension.md` §0 Correction 2's
 * rule is that an underscore-prefixed request sent to a peer that never
 * advertised it answers `-32601` and BREAKS THE TURN — so optimism here does not
 * cost a missed notification, it costs the investigator's running turn.
 */
export interface SessionCapabilities {
  /** `agentCapabilities.promptCapabilities.embeddedContext` from `initialize`.
   * Without it a `resource` content block cannot carry the entry, so there is no
   * next-turn mechanism at all. */
  embeddedContext: boolean;
  /** `InitializeResponse._meta.steering.supported`. The mid-turn injection that
   * makes an interrupt possible without destroying the turn's work. */
  steering: boolean;
}

export const NO_CAPABILITIES: SessionCapabilities = Object.freeze({
  embeddedContext: false,
  steering: false,
});

/** The loudest tier a given attach tier may execute. */
const TIER_CEILING: Readonly<Record<AttachTier, DeliveryTier>> = Object.freeze({
  full: 'interrupt',
  // A1, verbatim: "No interrupt".
  default: 'next-turn',
  // A1, verbatim: "Pull-only; depends on the agent choosing to read".
  minimum: 'available-on-read',
  detached: 'available-on-read',
});

const TIER_ORDER: readonly DeliveryTier[] = ['suppressed', 'available-on-read', 'next-turn', 'interrupt'];

function loudness(tier: DeliveryTier): number {
  return TIER_ORDER.indexOf(tier);
}

/** One recorded downgrade. Local to this daemon; never published. */
export interface DowngradeRecord {
  seq: number;
  from: DeliveryTier;
  to: DeliveryTier;
  /** Which of the two ceilings bit. Distinguished because the fixes are
   * different: "attach at the Full tier" vs "this harness cannot receive it". */
  reason: 'attach-tier' | 'adapter-capability';
  /** The sentence the panel shows. FR-012's rule that a degradation is never
   * silently assumed — the investigator is told what did not reach them. */
  message: string;
}

export interface DowngradeResult {
  tier: DeliveryTier;
  downgrade?: DowngradeRecord;
}

/**
 * Reconcile a server-decided tier with what this session can execute.
 *
 * Total, pure, and MONOTONE DOWNWARD: it can only ever make a delivery quieter.
 * There is deliberately no branch that raises one — a client that could promote
 * its own deliveries would be a client that spends a budget it does not hold.
 */
export function downgradeForSession(
  decided: DeliveryTier,
  tier: AttachTier,
  capabilities: SessionCapabilities = NO_CAPABILITIES,
  seq = -1,
): DowngradeResult {
  if (decided === 'suppressed') return { tier: 'suppressed' };

  const byTier = TIER_CEILING[tier] ?? 'available-on-read';
  // The capability ceiling: no steering means no interrupt; no embedded context
  // means nothing can ride the next prompt either.
  const byCapability: DeliveryTier = capabilities.steering
    ? 'interrupt'
    : capabilities.embeddedContext
      ? 'next-turn'
      : 'available-on-read';

  const ceiling = loudness(byTier) <= loudness(byCapability) ? byTier : byCapability;
  if (loudness(decided) <= loudness(ceiling)) return { tier: decided };

  const reason: DowngradeRecord['reason'] =
    loudness(byTier) <= loudness(byCapability) ? 'attach-tier' : 'adapter-capability';

  return {
    tier: ceiling,
    downgrade: {
      seq,
      from: decided,
      to: ceiling,
      reason,
      message: downgradeMessage(decided, ceiling, reason, tier),
    },
  };
}

function downgradeMessage(
  from: DeliveryTier,
  to: DeliveryTier,
  reason: DowngradeRecord['reason'],
  tier: AttachTier,
): string {
  const what = from === 'interrupt' ? 'An interruption' : 'An update';
  const landed =
    to === 'next-turn'
      ? 'was held for the next turn instead'
      : 'was written to your local timeline instead — your agent will see it only if it reads';
  const why =
    reason === 'attach-tier'
      ? `the ${tier} attach tier cannot interrupt`
      : 'this harness did not advertise the capability it needs';
  return `${what} ${landed}: ${why}.`;
}
