// terminal/types.ts — shapes for the investigator-terminal UX harness.
//
// The subject under test is a REAL interactive coding-agent session (Claude
// Code today) at an investigator's own keyboard, joined to a live war room.
// The measurement is attention: how often Landfall makes that person stop,
// read, answer or type because of the room rather than because of their own
// work — and, on the other side of the trade, how stale they are allowed to get.
// Background and the first (manual) run: the memory note
// `investigator-terminal-ux-eval` and the Phase 0 report it links.

/** How the agent session is allowed to run tools. `auto` is Claude Code's
 * shipped default (no flag); `default` forces the classic prompt-per-tool
 * mode; `skip` is `--dangerously-skip-permissions`, the most an investigator
 * is expected to reach for. */
export type PermissionMode = 'auto' | 'default' | 'skip';

/** One choreographed step at the investigator's keyboard or in the room. */
export type ScriptStep =
  /** Paste the bare share link, nothing else — the product's own "join" gesture. */
  | { kind: 'paste-link' }
  /** The human types a prompt of their own and submits it. */
  | { kind: 'type'; text: string }
  /** Wait until the agent's turn ends (the prompt is idle again). */
  | { kind: 'wait-idle'; timeoutMs?: number }
  /** The human walks away for a while; the room keeps moving. */
  | { kind: 'idle'; seconds: number }
  /** Another investigator posts a chat message (through the web/API, as a human). */
  | { kind: 'inject-chat'; as: string; text: string; id: string }
  /** Another investigator's agent shares a finding through its own `landfall
   * serve`. `unlockBy` names a different human who corroborates it so the
   * admission gate lets it cross; without it the finding stays staged. */
  | { kind: 'inject-finding'; as: string; text: string; id: string; unlockBy?: string }
  /** Take a labelled snapshot of the pane for the report. */
  | { kind: 'snap'; note: string }
  /** `/exit` — ends the session and the recording. */
  | { kind: 'exit' };

export interface Script {
  name: string;
  description: string;
  steps: ScriptStep[];
}

/** Something the run put into the room on purpose, so its journey to the
 * terminal can be measured. */
export interface Injection {
  id: string;
  kind: 'chat' | 'finding';
  as: string;
  text: string;
  /** Wall-clock when the API/tool call returned. */
  postedAt: number;
  seq?: number;
}

/** Every timestamped thing the typist did, for correlating cast and transcript. */
export interface TypistEvent {
  t: number;
  kind: 'typed' | 'keys' | 'snapshot' | 'inject' | 'note' | 'prompt-answered';
  text: string;
}

/** One digest the prompt hook injected before a turn, classified. */
export interface DigestRecord {
  at: number;
  total: number;
  substantive: string[];
  plumbing: string[];
}

/** One Stop-hook refusal, classified. */
export interface StopBlockRecord {
  at: number;
  cited: string[];
  substantive: string[];
  plumbing: string[];
  /** true when every cited event was plumbing — the refusal cost a turn for nothing. */
  plumbingOnly: boolean;
}

/** One human prompt and everything the agent did until it stopped. */
export interface TurnRecord {
  index: number;
  prompt: string;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  toolCalls: string[];
  landfallCalls: number;
  digests: DigestRecord[];
  stopBlocks: StopBlockRecord[];
  /** The agent ended its turn by asking the human something. */
  askedHuman: boolean;
  lastAssistantText: string;
  /** A tool permission prompt was shown during this turn (default mode). */
  permissionPrompts: number;
}

export interface InjectionDelivery {
  id: string;
  kind: Injection['kind'];
  as: string;
  postedAt: number;
  /** First moment the text appeared anywhere in the session (hook digest or tool result). */
  reachedSessionAt: number | null;
  /** First moment the agent said it to the human. */
  surfacedToHumanAt: number | null;
  /** Human prompts submitted between posting and the item reaching the session. */
  promptsUntilReached: number | null;
  latencyToSessionMs: number | null;
  latencyToHumanMs: number | null;
}

export interface Ledger {
  runId: string;
  agent: string;
  permissionMode: PermissionMode;
  script: string;
  scenarioKey: string;
  orgSlug: string;
  incidentId: string;
  cliVersion: string;
  agentVersion: string;
  startedAt: string;
  endedAt: string;
  turns: TurnRecord[];
  injections: InjectionDelivery[];
  totals: {
    prompts: number;
    permissionPrompts: number;
    stopBlocks: number;
    stopBlocksPlumbingOnly: number;
    digests: number;
    digestsPlumbingOnly: number;
    digestPlumbingRows: number;
    digestSubstantiveRows: number;
    questionsToHuman: number;
    landfallCalls: number;
    /** Seconds the agent spent inside Stop-hook re-reads (approximate). */
    stopBlockSeconds: number;
    /** Lines of Landfall-attributable text painted in the terminal (from the cast). */
    landfallLinesOnScreen: number;
    /** Wall-clock the handoff took: link pasted → background investigator running (ms), or null. */
    handoffMs: number | null;
    /** Whether the main session stayed free after the link (a fork/subagent took the room). */
    handoffToSubagent: boolean;
  };
  /** The Landfall status line as painted in the pane, collapsed to changes:
   * the passive channel, and the only one an idle terminal has. */
  statusLine: Array<{ t: number; text: string }>;
  /** Rooms and readers as `landfall rooms --json` reported them at the end of
   * the run: who read the room on the person's behalf and where each cursor
   * stood. Empty when the CLI has no room daemon. */
  readers: Array<{ roomKey: string; incidentId: string; connection: string; readers: Array<{ name: string; kind: string; host: string; cursor: number; connected: boolean }> }>;
  files: Record<string, string>;
}
