# Implementation Plan: Landfall Edge Desktop Parity

**Branch**: `20260914-090029-edge-desktop-parity` | **Date**: 2026-09-14 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260914-090029-edge-desktop-parity/spec.md`

## Summary

Make the macOS app a native client of the same Landfall the web app serves: the web's shell and
destinations, the incident as a page with the web's five tabs and the live war room, the
organization's pages, an icon-driven Attach with no prose, a self-installing dependency set, SSO
via the existing browser handoff, and a one-action Buzz attach. The single architectural move is
a **transport seam** on `libs/warroom-ui`'s host (`research.md` R1–R3): the shared war-room
components keep their one request function and one realtime hook, and in Edge those paths are
routed over the existing preload bridge to a guarded daemon proxy verb and a mirror-backed
long-poll. The renderer stays credential-free behind `connect-src 'none'`; the daemon keeps holding
both sessions and outliving the panel. Organization pages are extracted from `apps/web` into a
new `libs/org-ui` behind five named prerequisites (R4). Eight live bugs (seven from the review,
one from the senior review) are Phase 0. Buzz's floor is one owner action (a prepared import);
self-update waits for Apple signing.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22.23 (Electron 44 bundles the runtime; the daemon runs
under `ELECTRON_RUN_AS_NODE=1`)  
**Primary Dependencies**: Electron 44, electron-vite 5, electron-builder 26, React 18,
TanStack Query 5, socket.io-client 4.8 (daemon and web; lazily imported in the lib, absent from
the Edge renderer bundle after R1), `@landfall/warroom-ui`, new `@landfall/org-ui`,
`electron-updater` (gated), `@agentclientprotocol/{claude-agent-acp@0.70.0, codex-acp@1.7.0}`
vendored at build  
**Storage**: the daemon's encrypted SQLite mirror (`node:sqlite`, unchanged schema) plus two
bounded in-memory buffers (deliveries, voice partials); per-machine viewer state in
`localStorage`/`settings.json`; Keychain for the org refresh token (unchanged)  
**Testing**: Jest (`apps/edge/jest.config.ts`, 855 tests today; gains `.tsx` matching, a
`react-jsx` spec tsconfig and css/asset stubs per R15), `react-dom/server` page specs
(`no-prose.spec.tsx`), `sc015-first-run.spec.ts`, `us7-buzz-attach.spec.ts` with
`createUs5Sandbox`, the bridge guards (`panel-surface`, `us6-contract-prohibited`, `ipc-server`);
web `nx test web`/`typecheck` after the extraction  
**Target Platform**: macOS 13+ (arm64 first; x64 via the same electron-builder targets)  
**Project Type**: desktop app (`apps/edge`) + two monorepo libraries (`libs/warroom-ui` seam,
new `libs/org-ui`) + web app re-exports (`apps/web`)  
**Performance Goals**: action visible cross-client ≤ 5 s (SC-002); incident page reopen ≤ 3 s
(SC-008); long-poll wake ≤ 1 s after a mirror write  
**Constraints**: panel holds no credential (`FORBIDDEN_VERBS`), CSP `connect-src 'none'`, reads
never await the network (`read-verbs.ts` rule; one named exception for the voice ring, R3),
daemon survives panel quit (FR-016), suggest-only remediation, no Nostr key in Landfall's custody
(FR-031), no Apple signing yet (T001), IPC frame cap 1 MiB (R16)  
**Scale/Scope**: one responder per machine; organizations with hundreds of incidents (paged);
9 destinations, 5 incident tabs, 8 harnesses + 1 host; about 26 allow-list rows for the incident
surface (generated from source, `contracts/transport-seam.md` §3) plus the org modules' rows in
Phase 3

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Electron primitives for menus/theme/notifications/badge (R5); `electron-updater` over Sparkle (R13); GoReleaser `checksums.txt` for CLI verification (R11); vendored published adapters, not forks (R10). New plumbing is the transport seam (~30 lines in the lib + one verb + one long-poll), evaluated against a generic RPC framework and rejected (`research.md` § Constitution-relevant evaluations). |
| II. Security & tenant isolation | PASS with two recorded widenings | `api.request` is default-deny: origin fixed to the daemon's `apiBase`, path-only params, an allow-list **generated from the lib's source** (`contracts/transport-seam.md` §3) with a build-time spec, session chosen daemon-side (org token when signed in; incident session only as a guest, with the rows a guest may not call named), 401 handled per session (R2). Nothing token-shaped crosses the bridge; `status.viewer` carries a subject only and a spec asserts it (§5). **Widening 1**: the panel can now trigger organization-level network reads (Appendix A6, Complexity Tracking). **Widening 2**: `installComponent` (R11) downloads a binary and spawns the CLI installer from a panel-callable verb, against `preload.ts:19-21`'s stated rule; recorded in `protocol.ts` like `hosts`/`icons`/`ORG_VERBS` were, with `id` a closed enum and no path/URL/argument from the renderer (Complexity Tracking). `FORBIDDEN_VERBS` unchanged. Buzz identity never in Landfall's custody (FR-031). Tenant isolation is core-api's guards, unchanged. |
| III. Stateless & N-up safe | PASS (N/A server-side) | No new server code. Daemon-side additions (waiter registry, buffers, folds) are per-machine, one daemon per workspace by the existing lock (`ipc/server.ts`); no correctness state lives in process — the mirror is the record. |
| IV. Event-sourced truth & provenance | PASS | No new event types; the incident page appends through the same `POST I/events` and `/edge/*` routes the web uses (§3); `room.events` serves the mirror (a replay of the server log keyed on `seq`, `store.ts`); `attention` is a fold over it using the same `libs/vetting` fold the server uses. |
| V. Suggest only, one approval | PASS | No approve/execute route exists in §3; `FORBIDDEN_VERBS` keeps `approve`/`permit`/`allowAction`. Comms approve/send are the web's own approval-gated routes (`paging.ts:56,70`) proxied unchanged. |
| VI. Monorepo & NestJS | PASS | Everything lands in `apps/edge`, `libs/warroom-ui`, new `libs/org-ui`, `apps/web` re-exports (R4). The CLI follow-up (R11 Verify) is its own PR in `landfalls-ai/landfall-cli` after this one. |
| VII. Spec-driven, test-backed | PASS | Four contracts; each verb gets a spec in the daemon-verb style; the allow-list has a generator spec; `no-prose.spec.tsx` makes SC-004 a test (with the jest/tsconfig work named, R15); `sc015` and the bridge guards stay green; quickstart lists the live checks that cannot be unit-tested (Buzz import, CLI path). |

**Integration Definition of Done** — Buzz is an existing integration whose attach flow is
materially changed (R12); the CLI install touches the Minimum tier. Items 2–5 are inherited from
`specs/20260905-104436-buzz-acp-integration` and unchanged by this feature.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | DONE (T102) | `/edge` rewritten for the shell, Attach, self-install and removal with eight CDP screenshots under `apps/docs/public/images/edge/`; `integrations/Buzz.tsx` carries the one-action flow (its screenshot is owed by the deployed walkthrough, with the Buzz import itself). |
| 2. Dynamic agent access via the signal catalog | UNCHANGED | Edge is a client, not a telemetry source. |
| 3. Can open an incident from its own signal | UNCHANGED | Buzz triggering exists (`apps/docs/src/pages/triggering/Buzz.tsx`). |
| 4. Shared "Integrations Architecture" page updated | DONE (T102) | One paragraph under "Dynamic agent access" on Edge's three attach levels, the prepared-import Buzz attach and the pinned CLI install. |
| 5. Locally runnable with no real credentials | PASS (inherited) | `test/support/fake-buzz-acp.ts`, `installFakeBuzzCli`; the snapshot writer is Edge's own file, testable in the same sandbox. |

**Post-design re-check (after Phase 1 and the senior review)**: PASS, with the three Complexity
Tracking entries below (A6 widening, adapter vendoring, `installComponent`) and one more for the
second library. The review moved three claims from "already there" to "must be built" (RPC
timeout, waiter registry, `voice.partial` subscription) and one from "run in user mode" to
"add a user-mode layer" (uninstall); none changes a gate verdict.

**Mandatory senior design review** (constitution v1.3.0): **run 2026-09-14** by an independent
model (Claude Opus 5) against the live source in the feature worktree; author was Claude Fable 5.1.
The constitution's "more capable model" criterion cannot be met literally by any model available
in this environment; what was met is the criterion's purpose — an independent, adversarial,
source-verified pass. **27 findings: 13 must-fix, 9 should-fix, 5 notes — all applied** (the
correction log is `research.md` § Review corrections; the regenerated allow-list is
`contracts/transport-seam.md` §3). One finding was out of scope and is filed as
`landfalls-ai/landfall#2238` (share/invite routes lack the member permission check). Nothing is
deferred.

## Project Structure

### Documentation (this feature)

```text
specs/20260914-090029-edge-desktop-parity/
├── plan.md
├── research.md              # R1–R16 + review corrections
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── transport-seam.md    # WarRoomHost.transport, api.request (+ generated allow-list, guest column),
│   │                        # room.events (+ what must be built), attention, status.viewer, preload
│   ├── panel-navigation.md  # destinations, incident page, menus, sheets, no-prose, appearance
│   ├── self-install.md      # edge-config.json, vendored adapters, CLI install, removal layer 3, updates
│   └── buzz-one-action.md   # prepared import snapshot, flow, live verification
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks
```

### Source Code (repository root)

```text
libs/warroom-ui/src/
├── host.ts                        # + transport?, docsBase?, sandboxBase? (R1, R4 P3a)
├── api/client.ts                  # request() → transport?.request ?? fetch
├── api/warroom.ts                 # :181 artifact fetch → transport
├── api/me.ts                      # + getMe, MeProfile (single source, R4 P3e)
└── warroom/hooks/useLiveRoom.ts   # io() → transport?.realtime ?? lazy socketIoRealtime

libs/org-ui/                       # NEW (R4), behind P3a–P3e
├── src/host.ts                    # OrgRoutes (superset of WarRoomRoutes), setSection, hooks (onView?, extraCanvas?)
├── src/pages/{Overview,Incidents,Integrations,Grandbo,Architecture,OrgSettings,YourSettings}.tsx
├── src/docs/{DocShell,PostmortemPage,CommsPage,StatusPage}.tsx    # take the room frame as a prop
├── src/hooks/{useMyRole,useOrgName}.ts
├── src/api/*.ts                   # moved modules, rewritten onto the shared client (P3a)
└── package.json, project.json, tsconfig, jest (+ eslint no-restricted-imports: no apps/web)

apps/web/src/
├── api/index.ts                   # re-exports from @landfall/org-ui and @landfall/warroom-ui (unchanged surface)
├── app/useMyRole.ts, features/org/useOrgName.ts   # re-export from the lib
└── pages/*.tsx                    # thin wrappers where pages moved

apps/edge/
├── build/edge-config.json         # R9
├── build/vendor-adapters.mjs, build/adapters/   # R10
├── electron-builder.yml           # extraResources; stale LSUIElement comment removed
├── electron.vite.config.ts        # per-hop aliases for @landfall/org-ui; "six entries" comment fixed
├── jest.config.ts, tsconfig.spec.json          # .tsx specs (R15)
├── src/daemon/ipc/protocol.ts     # PROXY_VERBS; READ_VERBS + room.events, attention, components; status.viewer;
│                                  # installComponent recorded as a widening; WRITE_VERBS marked "not used by the panel"
├── src/daemon/ipc/proxy-allowlist.ts, proxy-verbs.ts
├── src/daemon/ipc/room-waiters.ts # EventEmitter registry (R3)
├── src/daemon/control-plane/live-room.ts        # notify waiters; voice.partial ring; presenceGeneration
├── src/daemon/main.ts             # resolve{Api,Web}Base via process.resourcesPath; attention; components; Buzz snapshot;
│                                  # attachHost without channelId
├── src/daemon/acp/{adapters,connect}.ts         # bundled launch; scrub ELECTRON_RUN_AS_NODE for native adapters
├── src/daemon/harness/{discover,cli-install,buzz-host}.ts   # managed CLI path; snapshot writer; draftCreate removed;
│                                  # resolvedAgentCommand from process.resourcesPath (Phase 0)
├── src/panel/main.ts              # application menu; attention → badge/notification; nav channel; rpc timeoutMs passthrough
├── src/panel/rpc-client.ts        # per-call timeoutMs
├── src/panel/preload.ts           # + PROXY_VERBS; landfallEdgeNav; stale test reference fixed
├── src/panel/ui/
│   ├── main.tsx, transport.ts     # configureWarRoomUi({ transport, href → navigation })
│   ├── App.tsx                    # Destination state machine; spooled vote path removed in Phase 2
│   ├── pages/{Home,Incidents,Integrations,Grandbo,Architecture,OrgSettings,YourSettings,Attach,Incident}.tsx
│   ├── AttachGrid.tsx, AttachSheet.tsx        # tiles + sheet over exported HarnessTile/HarnessCard/HostCard
│   ├── AttachModePicker.tsx       # header comment rewritten (rule reversal, R7)
│   ├── NavRail.tsx, panel.css     # seven destinations + Attach; layout-only CSS on shared tokens
│   └── index.html                 # data-theme removed
├── src/uninstall/index.ts         # user-mode layer 3 (R14)
└── test/  transport, proxy-allowlist (generator), room-events, attention, viewer, cli-install, components,
           buzz-snapshot, no-prose.tsx, incident-page.tsx, nav-rail.tsx; updated: panel-surface,
           us6-contract-prohibited, ipc-server, us7-buzz-attach, us6-fallback

apps/docs/src/pages/Edge.tsx, integrations/Buzz.tsx, architecture/Integrations.tsx   # FR-036
```

**Structure Decision**: two host-driven libraries carry the shared surfaces; `apps/edge` composes
them as `apps/web` does and adds only what a desktop needs. No server changes. The daemon gains
three read verbs, one proxy verb, one install verb, a waiter registry and two bounded buffers; the
renderer gains a transport and pages, never a credential.

## Delivery phases (dependency order; each usable alone)

| Phase | Stories | Contents | Gate |
|---|---|---|---|
| 0 — fix what is broken | — | bundled config; `buzz-host` chunk; `npx` precondition; shared tokens + OS theme; `resolvedAgentCommand` off `/Applications`; docs/manifest paths; stale comments (JoinFlow, buzz-host keys, electron-builder LSUIElement, vite "six entries", preload test reference) | fresh DMG signs in with no env; Buzz tile renders; suite green |
| 1 — native shell | US3, US4, US1 (org picker) | menu + shortcuts; rail with all destinations (org pages "opens on the web" until Phase 3); incident **page** shell over today's mirror content; Attach grid + sheet; badge + notifications; jest `.tsx` support; `no-prose` | `sc015`, `no-prose` green; FR-017/018 tradeoffs inline in the sheet |
| 2 — the real war room | US2 | transport seam; `api.request` + generator spec; RPC timeout; waiters, buffers, `voice.partial`; `room.events`; `status.viewer`; `IncidentPage` on the lib; spooled vote path removed | side-by-side parity ≤ 5 s; offline stale-marked; guest degrade stated |
| 3 — org pages | US5 | P3a session seam → P3b routes port → P3c DocShell inversion → P3d Incidents/Settings extraction → P3e `me` → `libs/org-ui` + aliases + lint boundary → pages in Edge | web tests green throughout; no page in two copies |
| 4 — self-sufficiency | US6, US7 | vendored adapters; CLI one-click + managed path; uninstall layer 3; Buzz snapshot + live verification; updater only if signed | clean-Mac Full attach; CLI one-click; Buzz one action verified live |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| A6 widened: the panel reads organization-level data over the network via `api.request` | The organization's pages are network-native on the web; mirroring an organization is not what the mirror is for | Mirror-only means no org pages in the app — the operator's scope decision requires them. The incident stays mirror-served (§2.5); A6's real guarantee holds where it was written. |
| A4 "never fork/vendor adapters" read literally forbids shipping the two ACP packages | FR-024: Full tier with no Node and no network | `npx` keeps the dependency; the packages ship pinned and unmodified — the rule's purpose (no divergence) is preserved. |
| `installComponent`: a panel-callable verb that downloads and executes | FR-025: one-click CLI install from the sheet | The alternative is a terminal step, which is the thing the story removes. `id` is a closed enum; no path, URL or argument from the renderer; the action and its checksum source are compiled in. |
| A network-filled buffer (`voice.partial` ring) returned by a read verb | `VoicePanel` expects live partials; the daemon never stored them | A second socket in the renderer (CSP, duplicate client) or dropping voice partials in Edge. The verb still never awaits the network. |
| A new library (`libs/org-ui`) with five prerequisites | FR-023 forbids two implementations; `libs/warroom-ui` is deliberately incident-scoped (`host.ts:88-96`) | Copying is forbidden; widening `warroom-ui`'s `href` to the whole shell is the growth its header prevents. The prerequisites are the cost of the operator's decision to keep Phase 3 in this feature. |
