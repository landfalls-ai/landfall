// edge-intent.ts — the declared-investigation-intent contract (feature/story
// #192, task #231).
//
// THE WHOLE POINT OF THIS FILE is the shape of what may cross the boundary. An
// SRE's local shell is the most sensitive telemetry source Landfall could ever
// read from, and story #192's hard constraint is that a *classified intent*
// travels — never a raw command line. That constraint is only worth anything if
// it is structural, so it lives here in the schema rather than in prose in a
// service:
//
//   * `.strict()` — an unknown key is a 400, NOT silently stripped. Stripping
//     would mean a client that bolted `{command: "kubectl -n prod exec …"}` onto
//     the body got a 202 and believed it had been accepted; a refusal is what
//     makes the local policy file the only thing that decides what leaves.
//   * `category` is a closed enum, so the classification vocabulary is fixed
//     server-side and a caller cannot invent a free-text one.
//   * `entityHints` forbids whitespace and every shell metacharacter. A raw
//     command line cannot be smuggled through a field that cannot hold a space.
//
// See `apps/core-api/src/edge/declared-intent.service.ts` for the gate and
// audit, and #233 for the local `PreToolUse` matcher that produces these.
import { z } from 'zod';

/**
 * The closed classification vocabulary. Deliberately coarse: these say what
 * KIND of production surface the engineer reached for, which is what
 * `findSimilarIncidents()` can act on (#235), and nothing about what they typed.
 *
 * The local allow-list in #233 maps its matched command patterns onto exactly
 * these — `kubectl` with a prod context onto `kubernetes`, an `aws` prod profile
 * onto `cloud`, a `psql` prod host onto `database`, and so on. Adding a category
 * is a deliberate change to both ends, which is the intended friction.
 */
export const INTENT_CATEGORIES = [
  'kubernetes',
  'cloud',
  'database',
  'logs',
  'deployment',
  'network',
  'other',
] as const;
export type IntentCategory = (typeof INTENT_CATEGORIES)[number];

/**
 * One entity hint — a service, cluster, queue, table or host NAME the local
 * classifier recognized. Bounded and shape-checked so it can carry an
 * identifier and nothing else:
 *
 *   - must start alphanumeric (no flags, no redirections, no `-rf`)
 *   - the remainder allows only identifier punctuation: `. _ - : / @`
 *   - NO whitespace and NO shell metacharacter (`| ; & $ > < ` ( ) * ? ! ~ '"`)
 *   - 128 chars, which is longer than any DNS label chain worth naming and far
 *     shorter than a command line
 */
export const entityHintPattern = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;
export const EntityHintSchema = z.string().regex(entityHintPattern, {
  message:
    'entity hints must be bare identifiers: no whitespace, no shell metacharacters',
});

/**
 * A declared investigation intent, as POSTed by the local bridge after the
 * engineer confirms the prompt (#233). Nothing here is trusted for identity —
 * the actor is always the verified session subject, resolved server-side.
 */
export const DeclaredIntentSchema = z
  .object({
    /** What kind of production surface was reached for. */
    category: z.enum(INTENT_CATEGORIES),
    /**
     * Entities the local classifier recognized, most specific first. MAY be
     * empty: a matched command that named nothing recognizable is still a
     * truthful intent, and an empty list simply means #235's ranking has less
     * to go on. Capped at 10 — a longer list is a dump, not a classification.
     */
    entityHints: z.array(EntityHintSchema).max(10),
    /** When the local investigation began (ISO-8601). */
    startedAt: z.string().datetime(),
  })
  .strict();
export type DeclaredIntent = z.infer<typeof DeclaredIntentSchema>;

/**
 * What the server decided.
 *
 *   attach — an OPEN incident matched; join it rather than open anything (#235)
 *   open   — nothing matched; a provisional incident was opened (#235)
 *   none   — nothing to do: no match, and creating one was not warranted
 *
 * `incidentId`/`workspaceUrl` are present exactly when a room exists to point
 * at, i.e. for `attach` and `open`. `reason` is a short, non-sensitive,
 * machine-stable token for logs and the local prompt — never an echo of the
 * intent.
 */
export const INTENT_DECISIONS = ['attach', 'open', 'none'] as const;
export type IntentDecision = (typeof INTENT_DECISIONS)[number];

export const IntentOutcomeSchema = z.object({
  decision: z.enum(INTENT_DECISIONS),
  incidentId: z.string().uuid().optional(),
  workspaceUrl: z.string().optional(),
  reason: z.string().optional(),
});
export type IntentOutcome = z.infer<typeof IntentOutcomeSchema>;

/** The org-wide auto-attach setting (admin-gated; default OFF). */
export const EdgeAutoAttachViewSchema = z.object({
  edgeAutoAttachEnabled: z.boolean(),
});
export type EdgeAutoAttachView = z.infer<typeof EdgeAutoAttachViewSchema>;

export const SetEdgeAutoAttachSchema = z
  .object({ edgeAutoAttachEnabled: z.boolean() })
  .strict();
export type SetEdgeAutoAttach = z.infer<typeof SetEdgeAutoAttachSchema>;
