# Contract: Catch-up view, renderer, and route

## Pure functions (`@landfall/context-frame`)

```ts
buildCatchUp(brief: FrameBrief, opts: {
  audience: 'room' | 'external';
  incidentLabel: string;
  title: string | null;
  asOf: string;
  asOfSeq: number;
  pages?: Array<{ displayName: string; pagedAt?: string }>; // undefined → pagesIncluded=false
  limit?: number; // default 5
}): CatchUpView

renderCatchUpText(view: CatchUpView, roomLink: string, opts?: { heading?: 'handoff' | 'resolve'; resolution?: { by?: string; note?: string } }): string
```

### Rules (each one is tested)

1. **Known** contains only `brief.established`. A `workingTheory` item never appears under Known.
2. **Audience.** With `audience: 'external'`, no `workingTheory` item appears anywhere. With `'room'`, working theories appear under Pending with kind `unconfirmed`.
3. **Quarantine.** Quarantined content is already absent from `FrameBrief`. `buildCatchUp` adds no other source of items.
4. **Bounds.** At most `limit` items per section, newest first by `seq`, with page items last. `more` counts the rest.
5. **Text.** Each item's `text` is one line of at most 240 characters.
6. **Determinism.** Calling twice on the same input returns deep-equal output, and `renderCatchUpText` returns identical strings.
7. **Rendered text.**
   - Fixed English headings: "Known", "Tried", "Pending".
   - "Still open at resolution" replaces "Pending" when `heading: 'resolve'`.
   - An empty section renders as "Nothing recorded yet."
   - A cut section adds "and N more in the room".
   - Never contains a UUID. Callers pass `incidentLabel`.

## HTTP

`GET /o/:slug/incidents/:incidentId/oncall/catch-up`

- **Guards**: `SessionAuthGuard` and `PoliciesGuard`, the same as every `OnCallController` route. A member of another organization gets the same 404 or 403 as the controller's other routes.
- **200** returns the `CatchUpView` with `audience: 'room'` and pages included. When the incident is not open, it still returns the view, and the client hides the card.
- Records nothing.

## Agent copy

`ContextFrame.brief.catchUp?: CatchUpView`. It has `audience: 'room'` and `pagesIncluded: false`, and is reached through `get_brief`'s verbatim `brief` field.
