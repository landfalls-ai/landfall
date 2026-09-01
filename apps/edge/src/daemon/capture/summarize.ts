// summarize.ts — FR-011's "summarized entries, never raw output" (Landfall Edge
// T067), plus spec.md:222's oversize edge case (T075).
//
// WHY THIS EXISTS AT ALL. US2 AS5 is that the timeline stays readable by a human
// under time pressure. A timeline of pasted tool output is not that; it is a log
// file with attribution, and the person reading it during an incident has to
// re-derive what each block meant. So what reaches the shared timeline is one
// sentence per investigation step, and the raw output stays on the machine that
// produced it under FR-014's 7-day window.
//
// ⚠️ THE ORDERING HERE IS A SAFETY PROPERTY, NOT A STYLE CHOICE (T075).
// spec.md:222's edge case is "captured content exceeds a reasonable size for a
// single timeline entry", and the obvious implementation — build the sentence,
// then `slice()` it to the cap — has a specific, silent failure: it can cut a
// credential in half. Half a credential is not redacted, it is a string the
// detectors no longer recognize, and it is on a shared timeline. So:
//
//   1. REDACT FIRST, at full length, while every value is still whole and every
//      detector can still see it;
//   2. THEN cap, on a boundary chosen so it can never land INSIDE a
//      `[redacted]` marker (which would emit `[redac…` — a marker a reader
//      cannot recognize and a `containsRedactionMarker` check cannot count);
//   3. THEN hand the result to `serializeCapture()`, which redacts again
//      (idempotent) and ASSERTS. The chokepoint stays the single enforcement
//      point; this pass exists so the chokepoint is never handed something it
//      would have to refuse.
//
// The double redaction is deliberate and cheap. The alternative — capping first
// and trusting the chokepoint to catch what the cap broke — is exactly the case
// the chokepoint structurally cannot catch.
import { REDACTION_MARKER, redactText } from '@landfall/edge-redaction';
import { CAPTURE_SUMMARY_MAX } from '@landfall/contracts';

import type { ClassifiedActivity } from './classify';

/** The single-line rule `CaptureSummarySchema` enforces, applied here so a
 * summary is never *built* in a shape the schema would reject. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export interface SummarizeInput {
  classified: ClassifiedActivity;
  /** The raw output, for the ONE thing a summary legitimately says about it:
   * roughly how much there was, and whether it failed. Never quoted. */
  outputBytes?: number;
}

/**
 * Build the one bounded, single-line, already-redacted summary line.
 *
 * Total: no input makes this throw. It sits on the capture path, and FR-013
 * forbids capture affecting the investigator's turn — including by throwing.
 */
export function summarizeActivity(input: SummarizeInput): string {
  const { classified } = input;
  const verb = VERBS[classified.kind];
  const subject = classified.subject.trim();

  const pieces: string[] = [subject ? `${verb} ${subject}` : verb];
  if (classified.failed) pieces.push('(failed)');
  if (input.outputBytes !== undefined && input.outputBytes > 0) {
    // A SIZE, never a sample. "produced 41 KB of output" tells a teammate
    // whether it is worth asking for; quoting the first 200 bytes would put raw
    // output on the timeline, which is the one thing FR-011 forbids.
    pieces.push(`(${describeBytes(input.outputBytes)} of output)`);
  }

  const line = pieces.join(' ').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();

  // Step 1: redact at FULL length, before any capping. See the header.
  const redacted = redactText(line).value;

  // Step 2: cap on a marker-safe boundary.
  return capSummary(redacted);
}

/**
 * Cap to `CAPTURE_SUMMARY_MAX`, never splitting a `[redacted]` marker and never
 * ending mid-word if a word boundary is close by.
 *
 * The ellipsis is a real character rather than three dots so a reader can tell
 * "this entry was elided" from "the command genuinely ended in dots".
 */
export function capSummary(text: string, max: number = CAPTURE_SUMMARY_MAX): string {
  if (text.length <= max) return text;

  // Reserve one character for the ellipsis.
  let cut = max - 1;

  // Never land inside a marker: if the cut point falls after the marker's
  // opening bracket but before its closing one, back up to the bracket.
  const openAt = text.lastIndexOf(REDACTION_MARKER[0]!, cut);
  if (openAt !== -1) {
    const markerEnd = openAt + REDACTION_MARKER.length;
    const isMarker = text.startsWith(REDACTION_MARKER, openAt);
    if (isMarker && markerEnd > cut) cut = openAt;
  }

  // Prefer a word boundary, but only a nearby one — backing up 300 characters
  // to find a space would throw away most of the entry to gain tidiness.
  const space = text.lastIndexOf(' ', cut);
  if (space > cut - 24 && space > 0) cut = space;

  return `${text.slice(0, cut).trimEnd()}…`;
}

/** One verb per closed capture kind. A map rather than a switch so adding a
 * kind to `CAPTURE_KINDS` without a verb is a TYPE error here rather than an
 * `undefined` on somebody's timeline. */
const VERBS: Record<ClassifiedActivity['kind'], string> = {
  command: 'ran',
  read: 'read',
  edit: 'edited',
  query: 'queried',
  search: 'searched',
  verify: 'verified',
  turn: 'completed a turn',
  other: 'used a tool',
};

function describeBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
