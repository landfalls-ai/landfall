# Phase 0 Research: Public Status Page + Subscribers

## Decision 1: "Approved" is the public-visibility gate, not "sent"

**Decision**: A comms message becomes eligible for the public status page the
moment it has a `comms.message.approved` event with no later state — it does
NOT need to also go through `CommsService.send()`.

**Rationale**: `send()` in this codebase specifically means "handed to an
external `CommsAdapter`" (Slack, an HTTP mock, or the dry-run simulation
adapter — see `comms.service.ts`'s `adaptersFor()`/`selectAdapter()`). No
adapter exists for "publish to Landfall's own public page," and inventing one
just to satisfy the existing `send()` code path would route every public
update through the dry-run `SimulationCommsAdapter` (since no real adapter
would claim a `public-status` channel), producing a `simulated: true` `sent`
event for something that is, in fact, really published. That is a
misleading audit trail. Gating on `approved` instead keeps "send" meaning
exactly what it already means (external push) and adds no new event type
(Constitution Principle IV — zero new event types, per plan.md's Constitution
Check).

**Alternatives considered**:
- Require `send()` too, with a new `PublicStatusPageAdapter`: rejected — see
  above; also adds a real `CommsAdapter` implementation for something that
  isn't actually an outbound push, purely to satisfy an existing state
  machine's shape.
- A wholly separate "publish" action, independent of comms `approve()`:
  rejected — would duplicate the human-approval gate the comms pipeline
  already has, and risk the two gates drifting (a message could be
  "publish"-approved without being comms-approved, or vice versa).

## Decision 2: Public-visibility marker rides the existing `channel` field

**Decision**: `CommsService.draft()`'s existing free-text `channel` parameter
gains one reserved value, e.g. `'public-status'`. A message drafted with that
channel is a public-status candidate; every other channel value is
unaffected. No new field on the draft body.

**Rationale**: The comms draft API already threads `channel` through
unchanged to the message's projected state (`reduceMessage`), and the
`send()` path already dispatches on `channel` via `selectAdapter()`. Adding a
second, independent "is this public" boolean field risks the two disagreeing
(a message on the `slack` channel accidentally also marked public). One
discriminator, reused, cannot disagree with itself.

**Alternatives considered**:
- A new top-level `visibility: 'public' | 'internal'` field: rejected for the
  reason above — two sources of truth for the same underlying question
  ("where is this message allowed to go").

## Decision 3: Subscriber token shape mirrors `PasswordResetToken`

**Decision**: `StatusPageSubscriber` carries `confirmTokenHash` +
`confirmExpiresAt` (consumed once, on confirm) and a separate, long-lived
`unsubscribeTokenHash` (not time-limited, not single-use — an unsubscribe
link should keep working for as long as the subscription exists, unlike a
confirmation link).

**Rationale**: `PasswordResetToken`'s shape
(`email`/`tokenHash`/`expiresAt`/`consumedAt`) is this codebase's
already-established pattern for a single-use, hashed, time-limited,
email-delivered token. The confirm step matches that pattern exactly. The
unsubscribe token is deliberately different — it has no expiry and is not
marked consumed on use, because clicking it twice must be harmless (spec.md
US3 acceptance scenario 3: "an already-used ... unsubscribe link produces no
observable difference in behavior") and a subscriber must always be able to
unsubscribe, not just within a limited window.

**Alternatives considered**:
- One token field reused for both confirm and unsubscribe: rejected — a
  single-use confirm token that must also remain valid indefinitely for
  unsubscribe would need contradictory `consumedAt` semantics.

## Decision 4: The page itself lives in `apps/web`, as an unauthenticated route

**Decision**: The public status page is a new unauthenticated route inside
the existing `apps/web` SPA (alongside the existing password-reset-confirm
flow, `apps/web/src/features/auth/ResetPasswordConfirmForm.tsx` and
`apps/web/src/app/routes.ts`), not a new standalone app, and not part of
`apps/marketing` or `apps/landing`.

**Rationale**: `apps/web` already serves unauthenticated routes (password
reset, likely org-first sign-in per feature 045) — the pattern for "an
unauthenticated page inside the authenticated app's router" is established
there, and `apps/marketing`/`apps/landing` are the product's own marketing
surfaces, not built to render dynamic per-org data. Reusing `apps/web` avoids
a second frontend deployment target for one page.

**Alternatives considered**:
- A new minimal static app: rejected as unnecessary engineering for a single
  page, and this repo's Constitution (Principle VI monorepo discipline)
  favors extending an existing app over adding a new deployable one without
  strong justification.

## Decision 5: Rate limiting and caching on the public endpoints

**Decision**: Reuse `@nestjs/throttler`'s `@Throttle` decorator (already used
on other public, unauthenticated endpoints, e.g.
`opsgenie-webhook.controller.ts`) on the status-read and subscribe endpoints,
with limits generous enough for normal browsing (research suggests
~60 req/min per IP, matching the existing `opsgenie-webhook.controller.ts`
precedent, tuned during implementation against real traffic patterns if
needed) and a `Cache-Control: public, max-age=30` (or similar short TTL) on
the status-read response.

**Rationale**: Consistent, already-adopted mechanism; no new dependency.

**Alternatives considered**:
- A CDN/edge cache layer: out of scope — this repo's existing Caddy-fronted
  deployment (per `deploy/aws/README.md`) can add edge caching later without
  an application-level change, since the `Cache-Control` header is already
  the correct signal for any downstream cache to honor.
