# US3 live check — the app behaves like a native Mac app

**Date**: 2026-09-14 · **Build**: commit `ae9e3448`, packaged DMG installed to `/Applications`,
launched with `--remote-debugging-port=9333 --inspect=9334` so the menu could be read and driven
from the packaged main process (`Menu.getApplicationMenu()`), the renderer from CDP.

| quickstart §3 step | Result |
|---|---|
| 1. Menu bar: Landfall Edge / Edit / View / Window / Help | ✅ `["Landfall Edge","Edit","View","Window","Help"]`. View: Home ⌘1 … Your settings ⌘7, Attach ⌘8, Back ⌘[, Toggle Full Screen; Landfall Edge: About, Settings… ⌘,, Services, Hide/Hide Others/Show All, Quit ⌘Q. |
| 1. Gating | ✅ Signed out: the seven org items disabled, Attach enabled, Back disabled. After sign-in (owner): all enabled. |
| 1. Items drive the renderer | ✅ View → Attach lands on the Attach page (rail active item `attach`); Settings… lands on Settings (`settings`, "This machine" card present); Back returns to the previous destination and is enabled only when there is one. |
| 1. `⌘1–⌘8` / `⌘[` as keystrokes | ⚠️ Accelerators are registered on the items (read back above); pressing them needs a keyboard on the machine, which this session did not have. ⌘[ is also handled in the renderer (`App.tsx`) and drove Back in the US2 check. |
| 2. Badge + notification from a second account | ⚠️ Not exercised live: no second account with a proposal awaiting this operator's vote. `app.dock.getBadge()` read `""` with nothing waiting (correct). The reducer is covered by `attention-surface.spec.ts` (new item → one notification, seen → none, zero → cleared). |
| 3. OS light/dark on the shared palette | ✅ `System Events → appearance preferences → dark mode true`: the renderer reported `prefers-color-scheme: dark` and `body` background `rgb(13,13,13)` within 2 s; back to light: `rgb(255,255,255)`. Screenshot `t061-dark.png` (Attach page, dark). |
| 3. No prose on any page | ✅ `no-prose.spec.tsx` green for Welcome, NavRail, Settings (both states), OrgSwitcher (both modes), GuardrailIndicator, IncidentPage. ⚠️ The Attach page still renders the pre-feature `AttachModePicker` (paragraphs per tier, visible in `t061-dark.png`) — US4 (T062–T067) replaces it with the tile grid + sheet, and the page joins `no-prose.spec.tsx` then. |

## Finding fixed during the check

- The About/Hide/Quit roles read "edge" (package.json `name`) — `app.setName('Landfall Edge')`
  is now called before the menu is built. Verified on the next packaged build (US4's).
