// attach-modes.ts — what the attach-mode picker offers, as data (Landfall Edge
// T130; FR-033, US5 AS3).
//
// ⚠️ THE COPY LIVES HERE AND NOT IN THE `.tsx`, for the reason `brief-order.ts`
// and `decisions-view.ts` already record: a rule expressed only as JSX is a rule
// any refactor reverses silently. The rules below are exactly that kind, and two
// of them are the difference between an informed choice and a misinformed one.
//
// ── RULE 1 — EVERY TIER STATES WHAT IT COSTS, INCLUDING THE ONE THAT COSTS
//            THE HARNESS'S OWN INTERFACE ────────────────────────────────────
//
// FR-033 does not say "state the options"; it says state the tradeoffs
// "including loss of the harness's native interface". That clause is in the
// requirement because the Full tier's cost is the one an investigator discovers
// AFTER agreeing, mid-incident, when their terminal is no longer where the work
// happens. A picker that listed three tiers by fidelity and mentioned the cost
// nowhere would satisfy every other reading of the requirement and fail the one
// that was written down. `tradeoffs` is therefore non-optional on every tier and
// asserted non-empty.
//
// ── RULE 2 — THE MINIMUM TIER'S DESCRIPTION IS ANCHORED TO A REAL TOOL LIST,
//            AND SAYS WHICH MODE IT MEANS ────────────────────────────────────
//
// T009 recorded the CLI's actual surface, re-derived 2026-09-13
// (20260913-harness-read-artifact) at pin `c040288`: **direct mode 19 tools,
// bridge mode 12, union 20 distinct names** — and the difference is not
// cosmetic. Bridge mode has NO direct vetting verb and NO direct publish verb at
// all (`stage_claim`, `corroborate_claim`, `contest_claim`, `flag_context`,
// `post_finding`, `note`, `post_widget` are all filtered out; one
// fire-and-forget `share_with_room` replaces them) — but it DOES carry the
// read-only tools (`get_signal_catalog`/`query_signals`, landfall-cli#12;
// `read_artifact`, landfall-cli#14) identically to direct mode, since none is
// a room-write. So "the Minimum
// tier can help with vetting" is TRUE in one mode and FALSE in the other, and a
// picker that said either without naming the mode would be wrong half the time
// — for the tier most investigators will actually be on.
//
// ── RULE 3 — AN UNAVAILABLE TIER IS SHOWN WITH ITS REASON, NEVER HIDDEN ────
//
// Hiding a tier that cannot be selected turns "Codex's hook subsystem is
// switched off in your config" into "Landfall does not support Codex". One of
// those the investigator can fix in ten seconds. The picker shows every tier,
// disabled ones included, carrying the reason discovery measured.
import type { DiscoveredHarness, TierId } from '../../daemon/harness/discover';
import type { AttachHostStatus, ComponentStatus, InstallableComponent, WriteAck } from '../../daemon/ipc/protocol';
import { DEFAULT_TIER_GUARDRAIL_LIMITS } from '../../daemon/guardrails/hook-gate';
import type { GuardrailEnforcement } from '../../daemon/guardrails/pdp';

/** One selectable (or explained-as-unselectable) tier for one harness. */
export interface AttachModeOption {
  tier: TierId;
  /** What a person calls it. */
  label: string;
  /** One sentence: what this tier DOES. */
  summary: string;
  /** What it costs. Never empty — see Rule 1. */
  tradeoffs: string[];
  selectable: boolean;
  /** Why not, when `selectable` is false. */
  unavailableReason?: string;
  /** Measured caveats from discovery — the fidelity half of FR-043, carried
   * through so the picker states what THIS machine will actually do rather than
   * what the tier is capable of somewhere. */
  measuredCaveats: string[];
  /** True for the tier discovery reports as the best available. */
  recommended: boolean;
  /**
   * ⚠️ WHETHER A GUARDRAIL AT THIS TIER ACTUALLY BLOCKS (T174 (2)). Read from
   * DISCOVERY, never derived from `tier` here — "never infer enforcement from
   * the tier alone" is the rule, and inferring it in the copy module would be
   * exactly the inference the rule forbids, one layer further from the
   * measurement.
   */
  guardrailEnforcement?: GuardrailEnforcement;
  /** Set when the tier is unavailable ONLY because a component Edge can put
   * on the machine is missing (self-install §3): the sheet offers the
   * install in place of the reason. Today that is the Minimum tier and the
   * `landfall` CLI. */
  installable?: InstallableComponent;
}

