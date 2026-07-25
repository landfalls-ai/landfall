# Quickstart — Feature 024 (Authenticated + Guest Access, Human Identity, Live-Build UI)

Shows how to exercise each user story once implemented. Builds on the running dev stack
(`pnpm dev:up`, core-api :3001, web :5173, Keycloak :8080, MailHog :8025).

## US1 — Authenticated member joins without a share link (OAuth)
```bash
claude mcp add landfall -- node <repo>/libs/edge-bridge/bin/landfall.mjs serve
landfall login                       # opens the browser to Keycloak; sign in once
# a coding agent now calls join_war_room WITHOUT a share link:
#   join_war_room({ name: "<from profile>" })  -> admitted as the authenticated member
landfall logout                      # clears the cached token; next join re-prompts
```
Expect: first `login` opens a browser (loopback redirect) and caches a token; subsequent joins are automatic; an expired/revoked token forces re-auth. The member is admitted with **no share link**, on REST + realtime + MCP alike.

## US2 — No hashes, initials + name everywhere
- Open a war room with a member, a guest, and an agent present.
- Confirm presence tiles, chat attribution, the "who's doing what" summary, sub-investigation tiles, the status-page feed, and the postmortem participants all show **name + initials avatar** — never a UUID.
- Try to join an agent with a blank name → rejected until a name is given.

## US3 — Admin guest-join toggle
```bash
# as an org admin:
curl -X PUT localhost:3001/o/<slug>/guest-join -H "authorization: Bearer <ADMIN>" \
  -H 'content-type: application/json' -d '{"guestJoinEnabled": true}'
curl localhost:3001/o/<slug>/guest-join -H "authorization: Bearer <ADMIN>"   # {guestJoinEnabled:true}
# non-admin PUT -> 403 ; audit log shows the change
```
- With it OFF: an unauthenticated share-link redeem → `403 guest_join_disabled`.
- With it ON: redeem with `{ "guestDisplayName": "Vendor Dana" }` → admitted as a **guest** (badge), scoped to that incident, read + propose only.

## US4 — Collapsible & draggable chat
- Collapse the chat panel → canvas expands; a persistent affordance re-opens it.
- Drag/resize the panel; reload → the layout (collapsed/position/size) is restored (per-user, localStorage).

## US5 — Watch a widget being built
- Start an investigation (or an edge agent posts a widget).
- Observe a chat line narrating the build ("building '<title>' — running <query>…") + a **skeleton** placeholder on the canvas, which transitions into the rendered widget with data. A failed build clears the skeleton (no stuck empty card).

## Traceability
| Try this | Proves |
|---|---|
| `landfall login` then join with no share link | US1, FR-001..006, SC-001 |
| Every surface shows name+initials; blank-name join blocked | US2, FR-014..019, SC-002/003 |
| Toggle guest-join; OFF refuses, ON admits named guest; non-admin 403; audit entry | US3, FR-007..013, SC-004/005 |
| Collapse/drag/resize chat; reload restores | US4, FR-020..022, SC-006 |
| Widget building skeleton + narration → rendered | US5, FR-023..025, SC-007 |
| Remediations still propose-only; guest can't execute/admin; no cross-incident | FR-026, SC-008 |
