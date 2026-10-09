// index.ts — the Default-tier hook registry, the one function that feeds the
// capture pipeline, and the one that feeds the guardrail GATE (Landfall Edge
// T066/T174).
//
// ⚠️ TWO DIRECTIONS THROUGH ONE REGISTRY, AND THEY ARE NOT THE SAME EVENT.
// `normalizeHookEvent` reads a POST-execution delivery and produces timeline
// entries; `normalizeGateEvent` reads a PRE-execution delivery and produces the
// tool-call shape the PDP refuses or allows. They share this registry because
// they read the SAME per-host payload spellings, and a second registry for the
// gate would be a second copy of knowledge that was measured once — see
// `types.ts`'s `toToolCall`.
//
// THREE HOSTS, WHICH IS THE WHOLE DEFAULT TIER. `internal/hooks/hosts/hosts.go`
// (`Hosts()`, `:70-71`) enumerates exactly claude-code, codex and cursor, and
// T003 verified a post-execution capture event on all three. This registry is
// the TypeScript side of the same shape — one adapter per host, resolved by
// name, never a shared assumption about what "the" post-tool event looks like.
//
// ⚠️ EDGE REGISTERS ITS OWN HOOK ENTRIES, UNDER ITS OWN MARKER, AND NEVER TOUCHES
// THE CLI'S. `contracts/minimum-tier-mcp.md` forbids Edge changing the CLI's
// registration at all, and the CLI's own registered vocabulary (`Stop`,
// `FileChanged`, `UserPromptSubmit`, `PreToolUse`) is irrelevant to what Edge
// needs — it is a fact about the CLI's choices, not about the harness's
// capabilities. That distinction is exactly what T003 settled, and it is why
// FR-008's Default-tier claim was not narrowed.
import type { ToolCallShape } from '../../guardrails/classify';
import { CAPTURE_HOSTS, type CaptureHost, type HarnessEvent } from '../classify';
import { claudeCodeAdapter } from './claude-code';
import { PRE_EXECUTION_EVENTS, isPreExecutionEvent } from './pre-events';
import { codexAdapter } from './codex';
import { cursorAdapter } from './cursor';
import type { CaptureHookAdapter } from './types';

export const CAPTURE_HOOK_ADAPTERS: Readonly<Record<CaptureHost, CaptureHookAdapter>> = {
  'claude-code': claudeCodeAdapter,
  codex: codexAdapter,
  cursor: cursorAdapter,
};

export function adapterFor(host: string): CaptureHookAdapter | undefined {
  return (CAPTURE_HOOK_ADAPTERS as Record<string, CaptureHookAdapter>)[host];
}

/** Every host that has a capture adapter. Used by the attach flow and asserted
 * by the coverage test, so a host added to `CAPTURE_HOSTS` without an adapter
 * fails loudly rather than capturing nothing. */
export function hostsWithAdapters(): readonly CaptureHost[] {
  return CAPTURE_HOSTS.filter((host) => CAPTURE_HOOK_ADAPTERS[host] !== undefined);
}

/**
 * Normalize one raw hook delivery.
 *
 * TOTAL AND NON-THROWING, because this runs with untrusted JSON from another
 * program's stdin, on the investigator's harness's own path. An unknown host, an
 * event this host does not treat as post-execution, or an unparseable payload
 * all produce `[]` — a gap in capture, which is a known and counted outcome, not
 * a crash inside the tool somebody is using to fix an outage (FR-013).
 */
export function normalizeHookEvent(
  host: string,
  event: string,
  payload: unknown,
): HarnessEvent[] {
  const adapter = adapterFor(host);
  if (!adapter) return [];
  if (!adapter.postExecutionEvents.includes(event)) return [];
  try {
    return adapter.normalize(event, payload);
  } catch {
    return [];
  }
}

/**
 * Reduce one raw PRE-execution delivery to the shape the guardrail PDP decides
 * on.
 *
 * TOTAL AND NON-THROWING, for the same three reasons {@link normalizeHookEvent}
 * is: untrusted JSON, another program's stdin, the investigator's own turn on
 * the line. `undefined` means "nothing here to decide about" — an unknown host,
 * an event this host does not treat as pre-execution, a payload whose shape
 * changed — and every caller reads that as NO OPINION rather than as a refusal.
 * See `types.ts`'s `toToolCall` for why fail-closed lives on the rules and never
 * on payload parsing.
 */
export function normalizeGateEvent(
  host: string,
  event: string,
  payload: unknown,
): ToolCallShape | undefined {
  const adapter = adapterFor(host);
  if (!adapter?.toToolCall) return undefined;
  if (!isPreExecutionEvent(host, event)) return undefined;
  try {
    return adapter.toToolCall(event, payload);
  } catch {
    return undefined;
  }
}

/** Every host whose adapter can feed the Default-tier guardrail gate. Asserted
 * by the spec against `guardrails/hook-gate.ts`'s capability matrix, so a host
 * declared `blocking` there without a `toToolCall` here — a guardrail that would
 * report itself as enforcing and decide nothing — fails loudly. */
export function hostsWithGateAdapters(): readonly CaptureHost[] {
  return CAPTURE_HOSTS.filter(
    (host) =>
      CAPTURE_HOOK_ADAPTERS[host]?.toToolCall !== undefined &&
      (PRE_EXECUTION_EVENTS[host]?.length ?? 0) > 0,
  );
}

export { claudeCodeAdapter } from './claude-code';
export {
  PRE_EXECUTION_EVENTS,
  hostsWithPreExecutionEvents,
  isPreExecutionEvent,
} from './pre-events';
export { codexAdapter, readCodexHooksFlag, CODEX_HOOKS_FLAG, type CodexHookReadiness } from './codex';
export { cursorAdapter } from './cursor';
export type { CaptureHookAdapter } from './types';
