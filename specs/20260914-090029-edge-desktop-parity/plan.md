# Implementation Plan: Landfall Edge Desktop Parity

**Branch**: `20260914-090029-edge-desktop-parity` | **Date**: 2026-09-14 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260914-090029-edge-desktop-parity/spec.md`

## Summary

Make the macOS app a native client of the same Landfall the web app serves: the web's shell and
destinations, the incident as a page with the web's five tabs and the live war room, the
organization's pages, an icon-driven Attach with no prose, a self-installing dependency set, SSO
via the existing browser handoff, and a one-action Buzz attach. The single architectural move is
a **transport seam** on `libs/warroom-ui`'s host (`research.md` R1–R3): the shared war-room
components keep fetching through their one request function and one realtime hook, and in Edge
those two paths are routed over the existing preload bridge to a guarded daemon proxy verb and a
mirror-backed long-poll. The renderer stays credential-free behind `connect-src 'none'`; the daemon
keeps holding both sessions and outliving the panel. Organization pages are extracted from
`apps/web` into a new `libs/org-ui` rather than copied. Seven live bugs found by the review are
the plan's Phase 0. Buzz's floor is one owner action (a prepared import), and self-update waits
for Apple signing.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22.23 (Electron 44 bundles the runtime; the daemon runs
under `ELECTRON_RUN_AS_NODE=1`)  
**Primary Dependencies**: Electron 44, electron-vite 5, electron-builder 26, React 18,
TanStack Query 5, socket.io-client 4.8 (web only after R3), `@landfall/warroom-ui`, new
`@landfall/org-ui`, `electron-updater` (gated), `@agentclientprotocol/{claude-agent-acp@0.70.0,
codex-acp@1.7.0}` vendored at build  
**Storage**: the daemon's encrypted SQLite mirror (`node:sqlite`, unchanged schema); per-machine
viewer state in `localStorage`/`settings.json`; Keychain for the org refresh token (unchanged)  
**Testing**: Jest (`apps/edge/jest.config.ts`, 855 tests today), `react-dom/server` render specs
for pages (new `no-prose.spec.tsx`), the existing `sc015-first-run.spec.ts`,
`us7-buzz-attach.spec.ts` with `createUs5Sandbox`, `panel-surface`/`us6-contract-prohibited`
bridge guards; web `nx test web`/`typecheck` after the extraction  
**Target Platform**: macOS 13+ (arm64 first; x64 via the same electron-builder targets)  
**Project Type**: desktop app (`apps/edge`) + two monorepo libraries (`libs/warroom-ui` seam,
new `libs/org-ui`) + web app re-exports (`apps/web`)  
**Performance Goals**: action visible cross-client ≤ 5 s (SC-002); incident page reopen ≤ 3 s
(SC-008); long-poll wake ≤ 1 s after a mirror write  
**Constraints**: panel holds no credential (`FORBIDDEN_VERBS`), CSP `connect-src 'none'`, reads
never await the network (`read-verbs.ts` rule; A6 for the incident), daemon survives panel quit
(FR-040/SC-012), suggest-only remediation, no Nostr key in Landfall's custody, no Apple signing
yet (T001)  
**Scale/Scope**: one responder per machine; organizations with hundreds of incidents (paged);
~9 destinations, 5 incident tabs, 8 harnesses + 1 host; ~60 proxied API routes

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Electron primitives for menus/theme/notifications/badge (R5); `electron-updater` adopted over Sparkle (R13); GoReleaser `checksums.txt` for CLI verification (R11); vendored published adapters, not forks (R10). The only new plumbing is the transport seam — ~30 lines in the lib + one verb — evaluated against a generic RPC framework and rejected as plumbing-for-plumbing (`research.md` § Constitution-relevant evaluations). |
| II. Security & tenant isolation | PASS | `api.request` is default-deny: origin fixed to the daemon's `apiBase`, path-only params, an explicit `(method, path)` allow-list (`contracts/transport-seam.md` §3) enforced daemon-side with a build-time spec that every lib api function has exactly one row; token selection by path, 401 → one refresh; no token, cookie or header crosses the bridge (§2 rule 6). Preload allow-list and `FORBIDDEN_VERBS` unchanged (`preload.ts:44-51`, `protocol.ts:368-381`). Tenant isolation is core-api's guards, unchanged — every proxied call carries a real session the server already scopes. Buzz identity never in Landfall's custody (FR-031, `contracts/buzz-one-action.md` §1). |
| III. Stateless & N-up safe | PASS (N/A server-side) | No new server code. Daemon-side additions (`room.events` waiters, `attention` fold, `components`) are per-machine, single-daemon-per-workspace by the existing lock (`main.ts` "one daemon per workspace" invariant, `ipc/server.ts`); no in-process state is correctness state — the mirror is. |
| IV. Event-sourced truth & provenance | PASS | No new event types; the incident page appends through the same `POST …/events` and edge routes the web uses (`contracts/transport-seam.md` §3), so provenance and actor come from the server as today. `room.events` serves the mirror, which is a replay of the server log (`mirror_entry` keyed on `seq`, `store.ts`). `attention` is a fold over that log using the same `libs/vetting` fold the server uses (`App.tsx:202-220`). |
| V. Suggest only, one approval | PASS | No approve/execute route exists in the allow-list (§3 has no `remediation/*approve*` or `execute` pattern); `FORBIDDEN_VERBS` keeps `approve`/`permit`/`allowAction`. Comms sends go through the web's existing comms approval routes proxied unchanged — the same gate, not a parallel sender. |
| VI. Monorepo & NestJS | PASS | Everything lands in `apps/edge`, `libs/warroom-ui`, new `libs/org-ui`, `apps/web` re-exports (`research.md` R4). The persona pack and the CLI stay in their recorded distribution-exception repos; the CLI follow-up (R11 Verify) is its own PR after this one, per the standing rhythm. Nothing new leaves the monorepo. |
| VII. Spec-driven, test-backed | PASS | Four contracts in `contracts/`; each verb gets a spec in the existing daemon-verb style; `no-prose.spec.tsx` makes SC-004 a test; `sc015-first-run.spec.ts` and the bridge guards stay green; quickstart lists the live checks (Buzz import, mic permission, CLI path) that cannot be unit-tested and must be run before Done. |

**Integration Definition of Done** — Buzz is an existing integration whose attach flow is
materially changed (R12); the CLI install touches the Minimum tier. Items 2–5 are inherited from
`specs/20260905-104436-buzz-acp-integration` and unchanged by this feature.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `/edge` page (added 2026-09-13) and `integrations/Buzz.tsx` updated with the one-action flow and screenshots (FR-036, `contracts/buzz-one-action.md` §5). |
| 2. Dynamic agent access via the signal catalog | UNCHANGED | Edge is a client, not a telemetry source; Buzz's agent access is via ACP/MCP from the prior feature. |
| 3. Can open an incident from its own signal | UNCHANGED | Buzz triggering exists (`apps/docs/src/pages/triggering/Buzz.tsx`); not touched. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | One paragraph: Edge attaches to Buzz by prepared import; identity stays in Buzz. |
| 5. Locally runnable with no real credentials | PASS (inherited) | `test/support/fake-buzz-acp.ts`, `installFakeBuzzCli` in `us7-buzz-attach.spec.ts`; the snapshot writer is testable in the same sandbox (the fixture file is Edge's own). |

**Post-design re-check (after Phase 1)**: unchanged, with one deliberate widening recorded below —
`api.request` serves organization-level reads over the network from a panel that used to read the
mirror only. Appendix A6's incident-scoped guarantee is preserved by rule §2.5 (incident events
and frame are mirror-served); the widening is for surfaces that are network-native on the web too.

**Mandatory senior design review** (constitution v1.3.0): **not yet run**. It must check, against
live source: the three-call-site claim (R1), the session/audience each allow-list row needs (R2
Verify), whether `voice.partial`/`incident.delivery` are storable for the long-poll (R3 Verify),
`process.resourcesPath` under `ELECTRON_RUN_AS_NODE` (R9), adapter `bin` entries and native deps
(R10), `landfall install`'s command path (R11), Buzz's importer minting identity (R12 — live),
`uninstall.js` in user mode (R14), and the `useMyRole`/`me` dependency for the extraction (R4).

## Project Structure

### Documentation (this feature)

```text
specs/20260914-090029-edge-desktop-parity/
├── plan.md
├── research.md              # R1–R15
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── transport-seam.md    # WarRoomHost.transport, api.request, room.events, attention, preload
│   ├── panel-navigation.md  # destinations, incident page, menus, sheets, no-prose, appearance
│   ├── self-install.md      # edge-config.json, vendored adapters, CLI install, removal, updates
│   └── buzz-one-action.md   # prepared import snapshot, flow, live verification
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks, after the senior review
```

### Source Code (repository root)

```text
libs/warroom-ui/src/
├── host.ts                        # + transport?: WarRoomTransport (R1)
├── api/client.ts                  # request() → transport?.request ?? fetch
├── api/warroom.ts                 # :181 artifact fetch → transport
└── warroom/hooks/useLiveRoom.ts   # io() → transport?.realtime ?? socketIoRealtime

libs/org-ui/                       # NEW (R4): moved from apps/web, re-exported there
├── src/pages/{Overview,Incidents,Integrations,Grandbo,Architecture,OrgSettings,YourSettings}.tsx
├── src/docs/{DocShell,PostmortemPage,CommsPage,StatusPage}.tsx
├── src/api/*.ts                   # integrations, marketplace, vendorStatus, architectureMap, org-memory, …
├── src/host.ts                    # OrgHost { href, useMyRole }
└── package.json, project.json, tsconfig, jest

apps/web/src/
├── api/index.ts                   # re-exports from @landfall/org-ui (unchanged surface)
└── pages/*.tsx                    # thin wrappers over libs/org-ui where pages moved

apps/edge/
├── build/edge-config.json         # R9
├── build/vendor-adapters.mjs      # R10 (build step), build/adapters/ (output, extraResources)
├── electron-builder.yml           # extraResources: edge-config.json, adapters/; mic entitlement
├── src/daemon/ipc/protocol.ts     # PROXY_VERBS ['api.request']; READ_VERBS + room.events, attention, components
├── src/daemon/ipc/proxy-allowlist.ts   # (method, path) table + spec generator
├── src/daemon/ipc/proxy-verbs.ts  # api.request handler: origin, allow-list, token by path, envelope
├── src/daemon/control-plane/live-room.ts   # notify room.events waiters
├── src/daemon/main.ts             # resolve{Api,Web}Base bundled fallback; attention fold; components; Buzz snapshot
├── src/daemon/acp/{adapters,connect}.ts    # bundled launch kind
├── src/daemon/harness/{discover,cli-install,buzz-host}.ts  # managed CLI path; snapshot writer; draftCreate removed
├── src/panel/main.ts              # application menu, attention poll → badge/notification, nav channel
├── src/panel/preload.ts           # + PROXY_VERBS; landfallEdgeNav bridge
├── src/panel/ui/
│   ├── main.tsx                   # configureWarRoomUi({ transport, href → navigation })
│   ├── transport.ts               # request()/realtime() over the bridge
│   ├── App.tsx                    # Destination state machine (data-model §4)
│   ├── pages/{Home,Incidents,Integrations,Grandbo,Architecture,OrgSettings,YourSettings,Attach,Incident}.tsx
│   ├── AttachGrid.tsx, AttachSheet.tsx   # tiles + sheet over HarnessCard/HostCard
│   ├── NavRail.tsx                # seven destinations + Attach, collapse, guest mode
│   └── panel.css                  # layout only, shared tokens (R6)
├── src/uninstall/index.ts         # user-mode path (R14)
└── test/
    ├── transport.spec.ts, proxy-allowlist.spec.ts, room-events.spec.ts, attention.spec.ts
    ├── no-prose.spec.tsx, incident-page.spec.tsx, nav-rail.spec.tsx
    ├── cli-install.spec.ts, components.spec.ts, buzz-snapshot.spec.ts
    └── (updated) panel-surface, us6-contract-prohibited, ipc-server, us7-buzz-attach, us6-fallback

apps/docs/src/pages/Edge.tsx, integrations/Buzz.tsx, architecture/Integrations.tsx   # FR-036
```

**Structure Decision**: two libraries carry the shared surfaces (`libs/warroom-ui` for the
incident, new `libs/org-ui` for the organization), both host-driven; `apps/edge` composes them
exactly as `apps/web` does and adds only what a desktop needs (menus, badge, sheets, install). No
server changes. The daemon gains three verbs and one allow-list module; the renderer gains a
transport and pages, never a credential.

## Delivery phases (dependency order; each usable alone)

| Phase | Stories | Gate |
|---|---|---|
| 0 — fix what is broken | (review bugs 01–07, stale comments) | fresh DMG signs in with no env; Buzz tile renders; suite green |
| 1 — native shell | US3, US4, part of US1 (org picker), incident **page** shell with today's mirror-backed content | `sc015`, `no-prose` green; every FR-033 tradeoff inline in its sheet |
| 2 — the real war room | US2 | **senior design review passed**; side-by-side parity within 5 s; offline stale-marked |
| 3 — org pages | US5 | `libs/org-ui` extraction; web tests green; no duplicate page |
| 4 — self-sufficiency | US6, US7 | clean-Mac Full attach; CLI one-click; Buzz one action verified live; updater only if signed |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| A6 widened: the panel reads organization-level data over the network via `api.request` (Appendix A6 says every read hits the local mirror) | The organization's pages are network-native on the web; mirroring an entire organization is not what the mirror is for | Keeping the panel mirror-only means the org pages cannot exist in the app — the operator's scope decision requires them. The incident stays mirror-served (§2.5), so A6's actual guarantee (a partition degrades an incident read to stale, never a hang) holds where it was written for. |
| A4 "never fork/vendor adapters" read literally forbids shipping the two ACP packages in the bundle | FR-024: Full tier must work with no Node and no network | Keeping `npx` keeps the dependency; the packages are installed pinned and unmodified at build time — the fork rule's purpose (don't diverge from upstream) is preserved. |
| A new library (`libs/org-ui`) | FR-023 forbids two implementations of a page; `libs/warroom-ui` is deliberately incident-scoped (`host.ts:88-96`) | Putting org pages into `warroom-ui` would widen its `href` to the whole shell, the exact growth its header prevents; copying is forbidden by FR-023. |
