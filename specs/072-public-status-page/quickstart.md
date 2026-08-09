# Quickstart: Public Status Page + Subscribers

## 1. Enable the page for a scratch organization

As an admin, `PUT /o/<slug>/public-status-page` with
`{"publicStatusPageEnabled": true}` (mirrors `guest-join.controller.ts`'s
shape exactly). Confirm `GET /o/<slug>/public-status-page` reflects it.

## 2. Draft, mark, and approve a public update

1. `POST /o/<slug>/incidents/<incidentId>/comms/messages` with
   `{"channel": "public-status", "kind": "status-update", "body": "..."}`.
2. Confirm `GET /public/o/<slug>/status` does **not** yet show it (still
   only drafted, not approved — spec.md US1 scenario 1).
3. `POST .../messages/:messageId/approve` as a human session.
4. Confirm `GET /public/o/<slug>/status` now shows it, with only `postedAt`/
   `kind`/`body` — no incident id anywhere in the response.

## 3. Subscribe, confirm, get notified

1. `POST /public/o/<slug>/status/subscribers` with an email address. Confirm
   a `202 {"status":"pending-confirmation"}` response and that a
   confirmation email was sent (check the local SMTP mock/log in dev).
2. Follow the confirm link. Confirm `confirmedAt` is now set.
3. Approve a **second** public-status message (step 2 above, repeated).
   Confirm exactly one notification email arrives.
4. Re-`POST` an `approve` call on the **same** `messageId` (simulating a
   retry). Confirm **no second** notification email is sent — this is the
   scenario data-model.md's "Notification dedup" correction exists to cover;
   if this step sends a second email, the idempotency check in the
   approve-hook is missing or wrong.
5. Follow the unsubscribe link. Approve a third message. Confirm no email
   arrives for the unsubscribed address.

## 4. Verify the org-existence-oracle discipline

Compare, byte-for-byte:
- `GET /public/o/this-org-does-not-exist/status`
- `GET /public/o/<a-real-org-that-never-enabled-it>/status`
- `GET /public/o/<a-real-org-that-enabled-then-disabled-it>/status`

All three MUST be identical in status code, headers (modulo `Date`), and
body.

## 5. Verify rate limiting

Issue requests past the configured per-IP threshold against
`GET /public/o/<slug>/status` and confirm a `429` response, then confirm a
normal single request still succeeds immediately after (the limiter is
per-window, not a lockout).

## Out of scope for this quickstart

- Any real (non-scratch) organization's actual status page content.
- Load-testing the rate limiter at production scale.
