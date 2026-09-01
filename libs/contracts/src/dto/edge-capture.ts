// edge-capture.ts — what an automatically-captured investigation step may look
// like on the wire (Landfall Edge, FR-008/FR-009/FR-011; task T011).
//
// THIS FILE IS LAYER 1 OF FR-009. It is written under the identical discipline
// as `edge-intent.ts` — deliberately the same discipline and deliberately NOT
// the same file, because the two carry different things (a declared intent is
// one classified reach for a production surface; a capture is a summarized
// investigation step). What is copied is the posture, not the payload:
//
//   * `.strict()` — an unknown key is a 400, NOT silently stripped. A client
//     that bolted `{ command: "aws s3 rm s3://prod --recursive" }` onto the body
//     must be refused, not quietly accepted minus the field it believed it sent.
//   * `kind` is a closed enum, so the capture vocabulary is fixed server-side
//     and a caller cannot invent a free-text one.
//   * `entityHints` reuses `edge-intent.ts`'s own `EntityHintSchema` — the same
//     regex object, imported, not a second copy of the same pattern. Two
//     declarations of one rule is two things to drift; this is one.
//
// ⚠️ HONEST BOUNDARY, stated here rather than implied. Exactly ONE field on this
// schema is free text: `summary`. FR-011 requires a human-readable summarized
// entry to reach the timeline, so a free-text carrier is unavoidable — the
// schema bounds it (length + no control characters + no newlines) and makes it
// the only such field, so the set of transmittable strings is enumerable from
// this source file: a closed enum, a bare-identifier pattern, integers, ISO
// timestamps, and one bounded summary. That one field is precisely why
// `libs/edge-redaction`'s `serializeCapture()` chokepoint (T020) exists and why
// SC-007's corpus is built against it. A schema alone does not make SC-007's
// "zero" provable; a schema whose free-text surface is one named, bounded field
// with a mandatory redaction chokepoint in front of it does.
import { z } from 'zod';

import { EntityHintSchema } from './edge-intent';

/**
 * The closed capture vocabulary — what KIND of investigation step this was.
 *
 * Deliberately coarse and shaped like `INTENT_CATEGORIES`: these say what the
 * investigator's agent *did*, never what it typed. The per-harness capture-hook
 * adapters (T066) map each host's own event names onto exactly these; adding a
 * kind is a deliberate change to both ends, which is the intended friction.
 */
export const CAPTURE_KINDS = [
  /** A shell/tool command was executed. */
  'command',
  /** A file or object was read. */
  'read',
  /** A file was created, edited or deleted. */
  'edit',
  /** Logs, metrics or traces were queried. */
  'query',
  /** A codebase or corpus search. */
  'search',
  /** A test, build or verification run. */
  'verify',
  /** A whole agent turn was summarized (the `Stop`-hook shaped capture). */
  'turn',
  /** Captured, classifiable, and none of the above. */
  'other',
] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

/**
 * Upper bound on the ONE free-text field. 400 characters is comfortably enough
 * for "checked the CloudFront 5xx rate for the eu-west-1 distribution over the
 * last hour and it is flat" and far short of a pasted log excerpt — FR-011's
 * whole point is that raw output does not reach the timeline.
 */
export const CAPTURE_SUMMARY_MAX = 400;

/** ASCII control characters and DEL, written as escapes so the source stays
 * copy-pasteable and reviewable. Matched with a `refine` rather than a zod
 * `.regex` so the rule reads as what it is: a rejection, not a format. */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * The summary line. Bounded, single-line, and free of control characters:
 * a newline is how multi-line raw output gets smuggled into a "summary", and a
 * control character is how a terminal reader gets attacked by one.
 */
export const CaptureSummarySchema = z
  .string()
  .min(1)
  .max(CAPTURE_SUMMARY_MAX)
  .refine((v) => !CONTROL_CHAR_RE.test(v), {
    message:
      'capture summary must be a single line with no control characters — raw output does not belong on the timeline (FR-011)',
  });

/**
 * An idempotency key, client-supplied, required on every Edge write.
 *
 * Declared here, once, and imported by the other Edge DTOs rather than
 * redeclared per file. FR-003 and FR-010 both turn on it: the Edge daemon
 * spools writes to disk and drains them after a partition, so a retry after a
 * timeout MUST land as the same entry rather than a second one — the storage
 * side (`ContextAppendIdempotency`) has always existed and T035 is what finally
 * threads a CLIENT key into it.
 *
 * Shape, not semantics: bounded, bare-identifier, no whitespace. The daemon
 * generates a UUID; anything of that shape is accepted so a future key scheme
 * (e.g. `<spool-file>:<offset>`) does not need a schema change.
 */
export const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
export const IdempotencyKeySchema = z.string().regex(idempotencyKeyPattern, {
  message:
    'idempotencyKey must be a bare identifier of 8-128 characters: no whitespace, no shell metacharacters',
});

/**
 * One captured investigation step, as the Edge daemon spools it and later
 * publishes it. Nothing here is trusted for identity — the actor is always the
 * verified session subject, resolved server-side (INV-1).
 */
export const CapturedActivitySchema = z
  .object({
    /**
     * Stable id for this capture, generated on the investigator's machine. It
     * is the local store's `capture.id` (data-model §10), so the same row can
     * be correlated between a laptop and the timeline without a second key.
     */
    captureId: z.string().uuid(),
    /** What kind of investigation step this was. */
    kind: z.enum(CAPTURE_KINDS),
    /** The one free-text field — see this file's header. */
    summary: CaptureSummarySchema,
    /**
     * Entities the local classifier recognized, most specific first. MAY be
     * empty: a captured step that named nothing recognizable is still a
     * truthful capture. Capped at 10 — a longer list is a dump, not a
     * classification. Same bound and same pattern as a declared intent.
     */
    entityHints: z.array(EntityHintSchema).max(10),
    /** When the step happened on the investigator's machine (ISO-8601).
     * ADVISORY ONLY (Appendix A7): ordering is the control plane's `seq`. */
    observedAt: z.string().datetime(),
    /**
     * How many values `libs/edge-redaction` removed while preparing this entry.
     * Travels with the entry rather than being recomputed server-side, because
     * the redaction happened on a machine the server cannot see. Zero is the
     * common case and is NOT the same as "not redacted" being unknown.
     */
    redactionCount: z.number().int().min(0).max(10_000),
    /**
     * Whether the summary/entity hints were altered by redaction — the
     * responder-facing marker `redact.go` carries for exactly this reason
     * ("tell the responder ... rather than silently rewriting"). Implied by
     * `redactionCount > 0` and stated anyway, so a reader never has to infer a
     * safety property from a counter.
     */
    redacted: z.boolean(),
    /** FR-003/FR-010 — see {@link IdempotencyKeySchema}. */
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type CapturedActivity = z.infer<typeof CapturedActivitySchema>;