export interface AttachModeView {
  harnessId: string;
  displayName: string;
  installed: boolean;
  /** Where a person gets this harness when it is not installed
   * (`components`' third-party rows; T090). Edge never fetches it. */
  obtainFrom?: { vendor: string; url: string };
  configPath: string;
  options: AttachModeOption[];
  /** Present when no tier is selectable — the picker renders one honest sentence
   * instead of three disabled cards with no conclusion. */
  noOptionsReason?: string;
  /**
   * ⚠️ AN ATTACH PRECONDITION, NOT A WARNING TO DISMISS (T173, RULE 4).
   *
   * The investigator's own `allowedTools` allow-rules auto-approve a tool call
   * BEFORE the guardrail is consulted — measured, four calls unbrokered
   * (`FINDINGS.md` §3). Landfall does NOT edit them: FR-036 forbids altering the
   * investigator's configuration, and quietly removing somebody's allow-rule
   * during an incident is the "helpful" repair they would not notice until their
   * agent stopped. So it is stated here, before they choose, with the file named
   * so they can change it themselves.
   *
   * Empty when nothing was found — which is NOT proof the guardrail is live.
   * That proof is T145's round trip.
   */
  preconditions: string[];
}

/**
 * The Minimum tier's real tool surface, read from T009's fixture rather than
 * retyped.
 *
 * The counts are duplicated NOWHERE: `us5-attach-modes.spec.ts` asserts these
 * three numbers against `test/fixtures/minimum-tier-tool-surface.json`, which is
 * itself asserted (T009, `minimum-tier-baseline.spec.ts`) to be DERIVED from
 * `tools.go` rather than transcribed. So a change to the CLI's surface breaks a
 * test here rather than leaving this panel quietly lying about what an
 * investigator's agent can do.
 */
export const MINIMUM_TIER_SURFACE = {
  directToolCount: 19,
  bridgeToolCount: 12,
  unionToolCount: 20,
} as const;

const TIER_LABELS: Record<TierId, string> = {
  full: 'Full — run your agent through Landfall',
  default: 'Default — Landfall watches your agent where it already runs',
  minimum: 'Minimum — the landfall CLI, unchanged',
};

const TIER_SUMMARIES: Record<TierId, string> = {
  full:
    'Everything your agent does is captured automatically, urgent updates can reach it mid-turn, and destructive ' +
    "commands are checked against your organization's guardrails before they run.",
  default:
    "Landfall registers a capture hook in your harness's own configuration. What you investigate reaches the war " +
    'room without you writing status updates, and you keep working exactly where you work now.',
  minimum:
    "Your agent pulls incident context when it decides to, through the landfall CLI's MCP tools. Nothing is " +
    'captured automatically and nothing is written to your harness by Landfall Edge.',
};

/**
 * The tradeoffs, stated as what the investigator gives up.
 *
 * Written in the second person and in plain terms on purpose: this is the screen
 * where somebody decides whether to hand a tool their terminal, and a
 * capability-matrix voice ("embeddedContext unsupported") moves the cost from
 * something they can weigh to something they will skip.
 */
