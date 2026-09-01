// claude-code.ts — the Claude Code post-execution capture adapter (T066).
//
// VERIFIED SHAPE (T003, `research.md` R6, read from the shipped 2.1.246 bundle
// rather than from documentation): *"After tool execution. Input to command is
// JSON with fields `inputs` (tool call arguments) and `response` (tool call
// response)."* There is additionally a BATCH-RESOLUTION event carrying
// `tool_calls: [{ tool_name, tool_input, tool_use_id, tool_response }]`, which is
// how a parallel tool block resolves — an adapter that handled only the singular
// event would silently capture nothing for parallel tool use, which is most of a
// modern agent turn.
//
// The tool-name and argument keys are read in BOTH the camelCase and snake_case
// spellings the two events use, rather than picking one and being wrong half the
// time.
import type { ToolCallShape } from '../../guardrails/classify';
import type { HarnessEvent } from '../classify';
import {
  asRecord,
  asString,
  readFailed,
  renderOutput,
  type CaptureHookAdapter,
} from './types';

// The batch event's real name is `PostToolBatch`, not `PostToolUseBatch` — the
// shipped 2.1.246 bundle has zero occurrences of the latter and 21 of the
// former. Found while wiring the Default-tier hook bridge end to end; without
// this fix every parallel tool block — most of a modern agent turn — would
// normalize to nothing, since this adapter would never even recognize the
// event as one of its own post-execution events.
export const CLAUDE_CODE_POST_EVENTS = ['PostToolUse', 'PostToolBatch'] as const;

export const claudeCodeAdapter: CaptureHookAdapter = {
  host: 'claude-code',
  postExecutionEvents: CLAUDE_CODE_POST_EVENTS,

  normalize(event, payload): HarnessEvent[] {
    const root = asRecord(payload);
    if (!root) return [];

    // The batch form first: its presence is what distinguishes a parallel tool
    // block from a single call, regardless of which event name delivered it.
    const batch = root.tool_calls ?? root.toolCalls;
    if (Array.isArray(batch)) {
      return batch
        .map((call) => oneCall(event, asRecord(call)))
        .filter((e): e is HarnessEvent => e !== undefined);
    }

    const single = oneCall(event, root);
    return single ? [single] : [];
  },

  /**
   * One pre-execution delivery, reduced to what the PDP classifies on.
   *
   * The payload schema, read from the shipped 2.1.246 bundle rather than from
   * documentation: `{ session_id, cwd, hook_event_name: "PreToolUse",
   * tool_name, tool_input, tool_use_id }`. Which event names count as
   * pre-execution is `hooks/pre-events.ts`, not this file.
   *
   * ⚠️ IT READS THE ARGUMENTS THROUGH THE SAME KEY LIST {@link oneCall} DOES,
   * rather than a shorter one written for the gate. A pre-execution payload
   * carries `tool_input` where a batch entry carries `toolInput` and a
   * `PostToolUse` carries `inputs`; picking one spelling here is how a `Bash`
   * call arrives at the PDP with no `command`, classifies as `undefined`, and is
   * allowed through a rule written to refuse it.
   *
   * ⚠️ AND THE COMMAND IS READ IN FULL AND NEVER CARRIED FURTHER.
   * `guardrails/classify.ts`'s header is the governing rule — the classifier
   * reads the whole command line (a first-token read misses `aws s3 rm`) and
   * returns one member of a nine-member enum. Nothing downstream of that ever
   * sees the text.
   */
  toToolCall(_event, payload): ToolCallShape | undefined {
    const root = asRecord(payload);
    if (!root) return undefined;
    const toolName = asString(root.tool_name) ?? asString(root.toolName) ?? asString(root.tool);
    const input = asRecord(root.tool_input) ?? asRecord(root.toolInput) ?? asRecord(root.inputs);
    if (!toolName && !input) return undefined;

    const command = input?.command;
    const path = readPath(input);
    return {
      ...(toolName ? { name: toolName } : {}),
      ...(command !== undefined ? { command: String(command) } : {}),
      ...(path ? { path } : {}),
    };
  },
};

function oneCall(event: string, call: Record<string, unknown> | undefined): HarnessEvent | undefined {
  if (!call) return undefined;
  const toolName = asString(call.tool_name) ?? asString(call.toolName) ?? asString(call.tool);
  const input = asRecord(call.tool_input) ?? asRecord(call.toolInput) ?? asRecord(call.inputs);
  const response = call.tool_response ?? call.toolResponse ?? call.response;

  // No tool name and no input is not a tool call; capturing it would put an
  // `other`-kinded entry with an empty subject on a shared timeline.
  if (!toolName && !input) return undefined;

  const responseRecord = asRecord(response);
  const output = renderOutput(response);

  return {
    host: 'claude-code',
    event,
    ...(toolName ? { toolName } : {}),
    ...(input?.command !== undefined ? { command: String(input.command) } : {}),
    ...(readPath(input) ? { path: readPath(input)! } : {}),
    ...(output !== undefined ? { output } : {}),
    failed: responseRecord ? readFailed(responseRecord) : false,
  };
}

/** The argument keys Claude Code's file tools use for a path. Read from a closed
 * list rather than "any value that looks like a path": an open search over the
 * argument object is how an unrelated free-text argument becomes an entity hint. */
function readPath(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  return (
    asString(input.file_path) ??
    asString(input.filePath) ??
    asString(input.notebook_path) ??
    asString(input.path) ??
    asString(input.pattern)
  );
}
