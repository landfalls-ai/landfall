// types.ts — the per-host capture-adapter seam (Landfall Edge T066).
//
// ⚠️ ONE ADAPTER PER HOST, BECAUSE T003 MEASURED THAT THEY DIFFER. The Default
// tier's premise — "a post-execution event carrying both the invocation and its
// result" — holds on all three hook hosts (`research.md` R6, "Default-tier
// capture hook — VERIFIED"), which is why FR-008's claim was NOT narrowed and
// SC-002's 90% target stands. What differs is everything about the shape:
//
//   claude-code  `PostToolUse`         payload `{ inputs, response }`, plus a
//                                      batch event carrying `tool_calls[]`
//   codex        `PostToolUse`         a `PostToolUseHookSpecificOutputWire`
//                                      struct — AND the whole hook subsystem is
//                                      feature-flagged OFF by default
//   cursor       `postToolUse` /       `afterShellExecution` carries
//                `afterShellExecution` `{ command, output, duration, sandbox }`
//
// So this is a registry of adapters, the same shape `internal/hooks/hosts/
// hosts.go` already uses — one event-key map per host, never a shared
// assumption. A single `normalize()` written against "the" post-tool event would
// silently capture nothing on two of the three.
//
// ⚠️ AN ADAPTER RETURNS ZERO OR MORE EVENTS AND NEVER THROWS. It is fed
// untrusted JSON from another program's stdin. A parse failure means "this
// payload produced no capture", which is a gap; an exception would mean Landfall
// crashed inside the investigator's harness, which is FR-013's failure.
import type { ToolCallShape } from '../../guardrails/classify';
import type { CaptureHost, HarnessEvent } from '../classify';

export interface CaptureHookAdapter {
  host: CaptureHost;
  /**
   * The host's own post-execution event names, exactly as the host spells them.
   * Case matters: Claude Code and Codex say `PostToolUse`, Cursor says
   * `postToolUse`.
   */
  readonly postExecutionEvents: readonly string[];
  /**
   * Turn one raw hook payload into zero or more normalized events. Zero is a
   * legitimate answer — a batch event with an empty `tool_calls` array, a
   * payload shape the host changed under us.
   */
  normalize(event: string, payload: unknown): HarnessEvent[];

  /**
   * ⚠️ THE PRE-EXECUTION HALF, AND IT LIVES HERE RATHER THAN IN A SECOND
   * REGISTRY OF ITS OWN (Landfall Edge T174; FR-037).
   *
   * The Default tier's guardrail gate has to read the SAME per-host payload the
   * capture adapter reads — Claude Code spells the tool's name `tool_name` in
   * one event and `toolName` in another, and puts a shell command under
   * `tool_input.command`, `toolInput.command` or `inputs.command` depending on
   * which event delivered it. That knowledge is already here, was already
   * measured against the shipped bundle, and is already tested. A parallel
   * gate-side registry would be a second copy of it, and the first time the two
   * disagreed the symptom would be a guardrail that classifies a `deploy` as
   * `undefined` and lets it run.
   *
   * WHICH EVENTS are pre-execution is NOT declared here — `hooks/pre-events.ts`
   * owns that, because `hook-bridge.ts` needs the answer without paying for this
   * module's import graph. Present ONLY on a host whose pre-execution hook
   * Landfall has actually measured; `undefined` means the gate decides nothing
   * for this host, which is the same direction `guardrails/hook-gate.ts`'s
   * `defaultTierEnforcement` takes for an unmeasured host.
   *
   * Reduce one raw PRE-execution payload to the closed field set
   * `guardrails/classify.ts` consumes.
   *
   * ⚠️ RETURNS `undefined` FOR A PAYLOAD IT CANNOT READ, AND THE CALLER TREATS
   * THAT AS "NO OPINION", NOT AS "REFUSE". A gate that refused whatever it
   * failed to parse would block `ls` the first time a host renamed a key —
   * which is how an investigator learns to remove the hook mid-incident. The
   * fail-CLOSED direction in this design is on the RULES (`pdp.ts`), never on
   * payload parsing.
   *
   * ⚠️ AND IT NEVER THROWS, for the reason {@link normalize} does not: this runs
   * on untrusted JSON from another program's stdin, inside the harness somebody
   * is using to fix an outage.
   */
  toToolCall?(event: string, payload: unknown): ToolCallShape | undefined;
}

/** Narrow an untrusted JSON value to a record without asserting. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Render a tool response to a plain string, for the ONE thing capture does with
 * it: measure it and notice failure.
 *
 * ⚠️ THE RESULT IS NEVER CARRIED ONTO THE TIMELINE. `classify.ts` reads it and
 * drops it; `summarize.ts` is handed a byte COUNT, not the text. It is kept on
 * `HarnessEvent.output` only so the raw event retained under FR-014 in the local
 * `capture` table is the real one.
 */
export function renderOutput(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** Did this tool call fail? Read from whichever of the three hosts' failure
 * conventions is present, defaulting to "no" — a false "failed" on a timeline
 * misleads a teammate about what has been ruled out. */
export function readFailed(payload: Record<string, unknown>): boolean {
  if (payload.isError === true || payload.is_error === true) return true;
  if (payload.success === false) return true;
  if (typeof payload.exitCode === 'number' && payload.exitCode !== 0) return true;
  if (typeof payload.exit_code === 'number' && payload.exit_code !== 0) return true;
  return false;
}
