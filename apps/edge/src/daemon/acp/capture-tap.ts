// capture-tap.ts — Full-tier capture (Landfall Edge T158; FR-008, FR-011,
// FR-013; `contracts/acp-extension.md` §4).
//
// ⚠️ CAPTURE IS A SIDE EFFECT AND MUST NEVER SIT IN THE FORWARDING PATH. The
// proxy forwards `session/update` notifications from the adapter to the editor
// UNCHANGED; this taps them on the way past. The ordering is the requirement,
// not a preference: `acp-extension.md` §4 says capture "must never sit in the
// forwarding path", and FR-013 says that if capture cannot keep up, CAPTURE is
// dropped, never the investigator's turn. So {@link tapSessionUpdate} is
// synchronous, returns immediately, and cannot fail in a way the forward
// notices — the bounded channel and the drop-on-overflow rule are already
// `CapturePipeline`'s (T065), reused here rather than re-implemented.
//
// ⚠️ WHY THE FULL TIER CAPTURES MORE THAN THE DEFAULT TIER, CONCRETELY. The
// Default tier sees exactly what the harness's post-execution hook reports —
// per-event, typically shell-shaped. `session/update` carries every tool call
// AND its result AND the agent's own message chunks, on one stream, for the
// whole session. That is what makes US6 AC1's "captured without relying on the
// agent choosing to report it" structurally true at this tier and only
// approximately true at the one below.
//
// ── NESTED SUBAGENTS (§1, §4) ──────────────────────────────────────────────
//
// Child interactions arrive FLATTENED onto the root session unless the
// bilateral `_meta["subagent-transcript"]` capability was negotiated at
// `initialize`. Edge is the CLIENT toward the adapter, so it can and does
// advertise it (`proxy.ts`); when the adapter reciprocates, updates carry a
// subagent id and this file keeps it. When it does not, the flattening is
// RECORDED rather than silently absorbed — a subagent-heavy investigation is
// exactly where flattening loses the most, and SC-002's coverage number would
// otherwise quietly count a parent's summary as the child's work.
//
// ── TUI-ONLY NOISE (§4) ────────────────────────────────────────────────────
//
// The Claude adapter has explicit handling for CLI-injected text such as
// "Please run /login", which its own source calls *"Claude Code TUI-specific and
// meaningless to ACP clients"*. That class must never reach a shared timeline:
// it is not something the investigator did, and a teammate reading it learns
// nothing except that Landfall is repeating a terminal's chrome at them.
import type { SessionNotification } from '@agentclientprotocol/sdk';

import type { HarnessEvent } from '../capture/classify';

/**
 * ⚠️ THE HOST ID FOR AN ACP-CAPTURED EVENT.
 *
 * `HarnessEvent.host` is typed to `CaptureHost` — the three Default-tier HOOK
 * hosts (`claude-code`, `codex`, `cursor`) — because that type exists to say
 * which per-host hook ADAPTER normalized the payload. A Full-tier event was not
 * normalized by any of them: it came off ACP, which is host-agnostic by
 * construction, and the whole reason the Full tier is worth building is that
 * one code path serves every harness.
 *
 * So the tap emits the harness's own id in `event` (where it is diagnostic and
 * never transmitted — see `classify.ts`) and reuses `claude-code` as the
 * structural host. That is a deliberate, narrow lie with a bound: nothing
 * downstream branches on `host` except the hook registry, which this path never
 * reaches. Widening `CaptureHost` to include an `acp` member would ripple into
 * `discover.ts`'s `hookHostsCovered()` coverage assertion and make a harness
 * with no post-execution hook look like one that has one — a worse lie in a
 * place investigators actually read.
 */
const STRUCTURAL_HOST = 'claude-code' as const;

/**
 * TUI-only text, dropped rather than captured (§4).
 *
 * Matched on the whole trimmed chunk, anchored, and deliberately NOT a
 * substring search: an investigator whose actual finding contains the words
 * "please run /login" must still reach the timeline. A filter that swallowed it
 * would be a filter that silently loses real content to protect against
 * chrome — the wrong direction for a rule whose failure is invisible.
 */
const TUI_NOISE = [
  /^please run \/login(?:\b.*)?$/i,
  /^\/login\s*$/i,
  /^run \/login to (?:re)?authenticate\.?$/i,
  /^\(no content\)$/i,
];

export function isTuiNoise(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return true;
  return TUI_NOISE.some((pattern) => pattern.test(trimmed));
}

/** What one tapped notification produced. */
export interface TapResult {
  /** Zero or one capture events. Zero is the common case: most `session/update`
   * variants (plans, mode changes, usage) are not investigation steps. */
  events: HarnessEvent[];
  /** True when the update was dropped as TUI-only noise (§4). Counted so
   * "capture produced nothing" and "capture filtered something" stay
   * distinguishable in `status.capture`. */
  droppedAsNoise: boolean;
  /** True when the update belonged to a nested subagent that arrived FLATTENED
   * onto the root session — i.e. the `subagent-transcript` capability was not
   * negotiated. Recorded, never silently absorbed. */
  flattenedSubagent: boolean;
}

const EMPTY: TapResult = Object.freeze({
  events: Object.freeze([]) as unknown as HarnessEvent[],
  droppedAsNoise: false,
  flattenedSubagent: false,
});