const TIER_TRADEOFFS: Record<TierId, string[]> = {
  full: [
    // FR-033's named clause. First in the list because it is the cost people
    // discover last.
    "You work in Landfall's interface, not your harness's own. That is the real price of this tier, and it is " +
      'the reason it is optional rather than the default.',
    'Landfall sits between your agent and its adapter for the whole session.',
    'You can drop to Default or Minimum at any time; nothing about this choice is permanent.',
  ],
  default: [
    "You keep your harness's own interface completely.",
    "Landfall adds one marked entry to your harness's config file. It is journaled before it is written and " +
      'removed exactly on uninstall — nothing else in that file is read, changed or reformatted.',
    "Capture is limited to what your harness's post-execution hook reports, so an urgent update waits for your " +
      'next turn rather than interrupting the current one.',
  ],
  minimum: [
    'Nothing is captured automatically. If your agent does not ask, the room does not hear about it.',
    // Rule 2 — anchored to T009's measured lists, and it names the MODE.
    `Direct mode gives your agent ${MINIMUM_TIER_SURFACE.directToolCount} tools, including the vetting and ` +
      'publishing verbs (stage, corroborate, contest, flag, post a finding).',
    `Bridge mode gives it ${MINIMUM_TIER_SURFACE.bridgeToolCount} — and NO vetting or publishing verb at all, ` +
      "just one fire-and-forget share. If your team's decisions run through Landfall's vetting, a bridge-mode " +
      'agent cannot take part in them.',
    'Landfall Edge neither installs nor removes this tier — it is the landfall CLI, and it stays exactly as you ' +
      'configured it.',
  ],
};

/**
 * Project one discovered harness into the picker's view.
 *
 * The availability and the reasons come from DISCOVERY, never from this module:
 * two answers to "can this machine do Full?" is one answer too many, and the one
 * that would drift is the one written next to the copy.
 */
export function buildAttachModeView(harness: DiscoveredHarness): AttachModeView {
  const options: AttachModeOption[] = harness.tiers.map((tier) => ({
    tier: tier.tier,
    label: TIER_LABELS[tier.tier],
    summary: TIER_SUMMARIES[tier.tier],
    // T174 (3): the Default tier's two structural limits are appended to its
    // tradeoffs rather than living somewhere the picker might not render. They
    // are the honest difference from the Full tier, and they hold on EVERY
    // harness — including one whose hooks CAN deny, which is why they are not
    // conditional on `guardrailEnforcement`.
    tradeoffs:
      tier.tier === 'default'
        ? [...TIER_TRADEOFFS[tier.tier], ...DEFAULT_TIER_GUARDRAIL_LIMITS]
        : TIER_TRADEOFFS[tier.tier],
    selectable: tier.available,
    ...(tier.available
      ? {}
      : { unavailableReason: tier.reason ?? 'not available on this machine' }),
    // Discovery's own sentence for a missing CLI names the CLI; that is the
    // one unavailability Edge can resolve itself (self-install §3).
    ...(!tier.available && tier.tier === 'minimum' && /landfall CLI is not on your PATH/.test(tier.reason ?? '')
      ? { installable: 'landfall-cli' as const }
      : {}),
    measuredCaveats: tier.caveats,
    recommended: harness.bestTier === tier.tier,
    ...(tier.guardrailEnforcement ? { guardrailEnforcement: tier.guardrailEnforcement } : {}),
  }));

  return {
    harnessId: harness.id,
    displayName: harness.displayName,
    installed: harness.installed,
    configPath: harness.configPath,
    options,
    // T173. One sentence, from discovery, naming the file and the rules.
    preconditions: harness.allowRules?.shadowed ? [harness.allowRules.message] : [],
    ...(options.some((o) => o.selectable)
      ? {}
      : {
          noOptionsReason: harness.installed
            ? `${harness.displayName} is installed, but Landfall cannot instrument it on this machine yet.`
            : `${harness.displayName} was not found on this machine.`,
        }),
  };
}

