// codex.ts — the Codex post-execution capture adapter, and the flag check
// without which it captures exactly nothing (T066).
//
// ⚠️ CODEX'S HOOK SUBSYSTEM IS FEATURE-FLAGGED OFF BY DEFAULT. T003 verified it
// against the shipped 0.145.0 binary: `PostToolUse` exists and carries the
// result (a `PostToolUseHookSpecificOutputWire` schema ships with the binary),
// but the whole hook mechanism is gated behind `codex_hooks = true` in
// `~/.codex/config.toml`. Registering a hook entry into a file the host is
// configured to ignore is a SILENT dead end — the attach succeeds, the entry is
// written, the journal records it, and capture is zero forever. `research.md`
// R6's consequence (2) says this must be set or verified at attach time, and
// reported when it cannot be.
//
// ⚠️ THIS MODULE ONLY *READS* THE FLAG. Writing to the investigator's harness
// configuration is FR-036's carve-out for *pre-existing* config: it must be
// marked, journaled and exactly reversible (`data-model.md` §11, FR-044/FR-045),
// and that machinery is Phase 7's (T129+). Detecting-and-reporting is what this
// phase can honestly do, and it is strictly better than writing without the
// journal — an unjournaled edit to somebody's config is precisely what the
// uninstall contract exists to prevent.
import type { HarnessEvent } from '../classify';
import {
  asRecord,
  asString,
  readFailed,
  renderOutput,
  type CaptureHookAdapter,
} from './types';

export const CODEX_POST_EVENTS = ['PostToolUse'] as const;

export const codexAdapter: CaptureHookAdapter = {
  host: 'codex',
  postExecutionEvents: CODEX_POST_EVENTS,

  normalize(event, payload): HarnessEvent[] {
    const root = asRecord(payload);
    if (!root) return [];

    // Codex nests the interesting half under a hook-specific output object; the
    // top level carries session framing. Both spellings are accepted because
    // the wire struct's JSON casing is not guaranteed across versions and the
    // cost of accepting two is one `??`.
    const specific =
      asRecord(root.hook_specific_output) ?? asRecord(root.hookSpecificOutput) ?? root;

    const toolName = asString(specific.tool_name) ?? asString(specific.toolName);
    const input = asRecord(specific.tool_input) ?? asRecord(specific.toolInput);
    const response = specific.tool_output ?? specific.toolOutput ?? specific.tool_response;
    if (!toolName && !input) return [];

    const output = renderOutput(response);
    const responseRecord = asRecord(response);

    return [
      {
        host: 'codex',
        event,
        ...(toolName ? { toolName } : {}),
        ...(input?.command !== undefined ? { command: String(input.command) } : {}),
        ...(asString(input?.path) ? { path: asString(input?.path)! } : {}),
        ...(output !== undefined ? { output } : {}),
        failed: readFailed(responseRecord ?? specific),
      },
    ];
  },
};

/** Where the flag lives. Named here rather than inlined so the attach flow, the
 * status surface and the test all point at one string. */
export const CODEX_HOOKS_FLAG = 'codex_hooks';

export type CodexHookReadiness =
  | { ready: true }
  | { ready: false; reason: 'flag-absent' | 'flag-false' | 'config-unreadable'; detail: string };

/**
 * Is Codex actually going to run our hook?
 *
 * A deliberately small TOML read rather than a dependency: the question is
 * whether one top-level boolean is `true`, and pulling a TOML parser into a
 * notarized bundle to answer it would be a poor trade. A commented-out line does
 * not count — that is exactly the state a user leaves behind after turning the
 * feature off.
 */
export function readCodexHooksFlag(configToml: string | undefined): CodexHookReadiness {
  if (configToml === undefined) {
    return {
      ready: false,
      reason: 'config-unreadable',
      detail: `~/.codex/config.toml could not be read, so ${CODEX_HOOKS_FLAG} cannot be confirmed`,
    };
  }
  for (const raw of configToml.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^codex_hooks\s*=\s*(true|false)\b/.exec(line);
    if (!match) continue;
    return match[1] === 'true'
      ? { ready: true }
      : {
          ready: false,
          reason: 'flag-false',
          detail: `${CODEX_HOOKS_FLAG} is set to false in ~/.codex/config.toml; Codex will ignore every hook`,
        };
  }
  return {
    ready: false,
    reason: 'flag-absent',
    detail: `${CODEX_HOOKS_FLAG} is not set in ~/.codex/config.toml; Codex ignores hooks unless it is true`,
  };
}
