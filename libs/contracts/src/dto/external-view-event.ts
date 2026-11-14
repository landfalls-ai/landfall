// external-view-event.ts — the wire schema for `external.view.linked`: a link from the room to
// a view of the incident somewhere else (a dashboard, a saved search, a trace, a view another
// product rendered for this incident).
//
// Generic on purpose. Landfall does not embed another product's pages and knows nothing about
// any of them: whoever holds a useful view (a person, an agent, an automation acting through an
// API key) posts its URL and a label through the ordinary append route, and the room shows it as
// a line that opens the view in a new tab. The row is room-wide, not part of any one person's
// sub-investigation.
//
// Open to every principal that can append to the room, like `chat.message`: a link is evidence
// to look at, not a decision about the room, and a chat message can already carry one.
//
// A separate schema map, the same way `./canvas-layout-event.ts` keeps its own: `room-events.ts`'s
// registry is closed to the twelve types that feature added. The append route merges every map
// into one lookup.
import { z, type ZodTypeAny } from 'zod';

export const EXTERNAL_VIEW_LINKED = 'external.view.linked' as const;

/** The longest URL a room keeps. Long enough for a search with its query in the URL. */
export const EXTERNAL_VIEW_URL_MAX = 2048;

export const ExternalViewLinkedPayloadSchema = z.object({
  /** http(s) only: anything else could run in the reader's browser. */
  url: z
    .string()
    .trim()
    .max(EXTERNAL_VIEW_URL_MAX)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), { message: 'url must be an http(s) URL' }),
  /** What the view shows, e.g. "Error patterns for checkout, last hour". */
  label: z.string().trim().min(1).max(120),
  /** Where the view lives, as people call it, e.g. a product name. Text only. */
  source: z.string().trim().min(1).max(60).optional(),
});
export type ExternalViewLinkedPayload = z.infer<typeof ExternalViewLinkedPayloadSchema>;

export const EXTERNAL_VIEW_EVENT_PAYLOAD_SCHEMAS: Record<string, ZodTypeAny> = {
  [EXTERNAL_VIEW_LINKED]: ExternalViewLinkedPayloadSchema,
};