export function buildAttachModeViews(
  harnesses: readonly DiscoveredHarness[],
  components: readonly ComponentStatus[] = [],
): AttachModeView[] {
  return harnesses.map((harness) => {
    const view = buildAttachModeView(harness);
    const component = components.find((c) => c.id === `harness:${harness.id}`);
    const vendor = /get it from (.+)$/.exec(component?.reason ?? '')?.[1];
    return component?.obtainFrom && vendor ? { ...view, obtainFrom: { vendor, url: component.obtainFrom } } : view;
  });
}

// ---------------------------------------------------------------------------
// Attach HOSTS (feature 20260905-104436-buzz-acp-integration, T039)
// ---------------------------------------------------------------------------

/**
 * One third-party host that can spawn Edge, as the picker shows it.
 *
 * ⚠️ NOT A FOURTH TIER. `TIER_LABELS` and friends are keyed by `TierId` and a
 * host is not one: Buzz Desktop spawns a FULL-tier session of claude-code. So
 * the host card reuses the Full tier's summary and tradeoffs verbatim — the
 * cost is the same cost — and adds the two things only a host has: a channel
 * to draft the agent into, and values the OWNER pastes into the host's form.
 */
export interface AttachHostView {
  hostId: string;
  displayName: string;
  installed: boolean;
  /** Why not, when `installed` is false. Shown, never hidden (Rule 3). */
  unavailableReason?: string;
  summary: string;
  tradeoffs: string[];
  /** What this machine is doing with this host right now. */
  state: 'detached' | 'pending' | 'verified';
  stateLabel: string;
  channelId?: string;
  channels: Array<{ id: string; name: string }>;
  pasteValues?: { agentCommand: string; agentArgs: string[]; mcpCommand: string };
  /** The exact strings to show beside a copy button, in the order the form
   * asks for them. */
  pasteLines: Array<{ label: string; value: string }>;
  /** The owner's own step after a detach. */
  ownerStep?: string;
}

const HOST_STATE_LABELS: Record<AttachHostView['state'], string> = {
  detached: 'not attached',
  pending: 'waiting for the owner to approve the drafted agent in Buzz Desktop',
  verified: 'attached: Buzz Desktop runs Landfall Edge for this agent',
};

export function buildAttachHostView(status: AttachHostStatus): AttachHostView {
  const state: AttachHostView['state'] = status.attachment?.state ?? 'detached';
  const pasteValues = status.pasteValues;
  return {
    hostId: status.hostId,
    displayName: status.displayName,
    installed: status.installed,
    ...(status.installed
      ? {}
      : {
          unavailableReason:
            status.reason ?? `${status.displayName} was not found on this machine.`,
        }),
    summary:
      `${status.displayName} spawns Landfall Edge as the agent it runs. ` + TIER_SUMMARIES.full,
    tradeoffs: [
      ...TIER_TRADEOFFS.full,
      'Landfall Edge writes nothing into Buzz: the owner approves a drafted agent in Buzz Desktop and pastes two ' +
        'values into its form. Detaching removes the record here; the owner archives the agent in Buzz.',
    ],
    state,
    stateLabel: HOST_STATE_LABELS[state],
    ...(status.attachment?.channelId ? { channelId: status.attachment.channelId } : {}),
    channels: status.channels ?? [],
    ...(pasteValues ? { pasteValues } : {}),
    pasteLines: pasteValues
      ? [
          { label: 'Agent command', value: pasteValues.agentCommand },
          { label: 'Agent args', value: pasteValues.agentArgs.join(' ') },
          { label: 'MCP command', value: pasteValues.mcpCommand || '(leave empty)' },
        ]
      : [],
    ...(status.attachment?.agentPubkey
      ? { ownerStep: `buzz agents archive ${status.attachment.agentPubkey}` }
      : {}),
  };
}

/**
 * Which parts of the host card render (PR #2185 review). Kept pure and here,
 * beside the view, so the one rule that matters is testable without a DOM:
 * an ATTACHMENT RECORD OUTLIVES THE HOST'S PRESENCE. If Buzz Desktop is gone
 * but the mirror still says "attached", the card must still show that state
 * and its Detach button, or the record becomes a phantom nobody can clear
 * from the panel. Only the ATTACH form needs the host to be present.
 */
