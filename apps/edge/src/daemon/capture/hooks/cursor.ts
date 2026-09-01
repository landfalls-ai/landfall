// cursor.ts — the Cursor post-execution capture adapter (T066).
//
// VERIFIED SHAPE (T003, `research.md` R6, read from the shipped 2026.08.11
// `agent-cli-package`): Cursor ships `postToolUse`, `postToolUseFailure`,
// `afterShellExecution`, `afterMCPExecution`, `afterFileEdit` and
// `afterAgentResponse`. `afterShellExecution` is dispatched with
// `{ command, output, duration, sandbox }`.
//
// ⚠️ TWO EVENTS, NOT ONE, AND FAILURE IS ITS OWN EVENT NAME. Cursor signals a
// failed tool call by dispatching `postToolUseFailure` rather than by setting a
// flag on `postToolUse`, so an adapter that subscribed only to the success name
// would capture a one-sided investigation: every check that passed and none of
// the ones that failed. A failed step is usually the *informative* one — it is
// what "we ruled that out" is made of.
//
// ⚠️ CURSOR IS ALSO THE ADAPTER T002 MEASURED AS `embeddedContext: false`, so it
// attaches at `available-on-read` only in the Full tier. That is a Phase 8
// consequence and has no bearing here: the Default tier's capture path is hooks,
// not ACP, and it works.
import type { HarnessEvent } from '../classify';
import {
  asRecord,
  asString,
  readFailed,
  renderOutput,
  type CaptureHookAdapter,
} from './types';

export const CURSOR_POST_EVENTS = [
  'postToolUse',
  'postToolUseFailure',
  'afterShellExecution',
  'afterMCPExecution',
  'afterFileEdit',
] as const;

export const cursorAdapter: CaptureHookAdapter = {
  host: 'cursor',
  postExecutionEvents: CURSOR_POST_EVENTS,

  normalize(event, payload): HarnessEvent[] {
    const root = asRecord(payload);
    if (!root) return [];

    const command = asString(root.command);
    const path = asString(root.file_path) ?? asString(root.filePath) ?? asString(root.path);
    const toolName =
      asString(root.tool_name) ?? asString(root.toolName) ?? shellToolName(event, command);
    if (!toolName && !command && !path) return [];

    const output = renderOutput(root.output ?? root.result ?? root.tool_response);
    const duration = root.duration ?? root.durationMs ?? root.duration_ms;

    return [
      {
        host: 'cursor',
        event,
        ...(toolName ? { toolName } : {}),
        ...(command ? { command } : {}),
        ...(path ? { path } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(typeof duration === 'number' ? { durationMs: duration } : {}),
        // The event NAME is the failure signal here — see the header — with the
        // payload conventions checked as a fallback rather than as the primary.
        failed: event === 'postToolUseFailure' || readFailed(root),
      },
    ];
  },
};

/** `afterShellExecution` carries no tool name because the shell IS the tool.
 * Naming it keeps every entry classifiable by the same rules rather than
 * introducing a nameless special case downstream. */
function shellToolName(event: string, command: string | undefined): string | undefined {
  return event === 'afterShellExecution' && command ? 'shell' : undefined;
}
