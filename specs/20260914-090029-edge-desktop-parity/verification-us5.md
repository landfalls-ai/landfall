# US5 live check — the organization's pages are in the app

**Date**: 2026-09-14 · **Build**: commit `337e5666`, packaged DMG installed to `/Applications`,
driven from CDP (`--remote-debugging-port=9333`) and the main-process inspector. Signed in as
`jhonny@landfalls.ai` (owner of the `landfall` organization), the same account open in Chrome on
`app.landfalls.ai` for the side-by-side.

| quickstart §5 step | Result |
|---|---|
| Home, Incidents, Integrations, Grandbo, Architecture, Settings, Your settings: open in the app and on the web as the same user; compare content and controls | ✅ Each destination reached through the View menu (⌘1 to ⌘7). Every page rendered the `@landfall/org-ui` component with live data through the daemon's `api.request` proxy: `h1` Overview / Incidents / Integrations / Grandbo / Architecture map / Settings / Your settings, the matching rail item active, the org monogram and the signed-in footer present, renderer console clean (no errors, no rejected proxy rows). Screenshots `t081-home.png`, `t081-incidents.png`, `t081-integrations.png`, `t081-grandbo.png`, `t081-architecture.png`, `t081-settings.png`, `t081-your-settings.png`. The web's Incidents page (`?org=1&slug=landfall&tab=incidents`) shows the same rows in the same order with the same chips (severity, classification, status, date) and the same "+ Declare incident" control; the only difference is chrome (the web's rail carries the browser's address bar, the app's rail carries Attach). |
| Incidents pages with "Load more", never a wall | ✅ One page of rows, then "Load more"; the page did not fetch further pages on its own (network requests through the proxy stopped after the first page). Row clicks go to the in-app incident destination (`landfall-edge://…`), not to the browser. |
| As a member (non-admin), Settings is absent from the rail and ⌘6 shows the managed-by-admins text | ⚠️ Not exercised live: the only account available in this session is the organization's owner, and creating a second member account (an invitation to a real mailbox) was not done without asking. The gating is asserted structurally: `nav-rail.spec.tsx` (Settings hidden for `member`, present for `owner`/`admin`), `org-pages.spec.tsx` (`settings-managed-by-admins` rendered for a member, sections for an admin), `app-menu` (⌘6 disabled when `admin` is false). |
| Web app unchanged in behaviour | ✅ `apps/web` builds and its 83 unit tests pass with the pages served from `@landfall/org-ui`; the web incidents page above is the deployed one and behaves as before. |

Also seen on this build: the 429 storm from the earlier check is gone (the daemon throttles
`org.dashboard` to one call per 10 s and the pages fetch through react-query with `retry: false`),
and Grandbo's figure catalogue renders from the lib's own assets, no request to the web origin.
