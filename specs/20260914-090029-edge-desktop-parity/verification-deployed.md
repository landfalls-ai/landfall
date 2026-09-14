# Verification: Landfall Edge Desktop Parity

**Date**: 2026-09-14 · **Branch**: `20260914-090029-edge-desktop-parity` · **PR**: [#2241](https://github.com/landfalls-ai/landfall/pull/2241).

Every user story was checked live on the operator's Mac against `app.landfalls.ai` /
`api.landfalls.ai` with a packaged, unsigned DMG installed to `/Applications`, driven over CDP
(`--remote-debugging-port=9333`), the main-process inspector (`--inspect=9334`) and the shell.
The per-story records are the source; this file is the index and the list of what is still owed.

| Story | Record | Verdict |
|---|---|---|
| US1 — sign in and see the organization | covered by US2/US5 (`verification-us2.md`, `verification-us5.md`) | ✅ browser handoff, org picker, session survives relaunch |
| US2 — the incident is a page | `verification-us2.md` | ✅ the shared war room renders through the daemon proxy; a message sent from Edge appears on the web |
| US3 — a native app | `verification-us3.md` | ✅ menu, shortcuts, theme, Dock badge |
| US4 — Attach is a picture | `verification-us4.md` | ✅ grid and sheet; a Default attach was not exercised on the operator's harness |
| US5 — the organization's pages | `verification-us5.md` | ✅ seven destinations side by side with the web; non-admin Settings asserted by spec, not seen |
| US6 — the app installs what it needs | `verification-us6.md` | ✅ with caveats: Full tier with no Node/npx (`ps` shows the adapter under the app binary), CLI install (binary only), removal dry run; not on a clean account |
| US7 — Buzz is one action | `verification-us7.md` | ⚠️ the snapshot, Finder reveal and sheet verified; the import in Buzz itself is a GUI action left for the operator |

## Regression (quickstart §8)

- `pnpm exec jest --config apps/edge/jest.config.ts --runInBand`: 1027/1027 (after the last live
  sign-in's Keychain item was deleted), re-run green after merging `origin/dev`.
- `pnpm nx run-many -t typecheck,lint,test -p edge,web,warroom-ui,org-ui,docs`: green; warroom-ui
  455, org-ui 83, web 83.
- `apps/web` builds and its unit tests pass with the pages served from `libs/org-ui`.

## Found live and fixed on this branch (each has a spec now)

1. Sign-in threw "Set LANDFALL_WEB_BASE" on every packaged install: no control-plane config was
   bundled (`edge-config.json`, T007/T008).
2. `./buzz-host` was not a build entry (T009); the shim resolved a hardcoded `/Applications`
   path (T011); the panel's tokens did not exist (T012).
3. The incidents dashboard tripped Caddy's 60 req/10 s limit (dashboard throttled; the pages now
   fetch through react-query with `retry: false`).
4. The API returns `id`, the client expected `incidentId`; "an incident is required" on open.
5. The app menu read "About edge" (`app.setName`).
6. Attach was unreachable signed out (`selectView`), and so was the app's own Settings page.
7. Every script run outside the asar (`uninstall.js`, `acp-agent.js`, `mcp-serve.js`) had never
   worked from a packaged bundle: sibling chunks and bare package requires. `dist/main` now ships
   whole as `Resources/main/`, the runtime packages are bundled (`bundle-layout.spec.ts`).
8. The Full-tier adapters' SDKs pull the harness's own 250-300 MB native binary as an optional
   dependency; installed with `--omit=optional` and pointed at the installed harness instead.

## Still owed by the operator

- **Buzz import** (quickstart §7 step 2): import `~/Library/Application Support/ai.landfalls.edge/
  buzz/landfall.agent.json` in Buzz Desktop, pick a channel, Save; record whether Buzz accepts a
  file with no `pubkey`, whether `agent_command_override` survives, and whether Buzz spawns the
  in-bundle path. If import cannot mint identity, the recorded fallback is the paste step inside
  the sheet.
- **Upstream request to Block** (T101): drafted in `verification-us7.md`; file on `block/buzz` as
  `jhonny-landfalls` once approved.
- **CLI follow-up** in `landfalls-ai/landfall-cli`: `landfall install` writes the bare `landfall`
  command; write the absolute path it was invoked from so a managed install resolves without a
  PATH change (`cli-install.ts`'s header).
- **A clean-account run** of quickstart §6 (no Homebrew, no Node) and the non-admin Settings check
  of §5 (a member account).
- **Signing** (T001 of the Edge feature): the in-app updater and the feed publish are compiled in
  and wired but gated on `can_sign`; unsigned builds update by DMG, as the docs say.
- The Buzz docs page's screenshot of the sheet (captured; the import step's screenshot waits for
  the import).
