# US4 live check — Attach is a picture, not a document

**Date**: 2026-09-14 · **Build**: commit `e955bbdf` + the guest-attach view fix, packaged DMG
installed to `/Applications`, driven from CDP and the main-process inspector.

| quickstart §4 step | Result |
|---|---|
| 1. Attach page is a tile grid: icon, name, found/not found, attached tier | ✅ Nine tiles (eight harnesses + Buzz Desktop): real extracted icons where the bundle has one (VS Code, Claude Desktop), the monogram otherwise; `Found` / `Not found` chips; nothing else on a tile. Screenshot `t067-grid.png`. Reached from the menu's View → Attach (⌘8) while SIGNED OUT — the shell opens in guest mode (Sign in + Attach in the rail), which needed a `selectView` fix found by this check. |
| 2. Click Claude Code: the sheet lists Full / Default / Minimum with tradeoffs visible, "best available here" marked but not selected, unavailable tiers disabled with a reason | ✅ Sheet (`role="dialog"`, `data-explains="attach-claude-code"`) lists the three tiers with their tradeoffs inline, `best available here` on Full, `guardrails block` where measured, three "Attach at this level" buttons, none preselected. Screenshot `t067-sheet.png`. On this machine every tier is selectable (the landfall CLI is installed), so the disabled-with-reason case is covered by `attach-grid.spec.tsx` rather than seen live. The Buzz tile opens the host card (`data-explains="attach-host-buzz"`). |
| 3. Attach at Default: tile shows the tier only after the daemon confirms; a declined attach shows its reason in the sheet | ⚠️ Not exercised live — attaching at Default writes a hook into the operator's own `~/.claude/settings.json` (FR-036 territory) and this session did not do that without asking. The tier-after-confirmation rule is structural (`AttachPage` reads `status.attach`, never the click) and the declined path is covered by `attach-grid.spec.tsx` / `HarnessCard`'s error state. |
| 4. `sc015-first-run` green | ✅ `sc015-first-run`, `us5-attach-modes`, `attach-grid`, `no-prose` all green; edge 964/964. |

Also verified on this build: the app menu now reads "About Landfall Edge" / "Quit Landfall Edge"
(the `app.setName` fix from the US3 check).
