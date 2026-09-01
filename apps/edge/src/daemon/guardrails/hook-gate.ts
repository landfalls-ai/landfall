// hook-gate.ts — the DEFAULT tier's half of FR-037 (Landfall Edge T174;
// spec.md FR-037 and Appendix A1 as settled in Clarifications 2026-08-31
// follow-up; research.md R8's "weaker stands undefined" open risk, closed).
//
// ⚠️ THE STORY IS SETTLED, NOT OPEN, AND THE RULE IS ONE SENTENCE: **Default
// enforces hook-based blocking WHERE the harness's lifecycle hooks can return a
// synchronous deny decision, and degrades to ADVISORY-ONLY where they cannot.**
//
// ── (1) REUSE THE DENY MECHANISM THE HARNESS ALREADY HAS ───────────────────
//
// Claude Code's `PreToolUse` hook BLOCKS a tool call on a non-zero exit — this
// repo records it at `specs/20260822-golang-cli-rewrite/inventory.md:279`, and
// the CLI's own hook deliberately declines to use it because it OBSERVES rather
// than gates. Edge's Default-tier hook evaluates THE SAME LOCAL PDP the Full
// tier uses (`pdp.ts` — same rule set, same fail-closed-on-rules posture, no
// network on the path) and returns the harness's deny signal on `refuse`.
// Nothing new is invented, and there is exactly one policy engine.
//
// ── (2) CAPABILITY-DETECT PER HARNESS, RECORD IT ON THE SESSION ────────────
//
// `guardrailEnforcement: 'blocking' | 'advisory'` sits beside T151's ACP
// capability fields and is NEVER INFERRED FROM THE TIER. A harness whose hooks
// are advisory-only gets warn/notify/record and MUST NOT be presented as
// enforcing: T171's `GuardrailStatus` and T130's `AttachModePicker` copy both
// read this field, so the investigator is told which one they have BEFORE an
// incident rather than discovering it during one.
//
// ── (3) THE TWO LIMITS THAT HOLD ON EVERY HARNESS AT THIS TIER ─────────────
//
//   a. HOOK COVERAGE IS PER-EVENT AND TYPICALLY SHELL-SHAPED. A destructive
//      action taken through a tool the hook never observes is UNREACHABLE — not
//      merely slower. The Full tier does not have this hole because
//      `session/request_permission` is asked for EVERY tool the adapter brokers.
//   b. THE HOOK IS A REMOVABLE, SHORT-LIVED PROCESS. The Full tier refuses from
//      the proxy position the agent's traffic must pass through; a hook is a
//      line in a config file the investigator owns and can delete.
//
// This is the same honesty T171 demands of the Full tier — a guardrail against
// an agent's MISTAKE, not a control against a determined HUMAN — and it is
// simply weaker here, and the product says so.
//
// ── (4) THE SAME AUDIT AND ROOM-VISIBLE PATH AS A FULL-TIER REFUSAL ────────
//
// A Default-tier refusal takes T162's route, writes T164's `edge.action.decided`
// and mirrors as T165's `edge.action.refused`, with the ENFORCEMENT MODE
// recorded — so FR-038's "every permission decision" does not silently mean
// "every Full-tier permission decision".
//
// ⚠️ AND NOTHING IN `external/landfall-cli` IS MODIFIED. Edge registers its OWN
// journalled, reversible hook entry (T131/T133) under its own marker, which is
// why FR-036 is qualified rather than absolute.
import type { CaptureHost } from '../capture/classify';
import { decidePermission, type GuardrailEnforcement, type PdpDecision, type PdpOptions } from './pdp';
import type { ToolCallShape } from './classify';

/**
 * Which hosts can actually DENY from a pre-execution hook.
 *
 * ⚠️ MEASURED PER HOST, NOT ASSUMED FROM THE TIER — point (2). Each entry
 * carries the evidence, so a later reader can tell a measurement from a guess,
 * exactly as `discover.ts`'s `ACP_CAPABILITIES` does for the ACP side.
 */
export interface HookDenyCapability {
  host: CaptureHost;
  /** The host's own pre-execution event name, spelled as the host spells it. */
  preExecutionEvent?: string;
  enforcement: GuardrailEnforcement;
  /** Why. Shown in the picker and the status surface, never paraphrased there. */
  evidence: string;
}

