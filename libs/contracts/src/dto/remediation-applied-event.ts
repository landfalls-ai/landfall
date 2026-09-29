// remediation-applied-event.ts — the wire schema for
// `remediation.applied-externally`, a human-only timeline event
// (`HUMAN_ONLY_EVENT_TYPES` in `./incidents.ts`).
//
// Landfall never runs a remediation (constitution v2.0.0, Principle V): a
// human applies a suggestion outside Landfall and records that here. Since
// 2026-09-28 every suggestion can be recorded this way, Beacon's own
// (`remediation.proposed`) and any coding agent's (`edge.action.proposed`),
// so the record is keyed by the SUGGESTION's own seq (`sourceSeq`) and
// carries what the person actually did (`action`) beside an optional note.
//
// A separate schema map, the same way `./canvas-layout-event.ts` keeps its
// own: `room-events.ts`'s registry is closed to the twelve types that
// feature added. The append route merges every map into one lookup.
//
// Deliberately NOT `.strict()` and `action` is optional here: an Edge desktop
// build from before this change records `{ sourceSeq, note, remediationId }`
// and must keep working. The web and Edge forms require `action` themselves.
import { z, type ZodTypeAny } from 'zod';

/** The timeline event types a person can record as applied outside Landfall. */
export const SUGGESTION_EVENT_TYPES = ['remediation.proposed', 'edge.action.proposed'] as const;
export type SuggestionEventType = (typeof SUGGESTION_EVENT_TYPES)[number];
export function isSuggestionEventType(type: string | undefined | null): type is SuggestionEventType {
  return (SUGGESTION_EVENT_TYPES as readonly string[]).includes(type ?? '');
}

/** "What was done", one line. Long enough for a command or a console path. */
export const APPLIED_ACTION_MAX_CHARS = 500;
/** The optional note beside it (ResolveControl's own note is 500; this one
 * sometimes carries a link or a ticket reference, so it gets more room). */
export const APPLIED_NOTE_MAX_CHARS = 1000;

export const RemediationAppliedExternallyPayloadSchema = z.object({
  /** Seq of the suggestion event itself (`remediation.proposed` or
   * `edge.action.proposed`). The server checks it names one. */
  sourceSeq: z.number().int().nonnegative(),
  /** Set for Beacon's suggestions; the server fills it in from the
   * suggestion when a client leaves it out, and refuses a mismatch. */
  remediationId: z.string().min(1).max(200).optional(),
  /** What the person did, in their own words. */
  action: z.string().trim().min(1).max(APPLIED_ACTION_MAX_CHARS).optional(),
  note: z.string().max(APPLIED_NOTE_MAX_CHARS).optional(),
  /** Server-stamped like every other human-only type; a client value is overwritten. */
  displayName: z.string().optional(),
});
export type RemediationAppliedExternallyPayload = z.infer<typeof RemediationAppliedExternallyPayloadSchema>;

export const REMEDIATION_APPLIED_EVENT_PAYLOAD_SCHEMAS: Record<'remediation.applied-externally', ZodTypeAny> = {
  'remediation.applied-externally': RemediationAppliedExternallyPayloadSchema,
};
