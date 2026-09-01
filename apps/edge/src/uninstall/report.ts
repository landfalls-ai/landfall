// report.ts — FR-045's Uninstall Report (Landfall Edge T119/T132).
//
// The vocabulary is REUSED VERBATIM from
// `external/landfall-cli/internal/install/report.go:17-25`, not re-invented:
//
//     removed | left-in-place | not-installed | failed
//
// Two tools uninstall Landfall things from the same machine, sometimes from the
// same file. An operator reading two reports that use different words for the
// same outcome has to learn twice, and — worse for a fleet — an MDM script that
// greps one tool's output cannot read the other's. Four statuses, one meaning
// each, shared across the Go CLI and this TypeScript uninstaller.
//
// ⚠️ THE EXIT CODE IS PART OF THE CONTRACT, AND `conflict` IS NOT A FAILURE.
// Nonzero ONLY on `failed`. Jamf, Kandji and Munki all treat a nonzero uninstall
// script as a failed removal and will retry it or flag the device; a
// `left-in-place` is the CORRECT, deliberate outcome for an entry a human edited
// or the CLI owns, and reporting it as a failure would make every coexisting
// installation look broken to the fleet console — and would train whoever
// watches that console to ignore the signal.
export const UNINSTALL_STATUSES = ['removed', 'left-in-place', 'not-installed', 'failed'] as const;
export type UninstallStatus = (typeof UNINSTALL_STATUSES)[number];

/** One line of the report: one target, one outcome. */
export interface UninstallOutcome {
  /** What a human calls this thing — "Claude Code hooks", "the app bundle". */
  displayName: string;
  status: UninstallStatus;
  /** Why, when the status alone does not say. Required in practice for
   * `left-in-place`: "left alone" with no reason reads as a bug. */
  detail?: string;
  /** The file or path this outcome is about. */
  path?: string;
  /** How many individual entries were removed from `path`. Present on `removed`
   * so a report can distinguish "took one hook" from "took nine". */
  removedEntries?: number;
}

/**
 * One outcome as the contract's single output line:
 *
 *     <display-name>: <status>[ — <detail>][ (<path>)]
 *
 * Ported from `FormatOutcomeLine`. The em-dash-and-parenthesis shape is kept
 * exactly so an operator's eye — or a script's regex — reads both tools' reports
 * the same way.
 */
export function formatOutcomeLine(outcome: UninstallOutcome): string {
  let line = `${outcome.displayName}: ${outcome.status}`;
  if (outcome.detail) line += ` — ${outcome.detail}`;
  if (outcome.path) line += ` (${outcome.path})`;
  return line;
}

export function formatReport(outcomes: readonly UninstallOutcome[]): string {
  return outcomes.map(formatOutcomeLine).join('\n');
}

/**
 * The `--json` shape, for an MDM uninstall script.
 *
 * A SEPARATE, STABLE SHAPE rather than "the human output, parsed". Every fleet
 * tool that runs this will run it non-interactively, and a script that regexes
 * prose breaks the first time somebody improves a sentence. The exit code is
 * included in the document as well as returned, so a caller that captures only
 * stdout still knows what happened.
 */
export interface UninstallReportJson {
  version: 1;
  ok: boolean;
  exitCode: 0 | 1;
  counts: Record<UninstallStatus, number>;
  outcomes: UninstallOutcome[];
}

export function reportJson(outcomes: readonly UninstallOutcome[]): UninstallReportJson {
  const counts = Object.fromEntries(UNINSTALL_STATUSES.map((s) => [s, 0])) as Record<UninstallStatus, number>;
  for (const outcome of outcomes) counts[outcome.status] += 1;
  const exitCode = exitCodeFor(outcomes);
  return { version: 1, ok: exitCode === 0, exitCode, counts, outcomes: [...outcomes] };
}

/** 1 if any outcome is `failed`, else 0. See this file's header on why a
 * `left-in-place` is deliberately not a failure. */
export function exitCodeFor(outcomes: readonly UninstallOutcome[]): 0 | 1 {
  return outcomes.some((o) => o.status === 'failed') ? 1 : 0;
}
