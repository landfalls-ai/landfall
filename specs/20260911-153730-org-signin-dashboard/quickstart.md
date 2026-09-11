# Quickstart: Landfall Edge Organization Sign-In & Dashboard

Manual verification path once implementation lands. Assumes local `core-api` running per the repo
`README.md` and a locally built Edge app (`pnpm nx run edge:build && pnpm nx run edge:package:mac`,
per this session's earlier packaging work).

## 1. First sign-in (User Story 1)

1. Launch a freshly-installed Edge (no prior session on this machine).
2. Open the panel; it should present a "Sign in" affordance (not the harness first-run screen, which
   is unrelated and untouched).
3. Trigger `org.signIn` — the system browser opens to `/cli-auth?nonce=...`; complete your
   organization's normal authentication there.
4. Return to Edge: it should now show a signed-in state (`org.session` returns `signedIn: true`, your
   email, your org name) without any further action.
5. Quit and relaunch Edge. Confirm you're still signed in (Acceptance Scenario 1.2) — no
   re-authentication prompt.

## 2. Dashboard (User Story 2)

1. While signed in, open the dashboard view.
2. Confirm the incidents shown match what the same account sees signed in to the web app **running
   against the same core-api instance Edge is pointed at** — during local development that means the
   locally-served web app (`pnpm nx serve web`), not the deployed site, since a local Edge build talks
   to a local core-api with different data than production. If instead verifying against the deployed
   product, point Edge at the deployed core-api and compare against `app.landfalls.ai` (never
   `dev.landfalls.ai` — see the `use-app-landfalls-ai` operating rule) — but always compare two views
   of the *same* dataset, never a local build against the deployed one.
3. Confirm postmortems and team members shown also match the web app, at whatever role you're signed
   in as.
4. Select an open incident from the dashboard; confirm it opens as a live war room exactly like an
   existing `/j/<code>` link does.
5. Disconnect from the network (or block `api.landfalls.ai`); confirm the dashboard keeps showing its
   last-known data, visibly marked stale, rather than going blank (FR-010).
6. If you belong to more than one organization: switch active org from the dashboard/settings; confirm
   every sub-view (incidents, postmortems, members) updates to the new org only, within ~10 seconds
   (SC-007).

## 3. Settings (User Story 3)

1. Open Settings while signed in — confirm the account/org cluster (who you're signed in as, which
   org, sign-out) is visually separate from the machine-level cluster (launch at login).
2. Toggle "launch at login" on. Quit Edge entirely (not just close the window). Log out of macOS and
   back in (or use `osascript`/System Settings to confirm the login item is registered) — Edge should
   relaunch automatically.
3. Toggle it off; confirm the login item is removed.
4. Sign out (FR-007). Confirm: Settings now shows a sign-in invitation instead of account info; the
   dashboard reverts to today's link-only behavior; machine-level settings (the toggle from step 2)
   are untouched and still readable/changeable.

## 4. Regression check on existing flows (FR-008, SC-006)

1. With no sign-in at all, join an incident via a `/j/<code>` link — confirm this works exactly as it
   does on `dev` today.
2. With no sign-in at all, attach a harness — confirm this is unaffected.
3. While signed in AND mid-incident via a direct link simultaneously (edge case) — confirm both keep
   working without interfering with each other.

## 5. Expiry/revocation (FR-011, edge cases)

1. While the dashboard is open, revoke the account's access to the organization from the web app (or
   let the session expire naturally in a test environment with a shortened TTL).
2. Confirm Edge detects this on its next refresh attempt and returns to a clear, actionable sign-in
   prompt — not stale data displayed as current, and not a silent hang.
