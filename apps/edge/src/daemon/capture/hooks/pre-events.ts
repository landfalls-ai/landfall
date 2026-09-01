// pre-events.ts — which hook event, on which host, fires BEFORE a tool runs
// (Landfall Edge T174; FR-037).
//
// ⚠️ ITS OWN FILE, AND THE REASON IS WEIGHT ON THE INVESTIGATOR'S CRITICAL PATH
// RATHER THAN TIDINESS. `capture/hook-bridge.ts` is a process Claude Code spawns
// on EVERY TOOL CALL, and it has to know whether this delivery is a gate before
// it decides which verb to call. The obvious home for that answer is
// `hooks/index.ts` — but that module imports `CAPTURE_HOSTS` from
// `capture/classify.ts`, which imports `@landfall/contracts`, which is 24
// modules and zod. Pulling all of it into a per-tool-call process to answer
// "is this event name PreToolUse?" would put schema-compilation time in front of
// every command the investigator runs, which is the exact cost
// `HOOK_BRIDGE_TIMEOUT_MS` and FR-013 exist to bound.
//
// So the table lives here, imports NOTHING at runtime, and is the ONE
// declaration: `hooks/index.ts` re-exports it rather than keeping a second copy,
// and the adapters do not repeat it. `guardrails/hook-gate.ts`'s
// `HOOK_DENY_CAPABILITIES` names the same event names for a different purpose —
// it records the measured CAPABILITY and its evidence, this records what to
// DISPATCH on — and the spec asserts the two agree for every host claimed
// `blocking`, so the pair cannot drift into a guardrail that reports itself as
// enforcing and is never asked.

/**
 * Per-host pre-execution event names, spelled exactly as the host spells them.
 *
 * ⚠️ ONLY MEASURED HOSTS APPEAR, AND AN ABSENT HOST IS NOT A GAP TO BE FILLED
 * BY GUESSING. Claude Code's `PreToolUse` deny path was read out of the shipped
 * 2.1.246 binary — the hook description (*"Exit code 2 - show stderr to model
 * and block tool call"*) and the result handler that acts on it. Codex's hook
 * subsystem is feature-flagged off by default and its deny path has not been
 * observed live; Cursor's has not been observed returning a synchronous deny at
 * all. Both are therefore advisory in `HOOK_DENY_CAPABILITIES` and have no
 * entry here — a gate that dispatched on an unmeasured host would be Landfall
 * claiming an enforcement nobody has watched work.
 *
 * ⚠️ AND `PreToolBatch` DOES NOT EXIST. Post-execution has a batch form because
 * a parallel tool block resolves through `PostToolBatch`; the shipped bundle has
 * zero occurrences of any pre-execution batch event, and its own hook-event
 * enumeration lists only the singular one. A parallel block fires `PreToolUse`
 * once per call, which is what a per-call gate needs.
 */
export const PRE_EXECUTION_EVENTS: Readonly<Record<string, readonly string[]>> = {
  'claude-code': ['PreToolUse'],
};

/**
 * Is this delivery a PRE-execution event for this host?
 *
 * An unknown host, or a host with no measured pre-execution event, answers
 * `false` — the same direction `guardrails/hook-gate.ts`'s
 * `defaultTierEnforcement` takes, and it must stay that way: an unmeasured
 * capability is an absent one.
 */
export function isPreExecutionEvent(host: string, event: string): boolean {
  return PRE_EXECUTION_EVENTS[host]?.includes(event) === true;
}

/** Every host with a measured pre-execution event. */
export function hostsWithPreExecutionEvents(): readonly string[] {
  return Object.keys(PRE_EXECUTION_EVENTS);
}
