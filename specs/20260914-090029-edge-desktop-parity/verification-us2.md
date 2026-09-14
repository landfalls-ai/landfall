# US2 live check — the incident is a page, and it is the same room as the web

**Date**: 2026-09-14 · **Build**: commit `7a483ee8` + the org-picker fix, packaged as
`Landfall Edge-0.1.0-arm64.dmg`, installed to `/Applications` with no `LANDFALL_*` environment
(`status.config.source = "bundled"`) · **Control plane**: api.landfalls.ai · **Driver**: CDP on the
packaged renderer (`--remote-debugging-port=9333`), the web in Chrome as the same operator.

| quickstart §2 step | Result |
|---|---|
| 1. Open one incident in Edge (Home → Open on "WALKTHROUGH T048b — disposable", Landfall 153) | ✅ The shared war room renders as a page: header (display id, SEV3, resolved, stage, category, elapsed, Share, Start investigation, Reopen), RoomPanel with the timeline (join, finding, claim, resolved), CanvasPanel with toolbar, the five tabs. Screenshots `t051-incident.png`, `t051-context.png` (scratchpad). |
| 2. Edge → web within 5 s | ✅ A chat message sent from Edge's composer ("Edge parity check 2026-09-14T10:31:19.007Z") appeared in Edge's own stream at once (proxied `POST …/events`, mirrored back over `room.events`) and is on the web's war room for the same incident as `jhonny · 01:31 PM`. |
| 2. web → Edge | ⚠️ Not exercised: it needs a message sent on the operator's behalf from the web, which this session did not do without asking. The path is the daemon's existing socket → mirror → `room.events` long-poll, covered by `room-events.spec.ts` (wakes on a pushed `incident.event` within one poll). |
| 3. Context tab | ✅ `ContextView` renders the governance surface inside Edge (main context, who has it, propose form). Tab links are in-app routes; ⌘[ returns to the previous destination. |
| 4. Wi-Fi off → stale badge, composer failure visible | ⚠️ Not exercised remotely (no physical access; toggling Wi-Fi on the operator's machine from a session was not attempted). Covered by `transport.spec.ts` (mirror-served/daemon-down freshness → `StaleBadge`) and `api-request.spec.ts` (a control plane that stops answering yields a visible non-2xx, never a queued success). |
| 6. Guest join by link | ⚠️ Not exercised live (creating a share link is a write on the incident); covered by `api-request.spec.ts` (guest session, guest-ok rows only, `reason: 'rejoin'` on 401) and `incident-page.spec.tsx` (the guest slot). |

## Findings fixed during the check

1. **Home → Open sent an empty incident id** — the shipped `/o/:slug/incidents` list names its id
   `id`; the daemon's client expected `incidentId`. Every "Open" answered "an incident is required".
   Fixed in the client (both spellings), stub now sends the real shape.
2. **The dashboard poll was 3 org requests per second** — the panel polls the daemon every second
   and `org.dashboard` fetched all three lists each time; the edge's 60-per-10 s limit answered 429
   within a minute of signing in (`org.dashboard: a sub-fetch failed … 429`). The daemon now reuses
   its answer for 10 s (`orgDashboardMinIntervalMs`).
3. **A 429 at sign-in stranded the picker on "No organizations yet"** — the single-org
   auto-activation lost to the rate limit and `org.list`'s failure read as an empty list. The
   picker now shows "Landfall could not be reached · Try again" on a stale empty answer, and
   `org.list` activates a lone organization itself.
4. **The daemon build failed to resolve `@landfall/edge-consolidation` from `libs/vetting`** once
   `daemon/attention.ts` imported the vetting fold; the main config gained the same transitive
   aliases the renderer has.

## Still open

- `us1-hydrate.spec.ts` fails whenever a live sign-in left the Keychain item behind; delete
  `ai.landfalls.edge / org-session-refresh-token` before the suite (done here, twice).
- The web app's `getMe` (org name for the display id) is not part of the lib; the page falls back
  to the org session's name, which is what Settings shows.