export function hostCardSections(
  view: Pick<AttachHostView, 'installed' | 'state' | 'pasteLines'>,
): {
  unavailable: boolean;
  attachForm: boolean;
  paste: boolean;
  detach: boolean;
} {
  const attached = view.state !== 'detached';
  return {
    unavailable: !view.installed,
    attachForm: view.installed && !attached,
    paste: attached && view.pasteLines.length > 0,
    detach: attached,
  };
}

export function buildAttachHostViews(hosts: readonly AttachHostStatus[]): AttachHostView[] {
  return hosts.map(buildAttachHostView);
}

/**
 * Turns an `attach`/`detach` WriteAck into either nothing (accepted — the
 * caller proceeds) or a thrown `Error` (rejected, or the daemon didn't
 * answer at all) — the one place BOTH `FirstRun.tsx`'s and
 * `AttachModePicker.tsx`'s attach flows decide what "the request came back"
 * actually means, so the two screens cannot silently disagree about it.
 *
 * ⚠️ FOUND LIVE (2026-09-11), NOT A PREEMPTIVE GUARD. `attachHarness` (panel
 * `daemon.ts`) resolves normally — no throw — on `{outcome:
 * 'rejected-locally', reason}`. That shape IS the RPC succeeding; the daemon
 * just declined the attach (a tier this harness cannot use without a live
 * ACP session yet, a locked spool, …). Every caller's own `try/finally`
 * treated "did not throw" as "proceed," so clicking Install on a tier the
 * daemon then rejected reverted the button to its resting state with ZERO
 * indication anything was tried, let alone why — reported directly: "I
 * clicked install on Claude Code, nothing is happening." This function is
 * the fix, extracted from `App.tsx`'s `onAttachHarness` so it is testable
 * without rendering either screen.
 */
/**
 * The tier `FirstRun.tsx`'s one-click Install button actually uses.
 *
 * ⚠️ DELIBERATELY NOT THIS FILE'S OWN `recommended` FLAG. Found live
 * (2026-09-11): `recommended` marks the highest-FIDELITY tier, which for a
 * harness with an ACP adapter is Full — and Full CANNOT complete from a
 * single click, because attaching at Full means the daemon proxies a live
 * ACP session that the investigator's OWN EDITOR has to spawn (`daemon/
 * main.ts`'s `acp` verbs), not something a background "Install" button can
 * finish unattended. Clicking Install with `recommended`'s tier produced
 * exactly the daemon's own real answer — `{outcome: 'rejected-locally',
 * reason: 'attaching at the "full" tier is not available yet — Landfall Edge
 * can attach claude-code at the default tier'}` — silently, because nothing
 * read `reason` (`assertAttachAccepted`, right above, is that fix). The
 * daemon was right both times: Full is the best tier AND the wrong one to
 * auto-attach from a wizard. Default is a hook-file write the daemon
 * completes entirely on its own — genuinely one-click — so that is what this
 * offers; Full stays exactly where it already was, a conscious, informed
 * choice in the ongoing `AttachModePicker`, which `FirstRun.tsx` never
 * replaces or hides.
 */
export function autoInstallTier(view: AttachModeView): TierId | undefined {
  const byTier = (tier: TierId): boolean =>
    view.options.some((o) => o.tier === tier && o.selectable);
  if (byTier('default')) return 'default';
  if (byTier('minimum')) return 'minimum';
  return undefined; // Only Full is selectable — nothing a one-click button can do.
}

export function assertAttachAccepted(ack: WriteAck | undefined): void {
  if (!ack) {
    throw new Error('The Landfall Edge daemon did not answer.');
  }
  if (ack.outcome === 'rejected-locally') {
    throw new Error(ack.reason ?? 'The daemon declined this attach.');
  }
}
