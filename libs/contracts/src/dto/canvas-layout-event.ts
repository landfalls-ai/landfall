// canvas-layout-event.ts — feature 20260921-190000 (shared canvas wall). The
// wire schema for `canvas.layout.saved`, a human-only timeline event
// (`HUMAN_ONLY_EVENT_TYPES` in `./incidents.ts`).
//
// This is a SEPARATE schema map from `room-events.ts`'s `ROOM_EVENT_PAYLOAD_
// SCHEMAS`, deliberately not merged into it: that file's own header says
// `ROOM_EVENT_TYPES` is "the twelve NEW timeline event types THIS FEATURE
// adds" (specs/20260921-101054-war-room-chat-context) — adding this type
// there would misattribute it to a feature that did not add it, purely to
// satisfy that array's `satisfies Record<RoomEventType, ZodTypeAny>` check.
// The controller merges both maps into one plain lookup instead
// (`incidents.controller.ts`'s `validateRoomEventPayload`, already a bare-
// string `hasOwnProperty` probe — no signature change needed for a second
// map to join it).
import { z, type ZodTypeAny } from 'zod';
import { CARD_MIN_HEIGHT, CARD_MAX_HEIGHT, MAX_SHARED_LAYOUT_ITEMS } from '@landfall/widget-catalog';

/** Server-stamped like every other human-only-type schema (`chat.message`,
 * #1305); a client value is overwritten at append time. Matches
 * `ChatReactionPayloadSchema`'s shape exactly — the right precedent (a plain
 * `z.object`, no `.strict()`), not `ContextAttachedPayloadSchema`'s
 * discriminated union, which an earlier draft of this feature cited wrongly. */
const DisplayName = z.string().optional();

/** `CardSize`'s wire shape (`libs/warroom-ui/src/warroom/state/canvasLayout.ts`). */
const CanvasLayoutCardSizeSchema = z.object({
  h: z.number().finite().min(CARD_MIN_HEIGHT).max(CARD_MAX_HEIGHT).optional(),
  span: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
});

/**
 * `CanvasLayout`'s wire shape. `order`/`size` are bounded by
 * `MAX_SHARED_LAYOUT_ITEMS` (150) — a DEDICATED constant, not the
 * `MAX_BATCH_WIDGETS` (40) an earlier draft of this feature reused wrongly:
 * that constant bounds a request array the caller controls, not how many
 * items a wall can hold, and the wall already anticipates more than 40 once
 * pinned, historical and artifact items are counted. Id length is 100, not
 * the 200 that constant's OWN ids get — this repo's real widget/artifact ids
 * are well under 100 chars, and a looser bound is pure downside once this
 * event also rides into every edge agent's `read_timeline`
 * (`agentVisible`/the admission gate does not filter it out — it is not
 * bookkeeping, not quarantined, not an un-admitted claim).
 */
const CanvasLayoutSchema = z
  .object({
    v: z.literal(1),
    order: z.array(z.string().min(1).max(100)).max(MAX_SHARED_LAYOUT_ITEMS),
    size: z.record(z.string().min(1).max(100), CanvasLayoutCardSizeSchema),
  })
  .refine((l) => Object.keys(l.size).length <= MAX_SHARED_LAYOUT_ITEMS, {
    message: `size must not exceed ${MAX_SHARED_LAYOUT_ITEMS} entries`,
    path: ['size'],
  });

/**
 * `scope` names WHICH wall this arrangement is for (`'shared'`, or a sub-
 * investigation's `sub:<humanActorId>` — the exact string `CanvasPanel`
 * already computes) — never who shared it (that's `displayName`, stamped
 * server-side). Bounded to this shape so a malformed value can never be
 * persisted; nothing here restricts WHO may write a given scope — the append
 * route has no per-scope authorization, an existing property of the route
 * this feature does not narrow (any teammate can already OPEN another
 * member's sub-investigation canvas by URL; this is the same read-implies-
 * write looseness every other human-only type on this route already has).
 */
const ScopeSchema = z.union([z.literal('shared'), z.string().regex(/^sub:[A-Za-z0-9._:-]{1,100}$/)]);

export const CanvasLayoutSavedPayloadSchema = z.object({
  scope: ScopeSchema,
  layout: CanvasLayoutSchema,
  displayName: DisplayName,
});
export type CanvasLayoutSavedPayload = z.infer<typeof CanvasLayoutSavedPayloadSchema>;

/**
 * The merge point the controller reads. One entry today; the shape exists so
 * a future feature that adds its own human-only event type follows the same
 * pattern instead of reaching into `room-events.ts`'s closed registry.
 */
export const CANVAS_LAYOUT_EVENT_PAYLOAD_SCHEMAS: Record<'canvas.layout.saved', ZodTypeAny> = {
  'canvas.layout.saved': CanvasLayoutSavedPayloadSchema,
};
