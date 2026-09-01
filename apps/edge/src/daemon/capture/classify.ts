// classify.ts — turn one raw harness event into a CLASSIFIED, MINIMIZED
// activity, before anything is written or sent (Landfall Edge T064).
//
// ⚠️ THIS IS THE PRIMARY FR-009 CONTROL AND IT IS NOT REDACTION.
// `research.md` R6 and `EDGE_AGENT_INTEGRATION.md` §12 both state the ordering
// and it is worth restating, because getting it backwards produces a system that
// looks safe and is not: **data minimization comes first, redaction is defence
// in depth.** A regex layer can only remove what it recognizes — `redact.go`'s
// own header says it "cannot catch a secret that does not look like one" — so
// the guarantee cannot rest on it. What SC-007's "zero" actually rests on is
// that a raw tool payload never becomes a transmittable string in the first
// place: this function reads a closed set of STRUCTURED fields off the event and
// discards everything else, and `CapturedActivitySchema` then bounds what is
// left to one enum, one bare-identifier pattern, and one 400-character summary.
// The set of strings that can leave the machine is therefore enumerable from
// source, which is what makes the claim provable rather than probabilistic.
//
// ⚠️ RAW TOOL OUTPUT IS NEVER CARRIED FORWARD BY THIS FUNCTION. It is read (to
// decide a `kind` and to notice that something failed) and dropped. The raw
// event is retained separately, encrypted, in the local `capture` table under
// FR-014's 7-day window — the one place raw content is allowed to exist, on the
// investigator's own machine, never transmitted by default.
import { entityHintPattern, type CaptureKind } from '@landfall/contracts';

/** The three hook hosts the Default tier targets — the same set
 * `internal/hooks/hosts/hosts.go:70-71` enumerates, verified live in T003. */
export const CAPTURE_HOSTS = ['claude-code', 'codex', 'cursor'] as const;
export type CaptureHost = (typeof CAPTURE_HOSTS)[number];

/**
 * One post-execution harness event, NORMALIZED by a per-host adapter
 * (`hooks/`).
 *
 * The per-host adapters exist because T003 measured that the event name and the
 * payload shape differ on all three hosts (`PostToolUse` with `inputs`/`response`
 * on Claude Code, `PostToolUse` with a wire-schema struct on Codex,
 * `postToolUse`/`afterShellExecution` with `{command,output,duration,sandbox}` on
 * Cursor). Everything downstream of this type is host-agnostic.
 */
export interface HarnessEvent {
  host: CaptureHost;
  /** The host's own event name, kept for diagnostics and for the SC-002
   * coverage measurement — never transmitted. */
  event: string;
  /** The tool that ran, in the host's own vocabulary (`Bash`, `Read`, `Grep`…). */
  toolName?: string;
  /** A shell command line, when the event is a shell execution. READ FOR ITS
   * FIRST TOKEN ONLY — see {@link commandHead}. */
  command?: string;
  /** A file/object path the tool touched. */
  path?: string;
  /** A non-file resource the tool addressed (a log group, a metric, a table). */
  resource?: string;
  /** Raw tool output. Read to decide `failed`; NEVER carried forward. */
  output?: string;
  /** Did the tool fail? A failed step is still a real investigation step and
   * still belongs on the timeline — often it is the informative one. */
  failed?: boolean;
  durationMs?: number;
  /** Wall clock on the investigator's machine. ADVISORY ONLY (Appendix A7). */
  occurredAt?: string;
}

/** What classification produced. Deliberately NOT a `CapturedActivity` yet: the
 * summary, the redaction counters and the idempotency key are added downstream,
 * and a type that already looked like the wire shape would invite a caller to
 * skip the steps in between. */
export interface ClassifiedActivity {
  kind: CaptureKind;
  /** Bare identifiers only, most specific first, capped at 10 by
   * {@link MAX_ENTITY_HINTS}. Anything that does not match the shipped
   * `entityHintPattern` is DROPPED rather than escaped — a hint that needs
   * escaping is not a hint, it is a payload. */
  entityHints: string[];
  /** A short structured descriptor the summarizer builds a sentence from. Built
   * from allow-listed fields, never from `output`. */
  subject: string;
  failed: boolean;
  observedAt: string;
}

/** `CapturedActivitySchema` caps `entityHints` at 10; the cap is repeated here
 * so the classifier never produces something the schema would reject — a
 * validation error at the wire boundary is a bug found too late. */
export const MAX_ENTITY_HINTS = 10;

/**
 * Map a host's tool vocabulary onto the closed `CAPTURE_KINDS` enum.
 *
 * Deliberately coarse. These say what the investigator's agent *did*, never what
 * it typed, which is the same posture `INTENT_CATEGORIES` takes for a declared
 * intent. An unrecognized tool is `other` — a truthful classification, and far
 * better than inventing a kind from the tool's name, which would put harness
 * vocabulary on a shared timeline and reopen the free-text surface this enum
 * exists to close.
 */
const TOOL_KIND_RULES: ReadonlyArray<{ kind: CaptureKind; match: RegExp }> = [
  { kind: 'search', match: /^(grep|glob|search|codebase_search|ripgrep|find)/i },
  { kind: 'read', match: /^(read|view|cat|open|notebookread|fetch|webfetch)/i },
  { kind: 'edit', match: /^(edit|write|multiedit|apply_patch|patch|notebookedit|create|delete)/i },
  { kind: 'query', match: /^(query|logs?|metrics?|traces?|datadog|cloudwatch|coralogix|grafana|sql)/i },
  { kind: 'verify', match: /^(test|build|verify|lint|typecheck|check)/i },
  { kind: 'command', match: /^(bash|shell|run_terminal_cmd|terminal|exec|run)/i },
];

