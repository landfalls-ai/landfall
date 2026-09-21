// instructions.ts — the organization's instructions document
// (specs/20260921-101054-war-room-chat-context, FR-025, research.md R9,
// contracts/http.md). One authored document per organization, versioned
// append-only: a `body` every agent's brief carries, plus optional
// per-component sections keyed by architecture element id that ride along only
// when that component is pinned to the room.
//
// The bounds are the data-model's, enforced at the API before a row is written
// (the column is TEXT/JSONB; the table trusts the API).
import { z } from 'zod';

/** `body` upper bound in characters (data-model.md). */
export const INSTRUCTIONS_BODY_MAX = 20_000;
/** Each component section's upper bound in characters. */
export const INSTRUCTIONS_SECTION_MAX = 4_000;
/** How many component sections one version may carry. */
export const INSTRUCTIONS_SECTIONS_MAX = 50;

/** `PUT /o/:slug/instructions` body. `.strict()` refuses any other key. */
export const InstructionsPutSchema = z
  .object({
    body: z.string().max(INSTRUCTIONS_BODY_MAX),
    componentSections: z
      .record(z.string().min(1).max(200), z.string().max(INSTRUCTIONS_SECTION_MAX))
      .refine((s) => Object.keys(s).length <= INSTRUCTIONS_SECTIONS_MAX, {
        message: `at most ${INSTRUCTIONS_SECTIONS_MAX} component sections`,
      })
      .default({}),
  })
  .strict();
export type InstructionsPut = z.infer<typeof InstructionsPutSchema>;

/** `GET /o/:slug/instructions` (and the 200 of a PUT). `version: 0` with an
 * empty body and no sections means nothing was ever saved; `updatedAt` and
 * `updatedBy` are then absent. */
export const InstructionsViewSchema = z.object({
  version: z.number().int().nonnegative(),
  body: z.string(),
  componentSections: z.record(z.string(), z.string()),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});
export type InstructionsView = z.infer<typeof InstructionsViewSchema>;

/** One row of `GET /o/:slug/instructions/versions`, newest first. */
export const InstructionsVersionSummarySchema = z.object({
  version: z.number().int().positive(),
  actorId: z.string(),
  createdAt: z.string(),
  bodyLength: z.number().int().nonnegative(),
});
export type InstructionsVersionSummary = z.infer<typeof InstructionsVersionSummarySchema>;

/** The empty document: what a read returns before any version exists. */
export const EMPTY_INSTRUCTIONS: InstructionsView = Object.freeze({
  version: 0,
  body: '',
  componentSections: {},
}) as InstructionsView;
