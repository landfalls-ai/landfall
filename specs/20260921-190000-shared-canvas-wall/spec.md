# Feature Specification: a wall two responders can both point at

**Status**: **BLOCKED on one operator decision.** Specified, not scheduled.
**Split from**: `specs/20260921-180000-canvas-polish/` after its senior design review.
**Source**: `specs/20260921-widget-review/review.md` §8 item 1.

## The problem, which is real

Layout lives in each responder's browser. Two people in the same incident never see the same wall,
so "look at the third card" means nothing, and an incident commander cannot arrange the room's
attention. That is worth fixing.

## Why this is not scheduled

One question has to be answered by someone who owns the product, before code.

**Listing a `canvas.layout.saved` event as human-only does not make it human-only.**

The append route refuses a human-only type only when the caller carries an `edge` claim
(`apps/core-api/src/incidents/incidents.controller.ts:115`), and it is default-allow for everything
else. A share-link guest does carry that claim, so listing the type stops somebody's coding agent
joined on a link. But two machine principals do not carry it:

1. **An API key.** `apps/core-api/src/onboarding/session-auth.guard.ts:128-137` builds the user from
   `verifyApiKey` with no `edge` field, as `kind: 'member'`, `issuer: 'api-key'`. The documentation
   describes an API key as the credential for "a CI job, a cron job, a headless machine". **An API
   key can already write every existing human-only event type**; a shared wall would widen that from
   "write an event" to "change what every responder sees".
2. **An Edge-proxied append from a signed-in member**, which attaches the org session and carries no
   `edge` claim, through an allow-listed route with an unvalidated body.

### The decision

**Should the human-only check also refuse an API-key principal?**

- **If yes**: it is a small change, and it would start refusing appends from any automation that
  writes a human-only type today. That is a behaviour change with a blast radius outside this
  feature, and it may break something a customer runs.
- **If no**: the shared wall ships knowing a machine credential can rearrange every responder's
  canvas, and the spec must say so plainly rather than claiming a closure it does not have.

There is no third option where the feature is safe and nothing else changes. That is why this is a
product call and not an implementation detail.

## The other thing that must be designed, not discovered

**The adoption rule cannot be built as it was first written.** "A viewer's own arrangement always
wins" requires telling "never arranged" from "deliberately reset to the default", and the storage
cannot: `loadLayout` returns the same empty value for a missing key that `reset()` persists. A
viewer who reset their wall on purpose would be silently overwritten by the next share.

It needs **three persisted states**, not two — never arranged, arranged their own, following the
shared one — plus the sequence number of the arrangement last adopted or dismissed, so the offer
means "there is a newer one" rather than "there is one". Expressed as a pure function
`decideAdoption({ own, adoptedSeq, sharedSeq })` beside its own test, which is also the only way it
gets automated cover: Playwright does not run in CI, and the node test runner has no storage.

## What is already known, so it need not be rediscovered

- **Do not reuse `LayoutCell`.** It is not dormant (written on every dashboard version) and it is an
  absolute grid while the wall is a flex wrap ordered by id. Put the existing `CanvasLayout` on the
  wire.
- **Three of the four per-viewer keys carry a sub-investigation scope**; `canvasView` does not. The
  fold must be scope-keyed, and whether a personal sub-investigation's arrangement is shareable at
  all is a question the spec should answer.
- **The plumbing is cheap**: the append route, the single-retry conflict hook, and a
  last-writer-wins fold precedent all exist; both `CanvasPanel` call sites already pass the events,
  so the projection needs no new threading; and reusing the event append means no new allow-list row.
- **The fold cannot live beside `pinnedWidgetSeqs`** unless the layout shape moves: that package is
  dependency-free and the dependency runs the other way.
- **`human-only-events.spec.ts` asserts the list equals a hardcoded six-element array** and will
  fail on any addition.
- **Listing the type also buys the author's display name** free, stamped onto every human-only
  event, which is what lets the offer say who shared it.
- **Sharing must be an explicit act**, not a drag side effect: a write per drag burns an incident
  sequence number, contends with chat for it, and makes the shared wall twitch while somebody is
  still arranging.
- **The payload needs a size bound.** The append body is unvalidated and the timeline is refetched
  in full before every human event, so one oversized append degrades the room permanently.
- **Three state modules state in their headers** that a layout is not a fact about the incident.
  This feature argues with that on purpose; the argument is that the shared wall is an offer and a
  viewer's own always wins. Keep the argument in the spec rather than quietly contradicting them.
- **Interactions to state rather than discover**: dragging prunes hidden cards from a viewer's own
  order, so a shared arrangement omits whatever the sharer had hidden; unknown ids append at the end
  identically for everyone, so cards added after a share land last for all; and the wall's order
  contains artifacts as well as widgets, so it is an arrangement of the wall, not of the widgets.