/** Shell verbs that are really one of the finer kinds. Read from the command's
 * FIRST TOKEN only — never from its arguments, which is where a credential
 * lives. */
const COMMAND_KIND_RULES: ReadonlyArray<{ kind: CaptureKind; match: RegExp }> = [
  { kind: 'search', match: /^(grep|rg|ag|ack|find)$/ },
  { kind: 'read', match: /^(cat|head|tail|less|more)$/ },
  { kind: 'verify', match: /^(pytest|jest|go|cargo|make|npm|pnpm|yarn|tsc|eslint)$/ },
  { kind: 'query', match: /^(psql|mysql|aws|kubectl|gcloud|az|datadog|dog)$/ },
];

/**
 * Classify and minimize. Total: no input makes this throw, because it sits on
 * the capture tap and FR-013 forbids capture affecting the investigator's turn
 * — including by crashing the daemon that holds their harness's context.
 */
export function classifyActivity(event: HarnessEvent, now: () => Date = () => new Date()): ClassifiedActivity {
  const head = commandHead(event.command);
  const kind = classifyKind(event, head?.normalized);
  return {
    kind,
    entityHints: extractEntityHints(event, head?.raw),
    subject: describeSubject(event, head?.raw),
    failed: event.failed === true,
    observedAt: event.occurredAt ?? now().toISOString(),
  };
}

function classifyKind(event: HarnessEvent, head: string | undefined): CaptureKind {
  // A whole-turn event (the `Stop`-shaped capture) is its own kind and beats
  // every tool rule: there is no single tool to attribute it to.
  if (/stop|afteragentresponse|turn/i.test(event.event)) return 'turn';

  if (head) {
    for (const rule of COMMAND_KIND_RULES) {
      if (rule.match.test(head)) return rule.kind;
    }
  }
  if (event.toolName) {
    for (const rule of TOOL_KIND_RULES) {
      if (rule.match.test(event.toolName)) return rule.kind;
    }
  }
  if (head) return 'command';
  if (event.path) return 'read';
  // Truthful, and far better than inventing a kind from the tool's name.
  return 'other';
}

/**
 * The command's FIRST TOKEN, and nothing else — in BOTH its original casing and
 * a normalized form.
 *
 * ⚠️ THIS IS A MINIMIZATION BOUNDARY, NOT A PARSING CONVENIENCE. `aws s3 cp
 * s3://bucket/x - --profile prod` classifies identically whether or not the rest
 * of the line is read, and the rest of the line is exactly where a `--token`, a
 * signed URL or an inline password lives. Reading one token means the dangerous
 * half never enters the pipeline at all, which is a stronger statement than
 * redacting it afterwards.
 *
 * ⚠️ AND `raw` IS RETURNED ALONGSIDE `normalized` BECAUSE LOWERCASING BEFORE
 * REDACTION IS A REAL BUG, FOUND BY T058'S OWN CORPUS RATHER THAN REASONED
 * ABOUT. An earlier draft returned only the lowercased token, and a command line
 * whose first token was an AWS key (`AKIAIOSFODNN7EXAMPLE …`) came out as
 * `akiaiosfodnn7example` — at which point the ported `AKIA[A-Z0-9]{12,}`
 * detector, which is uppercase by construction because real AWS key ids are,
 * could no longer see it, and the credential published. This is the same class
 * of failure as truncating mid-secret (T075): ANY normalization applied to text
 * before the redactors run can destroy the shape they match on. So the
 * lowercased form is used ONLY to match classification rules, and the text that
 * travels onward is the original.
 */
function commandHead(command: string | undefined): { raw: string; normalized: string } | undefined {
  if (!command) return undefined;
  const first = command.trim().split(/\s+/)[0];
  if (!first) return undefined;
  // A leading env assignment (`FOO=bar cmd`) or an absolute path both resolve
  // to the basename; an assignment's VALUE is discarded rather than inspected.
  const withoutAssignment = first.includes('=') ? '' : first;
  const base = withoutAssignment.split('/').pop() ?? '';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(base)) return undefined;
  return { raw: base, normalized: base.toLowerCase() };
}

/**
 * Entity hints, from a CLOSED set of structured fields.
 *
 * Every candidate must match the shipped `entityHintPattern` — the same regex
 * object `edge-intent.ts` declares, imported rather than recopied — and a
 * candidate that does not is dropped. That pattern admits no whitespace and no
 * shell metacharacters, which is why `edge-intent.ts` can say *"a raw command
 * line cannot be smuggled through a field that cannot hold a space."*
 */
function extractEntityHints(event: HarnessEvent, head: string | undefined): string[] {
  const candidates = [
    event.resource,
    event.path ? basenameOf(event.path) : undefined,
    event.path,
    head,
    event.toolName,
  ];
  const out: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed || !entityHintPattern.test(trimmed)) continue;
    if (out.includes(trimmed)) continue;
    out.push(trimmed);
    if (out.length >= MAX_ENTITY_HINTS) break;
  }
  return out;
}

function basenameOf(path: string): string {
  return path.split('/').pop() ?? path;
}

/**
 * A short structured descriptor: what ran, against what.
 *
 * Built ONLY from allow-listed structured fields. `output` is deliberately
 * absent — FR-011 says summarized entries rather than raw output reach the
 * timeline, and the cheapest way to keep that true is for the summarizer to have
 * never been handed the raw output.
 */
function describeSubject(event: HarnessEvent, head: string | undefined): string {
  const parts: string[] = [];
  if (head) parts.push(head);
  else if (event.toolName) parts.push(event.toolName);
  const target = event.resource ?? event.path;
  if (target) parts.push(target);
  return parts.join(' ').trim();
}