export const HOOK_DENY_CAPABILITIES: Readonly<Record<CaptureHost, HookDenyCapability>> = {
  'claude-code': {
    host: 'claude-code',
    preExecutionEvent: 'PreToolUse',
    enforcement: 'blocking',
    evidence:
      'a non-zero PreToolUse exit blocks the tool call in Claude Code (specs/20260822-golang-cli-rewrite/inventory.md:279)',
  },
  codex: {
    host: 'codex',
    preExecutionEvent: 'PreToolUse',
    // ⚠️ ADVISORY, AND THE REASON IS THE SAME ONE DISCOVERY ALREADY REPORTS.
    // Codex's whole hook subsystem is feature-flagged off by default
    // (`codex_hooks = true`), so the deny signal is not something Edge can rely
    // on being live — and a guardrail reported as blocking on a machine where
    // the subsystem is disabled is the one lie T171 exists to prevent. It is
    // reported as advisory until a live deny is OBSERVED, not until the flag is
    // read.
    enforcement: 'advisory',
    evidence:
      'Codex\'s hook subsystem is gated behind `codex_hooks = true` and its deny path has not been observed live, so Landfall records but does not claim to block',
  },
  cursor: {
    host: 'cursor',
    preExecutionEvent: 'beforeShellExecution',
    enforcement: 'advisory',
    evidence:
      'Cursor\'s pre-execution hook has not been observed returning a synchronous deny, so Landfall records but does not claim to block',
  },
};

/** The enforcement a Default-tier session on this host actually has. Unknown
 * hosts are `advisory` — an unmeasured capability is an absent one, the same
 * direction `downgrade.ts` and `capabilities.ts` both take. */
export function defaultTierEnforcement(host: string): GuardrailEnforcement {
  return (HOOK_DENY_CAPABILITIES as Record<string, HookDenyCapability>)[host]?.enforcement ?? 'advisory';
}

/**
 * The two limits, as text the picker and the status surface both render.
 *
 * ⚠️ IN CODE RATHER THAN IN JSX, for the reason `attach-modes.ts` already
 * records: a rule expressed only as markup is a rule any refactor reverses
 * silently. These two sentences ARE point (3), and losing them would leave the
 * Default tier described as "guardrails, weaker" — which is what research.md R8
 * flagged as undefined in the first place.
 */
export const DEFAULT_TIER_GUARDRAIL_LIMITS: readonly string[] = [
  'Landfall only sees the tool calls your harness reports to its hook. A destructive action taken through a tool ' +
    'the hook does not cover is not slower to catch — it is invisible.',
  'The hook is an entry in your own configuration file and a short-lived process. The Full tier refuses from a ' +
    'position your agent\'s traffic has to pass through; this one can be removed.',
];

/** What the hook process returns to the harness. */
export interface HookGateVerdict {
  /** `deny` only when the session is `blocking` AND the PDP refused. */
  action: 'allow' | 'deny' | 'warn';
  /** The exit code the hook process should use. `0` allows; a non-zero exit is
   * what Claude Code reads as a block. */
  exitCode: 0 | 2;
  /** The sentence shown to the agent and recorded. Always present on `deny` and
   * `warn`. */
  message?: string;
  /** The PDP decision behind it, for the audit/room-visible path — point (4). */
  decision: PdpDecision;
}

/**
 * Evaluate one pre-execution hook delivery.
 *
 * ⚠️ AN ADVISORY SESSION RETURNS `warn` AND EXIT 0 — IT NEVER RETURNS `deny`.
 * That is point (2) made structural rather than documentary: there is no branch
 * in which an advisory session emits a blocking exit code, so "we accidentally
 * blocked on a harness where blocking does not work" and, more importantly,
 * "we reported a block that did not happen" are both unreachable.
 *
 * ⚠️ AND THE DECISION IS THE SAME `decidePermission` THE FULL TIER CALLS. One
 * policy engine, one rule set, one fail-closed posture. A second matcher here
 * would drift from the first the day a classification is added, and the drift
 * would show up as an action refused in one tier and allowed in the other with
 * no way to tell which was right.
 */
export function evaluateHookGate(call: ToolCallShape, options: PdpOptions): HookGateVerdict {
  const decision = decidePermission(call, options);

  if (decision.outcome === 'not-applicable' || decision.outcome === 'allow') {
    return { action: 'allow', exitCode: 0, decision };
  }

  const message =
    decision.outcome === 'held-for-human'
      ? `${decision.reason ?? 'This action needs a human decision.'} Approve it in the Landfall panel.`
      : (decision.reason ?? 'Refused by a Landfall guardrail.');

  if (options.enforcement !== 'blocking') {
    return {
      action: 'warn',
      exitCode: 0,
      message: `${message} (Landfall recorded this; your harness's hooks cannot block, so it was NOT stopped.)`,
      decision,
    };
  }

  // ⚠️ `held-for-human` BLOCKS AT THIS TIER, and that is not the same as
  // refusing. The Full tier can HOLD the request open while a human answers,
  // because it owns the `session/request_permission` response. A hook cannot
  // hold — it is a short-lived process the harness is waiting on — so the only
  // honest answers are "block now, ask in the panel" or "let it through and ask
  // afterwards", and the second is not a guardrail. `decision.outcome` stays
  // `held-for-human` so the AUDIT path (point 4) still records it as a human
  // question rather than as a rule refusal (T166).
  return { action: 'deny', exitCode: 2, message, decision };
}
