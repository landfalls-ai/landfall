# Contract: Subscriber Lifecycle API

All three endpoints below are unauthenticated and rate-limited (research.md
Decision 5). All return a generic success shape regardless of whether the
underlying email/org/token combination was real, valid, or already in a
terminal state — this is deliberate (FR-009's no-enumeration-channel
requirement) and applies uniformly, not just to unsubscribe.

## `POST /public/o/:slug/status/subscribers`

**Body**: `{ "email": "person@example.com" }`

**Response** (always, regardless of outcome): `202 { "status": "pending-confirmation" }`

Behavior:
- Unknown/disabled org (same condition as the read API's 404 case): still
  returns `202` with the same body — an attacker cannot use this endpoint to
  probe organization existence either (extends FR-003's discipline to the
  write side).
- New (org, email) pair: creates a `StatusPageSubscriber` row, sends a
  confirmation email (`status-page-confirm` template) with the confirm link.
- Existing pending (unconfirmed) row for the same pair: regenerates the
  confirm token/expiry and re-sends the confirmation email (handles the
  "link expired, I want to try again" case) rather than erroring.
- Existing confirmed row for the same pair: no email sent, no error surfaced
  differently — same `202` response, so a re-submission cannot be used to
  confirm to an outside caller "this address is already subscribed."
- Existing unsubscribed row for the same pair: treated as new — restarts the
  pending-confirmation cycle (a person can re-subscribe after
  unsubscribing).

## `GET /public/o/:slug/status/subscribers/confirm?token=...`

**Response**: a simple confirmation page/response — implementation detail
for tasks.md, but MUST NOT differ observably between "valid token, now
confirmed" and "invalid/expired/already-used token", beyond what is strictly
necessary for a human to understand what happened (a "you're confirmed" vs
"this link didn't work, try subscribing again" message is fine — a
difference that reveals whether an email address exists in the system is
not).

Behavior on a valid, unexpired, not-yet-consumed token: sets `confirmedAt`,
clears the confirm token fields (so the link cannot be reused).

## `GET /public/o/:slug/status/subscribers/unsubscribe?token=...`

**Response**: a simple confirmation page/response, same non-differentiation
rule as confirm.

Behavior on a valid unsubscribe token belonging to a not-already-unsubscribed
row: sets `unsubscribedAt`. On any other input (bogus token, already
unsubscribed, token for a different org) — no state change, same outward
response (FR-009).

## What this contract explicitly does NOT do

- No authenticated "manage my subscriptions across all orgs" surface — each
  org's subscription is independent, matching `@@unique([tenantId, email])`.
- No bulk export/import of subscriber lists in this increment (an admin-only
  read of the subscriber *count*, not the list of addresses, may be added by
  tasks.md if trivial, but the list of raw email addresses is not exposed
  anywhere — including to org admins — beyond what operational necessity
  requires, since subscriber emails are visitor PII collected outside any
  Landfall account relationship).