/**
 * Turn one `session/update` into zero or one capture events.
 *
 * ⚠️ TOTAL, SYNCHRONOUS AND NON-THROWING. It is fed a notification from another
 * program over a pipe, on the path a forward is about to happen on. A parse
 * failure means "this update produced no capture", which is a counted gap; an
 * exception would mean Landfall crashed inside the investigator's harness,
 * which is FR-013's failure and SC-012's.
 *
 * ⚠️ AND IT ONLY EVER CAPTURES *COMPLETED* TOOL CALLS. A `tool_call` arrives
 * `pending`, is updated `in_progress`, and lands `completed` or `failed`.
 * Capturing the first would put "the agent is about to run X" on a shared
 * timeline and never correct it if X never ran — which is the same class of
 * error as reporting a finding nobody verified. A FAILED call IS captured: a
 * failed step is still a real investigation step, and is often the informative
 * one (`classify.ts` records the same rule for the hook path).
 */
export function tapSessionUpdate(
  notification: SessionNotification,
  options: { harnessId?: string; subagentTranscriptNegotiated?: boolean; now?: () => Date } = {},
): TapResult {
  try {
    const update = notification?.update as Record<string, unknown> | undefined;
    if (!update || typeof update !== 'object') return EMPTY;

    const kind = update.sessionUpdate;
    const meta = (notification._meta ?? {}) as Record<string, unknown>;
    const subagentId = typeof meta['subagent-transcript'] === 'string' ? meta['subagent-transcript'] : undefined;
    // A subagent-flavoured update with no negotiated capability is the
    // flattened case §1 warns about. It is still captured — flattened content
    // is content — but the flattening is reported.
    const flattenedSubagent = subagentId !== undefined && options.subagentTranscriptNegotiated !== true;

    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const text = contentText(update.content);
      if (text !== undefined && isTuiNoise(text)) {
        return { events: [], droppedAsNoise: true, flattenedSubagent };
      }
      // Message chunks are not investigation STEPS and are deliberately not
      // captured as such: FR-011 puts summarized entries on the timeline, and a
      // token-by-token stream of the model's prose is neither summarized nor an
      // action. What reaches the room is the tool calls and the deliberate
      // findings (FR-012).
      return { events: [], droppedAsNoise: false, flattenedSubagent };
    }

    if (kind !== 'tool_call' && kind !== 'tool_call_update') return { events: [], droppedAsNoise: false, flattenedSubagent };

    const status = typeof update.status === 'string' ? update.status : undefined;
    if (status !== 'completed' && status !== 'failed') {
      return { events: [], droppedAsNoise: false, flattenedSubagent };
    }

    const event = toHarnessEvent(update, options, subagentId);
    return { events: event ? [event] : [], droppedAsNoise: false, flattenedSubagent };
  } catch {
    return EMPTY;
  }
}

/**
 * Read the CLOSED SET of structured fields `classify.ts` consumes.
 *
 * ⚠️ `rawInput`/`rawOutput` ARE READ FOR EXACTLY TWO THINGS AND OTHERWISE
 * DROPPED. `classify.ts`'s header is the governing rule: data MINIMIZATION comes
 * first and redaction is defence in depth, and what makes SC-007's "zero"
 * provable is that a raw tool payload never becomes a transmittable string.
 * `command` is read because `commandHead()` takes its FIRST TOKEN ONLY;
 * `output` is read because `classify.ts` reads it to notice failure and then
 * DROPS it. Everything else on `rawInput` is discarded here.
 */
function toHarnessEvent(
  update: Record<string, unknown>,
  options: { harnessId?: string; now?: () => Date },
  subagentId: string | undefined,
): HarnessEvent | undefined {
  const rawInput = (update.rawInput ?? {}) as Record<string, unknown>;
  const locations = Array.isArray(update.locations) ? update.locations : [];
  const firstLocation = locations[0] as { path?: unknown } | undefined;

  const toolName =
    (typeof update.name === 'string' && update.name) ||
    (typeof update.kind === 'string' && update.kind) ||
    undefined;
  const command = typeof rawInput.command === 'string' ? rawInput.command : undefined;
  const path =
    (typeof rawInput.file_path === 'string' && rawInput.file_path) ||
    (typeof rawInput.path === 'string' && rawInput.path) ||
    (typeof firstLocation?.path === 'string' && firstLocation.path) ||
    undefined;

  // Nothing identifiable at all: a tool call with no name, no command and no
  // path is not something a teammate can read, so it is a gap rather than an
  // entry saying an unknown thing happened.
  if (!toolName && !command && !path) return undefined;

  const event: HarnessEvent = {
    host: STRUCTURAL_HOST,
    // Diagnostic only, never transmitted (`classify.ts`). Carries the harness
    // and the subagent so SC-002's coverage measurement can tell a Full-tier
    // capture from a hook one without a second field.
    event: subagentId ? `acp:${options.harnessId ?? 'unknown'}:subagent` : `acp:${options.harnessId ?? 'unknown'}`,
    ...(toolName ? { toolName } : {}),
    ...(command ? { command } : {}),
    ...(path ? { path } : {}),
    failed: update.status === 'failed',
    occurredAt: (options.now?.() ?? new Date()).toISOString(),
  };

  const output = renderOutput(update.rawOutput);
  if (output !== undefined) event.output = output;
  return event;
}

/** Concatenate a content chunk's text. Non-text content (images, audio,
 * resources) contributes nothing: capture puts summarized STEPS on a timeline,
 * and a base64 image is neither a step nor summarizable. */
function contentText(content: unknown): string | undefined {
  if (!content || typeof content !== 'object') return undefined;
  const block = content as { type?: unknown; text?: unknown };
  return block.type === 'text' && typeof block.text === 'string' ? block.text : undefined;
}

/** The same rendering `hooks/types.ts` does, for the same one purpose: measure
 * it and notice failure. Never carried onto the timeline. */
function renderOutput(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}
