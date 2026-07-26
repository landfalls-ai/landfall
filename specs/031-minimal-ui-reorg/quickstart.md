# Quickstart: Minimal UI Reorganization

How to see each of the four slices once implemented. Assumes the local stack is running (`pnpm dev:up`, `pnpm nx run persistence:db:generate`, `pnpm nx serve core-api`, and the web app served) with at least one organization and one incident.

## Prerequisites

- Apply the new migration (adds `incidents.number`, `organizations.incident_counter`, and backfills existing incidents):
  `pnpm nx run persistence:db:generate && pnpm nx run persistence:migrate` (or the repo's migration command).
- A signed-in user (bearer token in `localStorage['landfall.accessToken']`).

## US1 — Clean top bar with a human-readable incident id

1. Open a war room: `?warroom=1&slug=<org-slug>&incident=<uuid>`.
2. The top bar shows only the incident id, e.g. **"Acme 42"** (organization name + per-org number).
3. Confirm **no** raw UUID/hash appears anywhere on the bar (previously it showed `/ xxxxxxxx`).
4. Reopen the same incident (or as another member) → the **same** number is shown (stable).
5. Create a second incident in the same org → it gets the **next** number.

## US2 — Right-edge side menu (closed by default)

1. On first load, the right edge shows only a **thin rail** (the menu is **closed**) — the chat is still docked on the right, unobstructed.
2. Activate the rail → the menu opens, revealing the former top-bar items: **Status page, Postmortem, Comms, Integrations** links and **Share with agent, Voice, Start investigation** actions.
3. Open the chat too → both the menu and the chat are fully visible and usable at once (no overlap). On a narrow window the menu overlays as a drawer instead of pushing.
4. Collapse the menu via its collapse control → back to the rail (same interaction as the chat).
5. Reload → the menu is closed again on a first visit (`landfall.warroom.menuLayout` default).

## US3 — User icon + profile settings

1. Confirm a small **user icon** in the chrome showing your initials (from your display name; from your email local-part if no name is set).
2. Activate it → the **settings area** opens showing your display name (editable) and email (read-only).
3. Change your display name to a valid value and save → the icon initials and your attribution elsewhere update.
4. Try an invalid name (empty / only spaces / no letters / too long) → the save is rejected and the previous value is kept.
5. Confirm no raw user id/subject is shown anywhere.

## US4 — Consistent top-right back button

1. From the war room, open **Postmortem**, then **Comms**, then the **Status page**.
2. On each, confirm exactly one **back control at the top-right**, identical in shape/label.
3. Activate it → you return to the war room.
4. Enter a **sub-investigation** in the canvas → the "back to the shared canvas" control is also top-right.
5. Confirm no sub-page places a back control on the left or elsewhere.

## Tests

```bash
# Backend: per-org number uniqueness/stability/backfill + profile guard/sanitization
pnpm nx run core-api:test:integration

# Pure formatter unit
pnpm nx run core-api:test   # incident-display-id.spec.ts

# Web chrome: only-id top bar / menu-defaults-closed / top-right back / user-icon initials
pnpm nx run web:test
```

Expected: the top bar renders only the display id and no raw hash; the side menu defaults closed; the back button is top-right on every sub-page; per-org numbers are unique + stable and all existing incidents are backfilled; `PATCH /me` rejects invalid display names and only updates the caller's own profile.
