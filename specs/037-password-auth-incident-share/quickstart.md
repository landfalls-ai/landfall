# Quickstart: Username/Password Auth + Incident Share

Manual verification walkthrough, mirroring the acceptance scenarios in `spec.md`. Assumes the
existing local dev stack (`pnpm dev:up`, MailHog for email capture — same setup already used to
verify magic-link).

## US1/US2 — Register and sign in

1. `POST /auth/register` with a new email + a ≥12-char password → expect 201, `accessToken`
   present, immediately usable on `GET /me`.
2. Repeat step 1 with the same email → expect a clear "already registered" rejection, no
   duplicate `User` row created.
3. `POST /auth/login` with the registered email + correct password → expect 200 + session.
4. `POST /auth/login` with the same email + wrong password → expect 401, generic message (does
   not confirm the email exists).
5. Hammer `POST /auth/login` past the throttle limit → expect 429.

## US3 — Incident-scoped magic link

1. Create a new incident (existing incident-creation flow).
2. Confirm a single-use link arrives via MailHog, scoped to that incident (not a general sign-in
   link).
3. Open the link → land directly inside that incident, no password prompt.
4. Open the same link again → expect the existing 410 "invalid or expired" behavior.
5. Take the link's ticket and attempt to redeem it against a *different* incident's ID → expect
   rejection (ticket claims don't match).

## US4 — Share an incident

1. As a signed-in member inside a war room, trigger "Share" → expect an immediate shareable link
   (one click, no separate agent/CLI setup).
2. Open that link in a second, unauthenticated session with the org's `guestJoinEnabled` OFF
   (default) → expect access denied with a clear explanation.
3. Flip `guestJoinEnabled` ON for that org (existing admin setting) → repeat step 2 → expect the
   second session joins as a named guest.
4. Open the same link as a session that already has an account/membership in that org → expect
   direct entry into the incident (no guest prompt).

## US5 — Reset a forgotten password

1. `POST /auth/password-reset` for a registered email → confirm a single-use reset link arrives
   via MailHog.
2. `POST /auth/password-reset` for a non-registered email → expect the identical 202 response,
   and confirm (via MailHog) that no email was actually sent.
3. Follow the link, `POST /auth/password-reset/confirm` with a new password → expect success,
   then confirm login with the OLD password now fails and the NEW password succeeds.
4. Reuse the same reset link a second time → expect 410 Gone.
