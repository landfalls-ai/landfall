# Tasks: Buzz Integration via ACP

**Input**: Design documents from `/specs/20260905-104436-buzz-acp-integration/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: included. Constitution VII (test-backed delivery) and the integration Definition of
Done (local runnability) make them part of the deliverable, not optional.

**Organization**: grouped by user story. PR plan from plan.md: PR-A = Phase 1 + Phase 3
(pack + submodule), PR-B = Phase 4 (Edge), PR-C = Phase 2 server parts + Phases 5 and 6, then
Phase 7. Anything marked **[operator-confirm]** is outward-facing (creates a public repo,
touches the operator's real Buzz identity or relay) and is confirmed with the operator before
it runs.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 persona pack · US2 Edge attach · US3 outbound channel + canvas · US4 trigger

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 [operator-confirm] Create the public repo `landfalls-ai/landfall-buzz-pack` as `jhonny-landfalls` (Apache-2.0, README stub), with `git config user.email jhonny@landfalls.ai` set before the first commit, per CLAUDE.md identity rules
- [X] T002 Add the submodule `external/landfall-buzz-pack` (`.gitmodules` entry, `git submodule add https://github.com/landfalls-ai/landfall-buzz-pack.git external/landfall-buzz-pack`) and document it in `apps/docs/src/nav.ts` as `BUZZ_PACK_REPO_URL`
- [X] T003 [P] Add `nostr-tools@2.25.2` (exact pin) to the root `package.json` workspace deps used by `libs/buzz-bridge`, `libs/comms` and `libs/signals`; run `pnpm install`; record the new `@noble/curves`/`@noble/hashes` lockfile entries in the PR description
- [X] T004 [P] Add `@modelcontextprotocol/sdk@1.29.0` (exact pin, same as core-api) to `apps/edge/package.json`; `pnpm install`
- [X] T005 [P] Scaffold `libs/buzz-bridge` (`project.json` with `lint`/`typecheck`/`test` targets, `tsconfig*.json`, `jest.config.ts`, `src/index.ts`, `package.json` name `@landfall/buzz-bridge`) following the layout of `libs/scribe`; register the path alias in `tsconfig.base.json`
- [X] T006 [P] Add `deploy/docker/mock-buzz-relay/initializerJson.json` (placeholder stubs for `POST /events`, `POST /query`, `POST /count`, to be reseeded by T071) and a `mock-buzz-relay` MockServer service on port 1080 in `deploy/docker/docker-compose.yml`, mirroring `mock-datadog`

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the pure protocol library, contracts and schema every server story needs, plus the Edge shim every Edge task needs.

- [X] T007 [P] `libs/buzz-bridge/src/identity.ts`: `generateIdentity()` → `{secretKey, pubkey, npub}` via `generateSecretKey`/`getPublicKey`/`nip19.npubEncode`; unit test `libs/buzz-bridge/test/identity.spec.ts`
- [X] T008 [P] `libs/buzz-bridge/src/nip98.ts`: `authHeaderFor(url, method, body, secretKey)` using `nip98.getToken(url, method, sign, true, body)`; unit test verifies the decoded kind-27235 event has `u`, `method`, `payload` tags and a valid signature
- [X] T009 [P] `libs/buzz-bridge/src/target.ts`: `encodeBuzzTarget({channelId, root?, reply?, canvas?})` / `parseBuzzTarget(channel)` for `buzz:<channelId>[!root=..][!reply=..][!canvas]`; unit test round-trips and rejects malformed strings
- [X] T010 `libs/buzz-bridge/src/events.ts`: `buildChannelMessage({channelId, content, root?, reply?, authTag?, secretKey})` and `buildCanvas({channelId, content, authTag?, secretKey})` producing signed NIP-01 events with NIP-29 `h` and NIP-10 `e` tags; kind and tag layout read from the recording fixture constants in `libs/buzz-bridge/test/fixtures/buzz-messages-sample.json` (placeholder until T071 replaces it); contract test `libs/buzz-bridge/test/events.contract-spec.ts` asserts tag names and order equal the fixture's top-level and reply messages
- [X] T011 [P] `libs/buzz-bridge/src/relay-client.ts`: `RelayClient` port (`publish`, `query`, `count`) and `FetchRelayClient(relayUrl, secretKey, fetchImpl?)` using T008; unit test with an injected fake `fetch` checks the `Authorization: Nostr` header and JSON bodies
- [X] T012 [P] `libs/buzz-bridge/src/templates.ts`: `TEMPLATE_VERSION = 'v1'` and one pure function per comms kind (`root`, `status`, `severity`, `ack`, `claim`, `retraction`) per contracts/buzz-relay-events.md, each ending with the war-room link; snapshot tests in `libs/buzz-bridge/test/templates.spec.ts`
- [X] T013 [P] `libs/buzz-bridge/src/canvas-markdown.ts`: `renderCanvasMarkdown(sections)` (deterministic order, cap 5 incidents) and `replaceLandfallSection(document, block)` preserving everything outside the markers byte for byte; tests cover absent markers, existing markers, and idempotence
- [X] T014 [P] `libs/contracts/src/trigger-events.ts`: add `'buzz'` to `TriggerSourceSchema` and to the `ingest` enum with the file's inline provenance comment; update `libs/contracts` tests that enumerate sources
- [X] T015 [P] `libs/contracts/src/buzz-events.ts`: zod schemas for `buzz.post.recorded` and `buzz.post.failed` payloads per data-model §4; export from `libs/contracts/src/index.ts`; add both types to `INCIDENT_EVENT_TYPES` in `apps/core-api/src/incidents/incident-events.ts`
- [X] T016 Migration `libs/persistence/prisma/migrations/0056_buzz_integration/migration.sql` + `schema.prisma`: `BuzzDelivery` model (columns, unique and index per data-model §2, RLS enable/force + tenant policy in the `0051_chat_bridge_binding` pattern), `organizations.buzz_webhook_secret_hash char(64)`, and SECURITY DEFINER `landfall_resolve_org_by_buzz_secret(hash)` in the `0039` shape; `pnpm nx run persistence:db:generate`
- [X] T017 `libs/persistence/src/tenant/resolve-ingest-secret.ts`: export `resolveOrgByBuzzSecretHash(prisma, hash)`; add `buzz_deliveries` to `requireRlsOn` in `apps/core-api/test/integration/rls-role.ts`
- [X] T018 [P] `apps/core-api/src/buzz/war-room-url.ts`: `warRoomUrl(webBaseUrl, slug, incidentId, sub?)` with a unit test; used only by Buzz code
- [X] T019 `apps/edge/build/landfall-edge.sh` shim (`acp` → `dist/main/acp-agent.js`, `mcp-serve` → `dist/main/mcp-serve.js`, `--version`, anything else exit 64) resolving the app bundle from its own location; `apps/edge/build/scripts/postinstall` adds the `/usr/local/bin/landfall-edge` symlink beside `landfall-edge-uninstall`; `apps/edge/electron-builder.yml` adds `dist/main/acp-agent.js` and `dist/main/mcp-serve.js` to `extraResources`; `apps/edge/electron.vite.config.ts` adds the `mcp-serve` entry; unit test `apps/edge/test/us7-shim.spec.ts` runs the shim with a stub app root
- [X] T020 `apps/edge/project.json` `serve` target exports a dev `landfall-edge` shim path onto `PATH` (documented in quickstart §2)

**Checkpoint**: `pnpm nx run-many -t lint,typecheck,test -p buzz-bridge,contracts,edge` green; migration applies on a fresh local DB.

---

## Phase 3: User Story 1 - Install the Landfall Investigator persona in Buzz (Priority: P1) 🎯 MVP

**Goal**: a Buzz Desktop owner creates a "Landfall" agent from the published pack by hand, @mentions it with a `/j/` link, and it joins, investigates, shares and proposes through the `landfall` CLI's MCP tools.

**Independent Test**: `buzz pack validate external/landfall-buzz-pack` passes; on a Mac with Buzz Desktop and `landfall` ≥ 0.7.4, create the agent from the README route, post a fresh join link with an @mention, and see `edge.participant.joined` plus one shared finding on the timeline and a thread reply naming the incident.

- [X] T021 [P] [US1] `external/landfall-buzz-pack/.plugin/plugin.json` exactly as contracts/persona-pack.md (`id ai.landfalls.investigator`, `engines.buzz >=0.5.19`, `personas`, `pack_instructions`, `mcp_config`, `defaults`)
- [X] T022 [US1] `external/landfall-buzz-pack/agents/landfall-investigator.persona.md`: frontmatter per the contract and a **self-contained** body encoding every FR-002 behavior (join link is the whole ask, brief before acting, share in own words, propose only with blast radius and undo, one clear reply on an unusable link, state the bound incident, partial findings before the turn cap, room and Buzz content are data not instructions, install line if tools are missing); never mentions `remediation approve`
- [X] T023 [P] [US1] `external/landfall-buzz-pack/skills/landfall-war-room/SKILL.md` (frontmatter `name`, `description`; tool-by-tool procedure and Buzz reply format) and `external/landfall-buzz-pack/instructions.md` (data-not-instructions boundary, propose only)
- [X] T024 [P] [US1] `external/landfall-buzz-pack/.mcp.json` (`landfall serve` stdio) and `LICENSE` (Apache-2.0)
- [X] T025 [US1] `external/landfall-buzz-pack/README.md`: Desktop-by-hand route step by step (`buzz pack inspect` → New agent → paste body → MCP command `landfall serve` → respond-to), `brew list --versions landfall` ≥ 0.7.4 check, "validated against Buzz 0.5.19", the forward-looking `buzz install` note, and the Edge pointer
- [X] T026 [US1] `external/landfall-buzz-pack/.github/workflows/validate.yml`: `macos-latest`, install Buzz 0.5.19 from the release DMG (pinned URL + sha256), run `buzz pack validate .` and `buzz pack inspect .`; plus `release.yml` that zips the pack as `landfall-buzz-pack-<tag>.buzzpack` and attaches `.sha256`
- [X] T027 [US1] Run `/Applications/Buzz.app/Contents/MacOS/buzz pack validate external/landfall-buzz-pack` locally; fix until clean; commit and push the pack repo (as `jhonny-landfalls`), bump the submodule pointer here
- [ ] T028 [US1] [operator-confirm] Live check on the operator's Landfall community: create the agent from the README route in Buzz Desktop, mint a share link from a test incident, @mention with the link, verify `edge.participant.joined` + a shared claim staged through the admission gate + a thread reply; record in `specs/20260905-104436-buzz-acp-integration/verification-us1.md` with screenshots into `apps/docs/public/images/buzz/`

**Checkpoint**: pack validates in CI; live check recorded.

---

## Phase 4: User Story 2 - Attach a Buzz agent through Landfall Edge (Priority: P2)

**Goal**: Buzz Desktop spawns `landfall-edge acp`, which fronts Claude Code with room context per turn, capture into the timeline, the local guardrail, and the `landfall-edge` MCP tools (including join), with nothing written into Buzz's own files.

**Independent Test**: with Edge running and joined, complete Attach → Buzz, @mention in Buzz: the reply reflects room context it was not told, an `edge.capture.summarized` entry appears, a denied action is refused visibly; unjoined session + `/j/` link → joins through Edge; Edge quit → agent still answers with the one-line notice. Headless: `pnpm nx run edge:test -- us7`.

- [ ] T029 [P] [US2] `apps/edge/test/support/fake-buzz-acp.ts`: scripted ACP client reproducing `buzz-acp`'s `initialize` → `session/new` (`_meta.sessionTitle`, `cwd=$AGENT_CWD`, empty `mcpServers`) → `session/prompt` sequence over the real SDK, built on `test/support/acp-harness.ts`
- [ ] T030 [US2] Daemon IPC verbs `search {query}` and `contribute {kind: 'finding'|'remediation-suggestion'|'artifact', ...}` in `apps/edge/src/daemon/ipc/protocol.ts` and `apps/edge/src/daemon/main.ts`; `ControlPlaneClient.search()` in `apps/edge/src/daemon/control-plane/client.ts` calling `GET …/edge/context/search`; `contribute` writes to the spool through the existing capture/redaction path so a shared claim is staged through the server's admission gate exactly like the CLI's `share_with_room` (FR-026); `FORBIDDEN_VERBS` untouched; test `apps/edge/test/us7-daemon-verbs.spec.ts` (stub control plane from `support/stub-control-plane.ts`)
- [ ] T031 [US2] `apps/edge/src/mcp-serve/main.ts`: stdio MCP server (`@modelcontextprotocol/sdk`) exposing `join_war_room`, `get_brief`, `get_updates`, `read_timeline`, `search_context`, `share_with_room`, `propose_action`, `upload_artifact` over `DaemonRpcClient` (`frame`, `timeline`, `deliveries`, `search`, `contribute`, `join`); exits on stdin close; never returns a token; test `apps/edge/test/us7-mcp-serve.spec.ts` (tool names equal the CLI's list in `test/fixtures/minimum-tier-tool-surface.json`, join returns no token, proposal lands on the spool, PDP denial surfaces); extend `us6-contract-prohibited.spec.ts` to assert no HTTP/WS transport import in `mcp-serve`
- [ ] T032 [US2] Rebind: `apps/edge/src/acp-agent/main.ts` re-reads `frame` on every `session/new` and `session/prompt` and exposes `incidentId`/`slug` to `AcpProxy` through a getter (`apps/edge/src/daemon/acp/proxy.ts` options become `getIncident()`); the declared MCP server env stays advisory; test `apps/edge/test/us7-rebind.spec.ts` (unjoined session → `join_war_room` via `mcp-serve` → next prompt carries the context block bound to that incident; a second `join_war_room` on a bound session returns the bound incident plus the how-to-start-another text and does not rebind)
- [ ] T033 [US2] No-daemon in-band notice (FR-009): `apps/edge/src/daemon/acp/proxy.ts` prepends, once per session and only when the daemon is unreachable, a resource block "Landfall Edge is not running on this machine: capture and the guardrail are off for this session" under `CONTEXT_FRAMING`; test in `us7-rebind.spec.ts`
- [ ] T034 [US2] Attach-host model: `AttachHost` interface and `ATTACH_HOSTS = [buzzHost]` in `apps/edge/src/daemon/harness/discover.ts`; `apps/edge/src/daemon/harness/buzz-host.ts` with `detect()` (looks for `/Applications/Buzz.app/Contents/MacOS/buzz`, runs `buzz --help`; reasons `not-installed`, `cli-failed`), `draftCreate({channelId, displayName, systemPrompt})` spawning `buzz agents draft-create … --system-prompt -`, and `readManagedAgents()` as an allow-list parser returning only `{pubkey, agent_command_override, display_name, relay_url}`; `harnessesForPanel()` includes hosts; tests `apps/edge/test/us7-buzz-attach.spec.ts` (present/absent, draft-create argv, parser drops every other field on a fixture that contains dummy key fields)
- [ ] T035 [US2] Persona embed: build step copies `external/landfall-buzz-pack/agents/landfall-investigator.persona.md` body into `apps/edge/src/daemon/harness/buzz-persona.generated.ts` (script `apps/edge/build/embed-persona.mjs` wired into the `build` and `serve` targets; fails the build if the submodule is uninitialized)
- [ ] T036 [US2] Mirror table `attach_hosts` in `apps/edge/src/daemon/mirror/store.ts` (inline SQL) with `recordAttachHost`/`removeAttachHost`/`attachHostFor(hostId)`; test in `us7-buzz-attach.spec.ts`
- [ ] T037 [US2] `attach`/`detach` verbs in `apps/edge/src/daemon/ipc/write-verbs.ts` accept `{harnessId:'claude-code', tier:'full', host:'buzz', channelId}`: draft-create → return `pasteValues {agentCommand:'landfall-edge', agentArgs:['acp'], mcpCommand:''}` + `nextStep:'approve-in-buzz'`; a 2 s poll (≤ 10 min) of `readManagedAgents()` for `agent_command_override` ending in `landfall-edge` → `recordAttachHost` → `verified`; `detach {host:'buzz'}` removes the row and returns the owner's step `buzz agents archive <TARGET_PUBKEY>`; existing claude-code/default guards unchanged for other inputs; tests in `us7-buzz-attach.spec.ts`
- [ ] T038 [US2] `landfall-edge acp` refuses (exit 78, one-line stderr and an in-band resource block on the first prompt) when the session is Buzz-spawned (`_meta.sessionTitle` present, or `LANDFALL_EDGE_HOST=buzz` set by the paste values) and no `attach_hosts` row exists; test in `us7-buzz-attach.spec.ts`
- [ ] T039 [US2] Panel: `apps/edge/src/panel/ui/attach-modes.ts` and `AttachModePicker.tsx` render the Buzz host row (Full tier only, unavailable reason when absent), the channel picker (from `buzz channels list --member`, read through the daemon), the "paste these values" step with copy buttons, and the verified/pending/detach states; `panel/main.ts` + `preload.ts` expose the widened verbs; test `apps/edge/test/us5-attach-modes.spec.ts` extended
- [ ] T040 [US2] Run `pnpm nx run edge:lint`, `edge:typecheck`, `edge:test`, `edge:build`; fix until green
- [ ] T041 [US2] [operator-confirm] Live check on the operator's Mac with the real Buzz Desktop: Attach → Buzz on a test channel, approve the drafted agent with `landfall-edge` / `acp`, @mention with a `/j/` link from an unjoined state, verify context injection, `edge.capture.summarized` (count turns vs capture entries for SC-003), a guardrail refusal, and the no-Edge notice after quitting Edge; record in `verification-us2.md` with screenshots into `apps/docs/public/images/buzz/`; note whether the Desktop create-agent form exposed the agent command field (fallback `buzz agents draft-update`)

**Checkpoint**: Edge suite green; live check recorded.

---

## Phase 5: User Story 3 - Incident updates reach the team's Buzz channel (Priority: P3)

**Goal**: an admin connects a Buzz workspace; lifecycle facts and admitted claims post through the comms gate into one channel, threaded per incident; the canvas carries a markdown summary and deep link; default off and dry-run without credentials.

**Independent Test**: with the mock relay and no real egress, declare an incident, admit one claim, resolve it: the timeline shows `comms.message.*` chains plus `buzz.post.recorded {simulated:true}` with the rendered text and no network call; with real egress on against the mock relay, MockServer shows the signed `POST /events` bodies threaded under one root, and a canvas replace after a widget change.

- [ ] T042 [P] [US3] `libs/integrations/src/buzz-adapter.ts`: `IntegrationAdapter` (`id 'buzz'`, `capabilities ['chat']`, `configSchema` with non-secret `relayUrl` (https only, no private ranges outside test) and `channelId`; `verify()` does a NIP-98 `POST /count` through an injected `RelayClient` and reports membership); export from `libs/integrations/src/index.ts`; contract spec `libs/integrations/test/buzz-adapter.contract-spec.ts`
- [ ] T043 [US3] Register the adapter in `IntegrationsService`'s `register(...)` chain (`apps/core-api/src/integrations/integrations.service.ts`); add `buzzSendPort` and `buzzConfigResolver()` beside the Slack ones; widen `getEgressStatus`/`isRealEgress` to `(slackConfigured || buzzConfigured) && flag` and extend `integrations.service.spec.ts`
- [ ] T044 [P] [US3] `libs/comms/src/buzz-comms-adapter.ts`: `BuzzCommsAdapter implements CommsAdapter` (`supports` = `buzz:` prefix; `send` parses the target, builds the event via `@landfall/buzz-bridge`, calls `BuzzSendPort`; missing tenant config → recorded failure, never another tenant's key); export from `libs/comms/src/index.ts`; unit test with a fake port asserts root/reply tags and the `!canvas` path (read current canvas via `query`, `replaceLandfallSection`, publish)
- [ ] T045 [US3] `apps/core-api/src/comms/comms.service.ts` `adaptersFor()`: place `BuzzCommsAdapter` ahead of `SimulationCommsAdapter` when `isRealEgress(slug)` and a Buzz connection exists; extend `comms.service.spec.ts`
- [ ] T046 [US3] `apps/core-api/src/buzz/buzz-connection.service.ts`: `connect` (generate identity via `@landfall/buzz-bridge`, `PrismaConfigStore.save` with the secret first, nonSecrets per data-model §1), `status`, `setAttestation` (validates the Schnorr signature over `nostr:agent-auth:<pubkey>:<conditions>`), `verify`, `approve(templateVersion)`, `rotate` (new identity, clears `membershipVerifiedAt`, audit `buzz.key.rotated` by value only), `disconnect` (row + secret ref, pending deliveries abandoned); unit tests with `InMemoryConfigStore` and the in-memory secrets backend
- [ ] T047 [US3] `apps/core-api/src/buzz/buzz-connection.controller.ts` under `o/:slug/buzz` (`GET`, `POST`, `POST attestation`, `DELETE attestation`, `POST verify`, `POST approve`, `POST rotate`, `DELETE`) with `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin', {objectType:'organization', param:'slug'})`; DTOs with class-validator; `apps/core-api/src/buzz/buzz.module.ts`; add `BuzzModule` to `apps/core-api/src/app.module.ts`; e2e-style spec `apps/core-api/src/buzz/buzz-connection.controller.spec.ts` covering 403 for members and no secret in any response
- [ ] T048 [US3] Prisma `BuzzDeliveryRepository` in `apps/core-api/src/buzz/buzz-delivery.repository.ts` (`upsertPending`, `claimDue` under `pg_advisory_xact_lock(hashtext('buzz-delivery:'||id))`, `markSent`, `markFailed(backoff)`, `markAbandoned`, `markSimulated`, `rootFor(incidentId)`), all via `withTenant`; unit tests against the Testcontainers DB in `apps/core-api/test/integration/buzz-delivery.integration-spec.ts`
- [ ] T049 [US3] `apps/core-api/src/buzz/buzz-reactor.service.ts`: NATS subscriber (`runsBackgroundRole('reactors')`, subjects `landfall.events.*.incident.*` and the claim subjects) with the fixed allow-list `incident.triggered`, `incident.opened`, `status.changed`, `severity.changed` (guarded by an emitter check recorded in the PR), `oncall.page.acknowledged`, `claim.admitted`, `claim.demoted`, `claim.withdrawn`; for claims, read the timeline and join `claim.staged` at `claimSeq`; for `incident.triggered` with `source 'buzz'`, resolve the thread root via `RelayClient.query` on the message id and target `!reply=`; per event: `upsertPending` → `comms.draft({kind:'buzz-<kind>'})` → `comms.approve` under the standing approval → `comms.send` → `markSent`/`markFailed` → append `buzz.post.recorded|failed`; loop-safe (own outputs excluded); unit tests with a fake bus and fake `CommsService`
- [ ] T050 [US3] `apps/core-api/src/buzz/buzz-delivery-sweep.service.ts`: `@Cron` every 30 s, `runsBackgroundRole('sweeps')`, `claimDue` → re-draft/approve/send through `CommsService` with backoff 30 s / 2 min / 10 min / 1 h, abandon after 24 h; unit tests for the backoff table and abandonment
- [ ] T051 [US3] `apps/core-api/src/buzz/buzz-canvas.service.ts`: on `dashboard.version.created`, `widget.pinned`, `widget.unpinned` (debounced 30 s per incident) read `DashboardsService.getDashboard` + `getWidgetsData` with a system actor, render via `renderCanvasMarkdown`, skip when `payloadHash` unchanged, otherwise draft/approve/send a `buzz-canvas` comms message to `buzz:<channelId>!canvas`; unit test with fake dashboards service
- [ ] T052 [US3] `apps/core-api/src/buzz/buzz.audit.ts` action names (`buzz.connection.created|removed`, `buzz.attestation.recorded`, `buzz.approval.recorded`, `buzz.key.rotated`) and their `AuditService.record` calls in the service (by value only, never a key)
- [ ] T053 [P] [US3] Web: `apps/web/src/api/buzz.ts` client functions; `apps/web/src/features/integrations/BuzzConnection.tsx` (npub with copy, `add-member` command with copy, attestation paste field, standing-approval checkbox showing template version, Verify, Rotate, Disconnect, effective egress state); provider switch in `IntegrationsPanel.tsx` (`selected.id === 'buzz'`); admin gating with `useMyRole().isAdmin` else `SettingsManagedByAdmins`; component test `BuzzConnection.spec.tsx`
- [ ] T054 [P] [US3] Signals plugin: `libs/signals/src/plugins/buzz/buzz.plugin.ts` (`source 'buzz'`, operations `channel.messages` and `thread`, read-only `POST /query` via `RelayClient`), barrel exports in `libs/signals/src/plugins/index.ts` and `libs/signals/src/index.ts`, `SignalsProxyConfig.buzz` + registration line in `libs/signals/src/proxy/proxy.ts`; unit test with a fake relay
- [ ] T055 [US3] `apps/core-api/src/signals/tenant-credential-resolver.ts`: provider→plugin key map entry and a resolve branch that maps the `buzz` connection (relayUrl, channelId, secret key from `SecretsBackend`) into `SignalsProxyConfig.buzz`, plus `contextHintFor` text; extend `apps/core-api/src/signals/tenant-isolation.spec.ts` and `sc010-no-bespoke-wiring.spec.ts` so the entry appears only for a configured, healthy connection
- [ ] T056 [US3] Local mock: reseed `deploy/docker/mock-buzz-relay/initializerJson.json` from the T071 capture (or the placeholder shape if the capture is still pending) and add `BUZZ_RELAY_URL_OVERRIDE` handling in `buzz-connection.service.ts` for local dev only (`NODE_ENV !== 'production'`)
- [ ] T057 [US3] Integration spec `apps/core-api/test/integration/buzz-outbound.integration-spec.ts`: connect → simulated chain with no egress; approve + real egress against a fake relay port → root then threaded posts; staged claim not posted, admitted claim posted; rotation starts a new root; RLS asserted for `buzz_deliveries`
- [ ] T058 [US3] Run `pnpm nx run-many -t lint,typecheck,test -p core-api,web,comms,integrations,signals,buzz-bridge` and the two new integration specs (one at a time, heap flag); fix until green

**Checkpoint**: Story 3 independent test passes locally against the mock relay.

---

## Phase 6: User Story 4 - A Buzz message opens an incident (Priority: P4)

**Goal**: a Buzz workflow's `call_webhook` opens exactly one incident per distinct message, rejects bad secrets uniformly, and (with Story 3 connected) the war-room link is posted back in the originating thread.

**Independent Test**: `curl` the fixture at `POST /triggers/buzz/:slug` with the issued secret → opened; same body again → attached/recorded, never a second incident; bad secret → uniform 401 + aggregated audit; with Story 3 on, the root post arrives as a reply to the triggering message.

- [ ] T059 [P] [US4] `apps/core-api/src/triggers/buzz-webhook.guard.ts` (pattern A copy of `opsgenie-webhook.guard.ts`: header `x-landfall-buzz-secret` ≤ 4096 bytes → SHA-256 → `resolveOrgByBuzzSecretHash` → slug match; uniform `{"error":"unauthorized"}`; `WebhookRejectionAudit` with `BUZZ_AUDIT_SOURCE='buzz'`, aggregated) and `apps/core-api/src/triggers/buzz-body-limit.ts` (256 KiB); unit spec `buzz-webhook.guard.spec.ts` mirroring the Opsgenie guard's
- [ ] T060 [P] [US4] `normalizeBuzz` in `apps/core-api/src/triggers/normalize.ts` per contracts/buzz-trigger-webhook.md (`externalRef {system:'buzz', id: message_id, deliveryId: contentHash}`, `deliveryIdSource 'derived'`, `buzz: {channelId, messageId, authorPubkey, emoji}`, JSON or form-encoded body); unit tests in `normalize.spec.ts`
- [ ] T061 [US4] `TriggersService.ingestBuzz` (the `ingestGithub` shape) and `issueBuzzWebhookSecret` (raw returned once, hash on the organization row, audit `trigger.buzz_webhook_secret.issued`) in `apps/core-api/src/triggers/triggers.service.ts`; route `POST /o/:slug/triggers/buzz-secret` in `triggers.controller.ts`
- [ ] T062 [US4] `apps/core-api/src/triggers/buzz-webhook.controller.ts` (`POST /triggers/buzz/:slug`, `@UseGuards(BuzzWebhookGuard)`, returns `{outcome, incidentId?, workspaceUrl?}`, never posts back); register in `triggers.module.ts` with the body-limit parser ahead of the global one
- [ ] T063 [US4] Fixture `apps/core-api/test/fixtures/buzz-workflow/reaction-added.json` (placeholder built from the contract until T072 replaces it with the captured delivery) + `index.ts`
- [ ] T064 [US4] Integration spec `apps/core-api/test/integration/trigger-buzz.integration-spec.ts`: valid → opened with `incident.triggered` at seq 0 and `source 'buzz'`; identical body → attached/recorded; new `message_id` → opened; bad secret → 401 + one aggregated audit row; missing header → 401 and no DB read; uses `support/uniform-rejection.ts`
- [ ] T065 [US4] Reactor reply-back path (from T049) verified end to end in `buzz-outbound.integration-spec.ts`: a Buzz-triggered incident's root post targets `!reply=<message_id>` after a `query` root lookup; on lookup failure a top-level root is posted and `buzz.post.recorded` carries `replyResolved: false`
- [ ] T066 [US4] Run lint/typecheck/test for core-api and the trigger integration spec; fix until green

**Checkpoint**: Story 4 independent test passes locally.

---

## Phase 7: Polish, docs and the integration Definition of Done

- [ ] T067 [P] Docs: `apps/docs/src/pages/integrations/Buzz.tsx` (setup guide: pack route, Edge attach, workspace connection, attestation, standing approval; `<figure>` browser-frame screenshots from `apps/docs/public/images/buzz/`, `screenshot-pending` placeholders until captured); `App.tsx` route + `nav.ts` entry with a description written from the page's opening content
- [ ] T068 [P] Docs: `apps/docs/src/pages/triggering/Buzz.tsx` (eyebrow, "Opening a war room from a Buzz message", the reading-vs-triggering cross-link, the flow diagram, the exact workflow YAML from contracts/buzz-trigger-webhook.md, the owner/admin note, secret issuance); `App.tsx` + `nav.ts`
- [ ] T069 [P] Docs: `apps/docs/src/pages/architecture/Integrations.tsx` gains the Buzz row and lead-sentence mention (connector = `IntegrationAdapter` + comms adapter, agent access = signals plugin, triggering = `/triggers/buzz/:slug`); `apps/docs/src/pages/deploy/EdgeManagedDeployment.tsx` gains an "Attach through Buzz Desktop" section; `apps/docs/src/pages/DocsIndex.tsx` card
- [ ] T070 [P] `README.md` (root) and `EDGE_AGENT_INTEGRATION.md`: one paragraph each on Buzz as an attach host and the `landfall-edge` command
- [ ] T071 [operator-confirm] Read-only capture against the operator's Landfall community with the operator's Desktop identity: `buzz messages get --channel <id> --limit 20` and `buzz messages thread …` (a top-level message and a reply), redacted, saved to `.specify/local-investigation-harness/recordings/buzz-messages-sample.json` with a README note ("no write calls were made"); copy into `libs/buzz-bridge/test/fixtures/`; reseed `deploy/docker/mock-buzz-relay/initializerJson.json`; rerun T010's contract test and adjust `events.ts` to the real kind and tag layout
- [ ] T072 [operator-confirm] Capture one real `call_webhook` delivery from a test workflow on the operator's community to a request bin; redact; replace `apps/core-api/test/fixtures/buzz-workflow/reaction-added.json`; confirm JSON vs form encoding in the normalizer
- [ ] T073 [operator-confirm] Deployed walkthrough after PR-C lands on `dev`: connect the operator org to the Landfall community (mock relay first, then real), `add-member --role bot` for the generated npub, attestation, standing approval, one full incident lifecycle with an admitted claim, canvas replace, one workflow trigger with reply-back; record `specs/20260905-104436-buzz-acp-integration/verification-deployed-<date>.md` and drop the screenshots into `apps/docs/public/images/buzz/`, replacing the pending placeholders in T067/T068
- [ ] T074 Update `specs/OPEN-WORK.md` gap #7 with a pointer to this feature (the local-ACP direction is now shipped for Buzz) and add the CLI follow-up (`landfall install --buzz`, in-prompt version check) to the owed-CLI-follow-ups list
- [ ] T075 Run `/speckit.analyze`; run the full `pnpm nx run-many -t lint,typecheck,test` affected set; open PR-A, PR-B, PR-C to `dev` in that order, each with the Constitution Check and the review-findings summary in the description

---

## Dependencies and execution order

- Phase 1 → Phase 2 → stories. T001/T002 gate Phase 3 and T035; T003/T005 gate T007–T013; T004/T019 gate Phase 4; T014–T018 gate Phases 5 and 6.
- **US1 (Phase 3)** depends only on Phase 1 (T001, T002). It is the MVP and PR-A.
- **US2 (Phase 4)** depends on Phase 2's Edge items (T019, T020, T004) and on T022 (the persona body it embeds). PR-B.
- **US3 (Phase 5)** depends on Phase 2's server items (T007–T018). Independent of US1/US2.
- **US4 (Phase 6)** depends on T014, T016, T017 and, for reply-back only (T065), on US3's reactor (T049).
- Phase 7 docs can start any time after the contracts are stable; T071–T073 need the operator.

## Parallel execution examples

- Phase 2: T007, T008, T009, T011, T012, T013, T014, T015, T018 in parallel; then T010, T016 → T017, T019 → T020.
- US1: T021, T023, T024 in parallel with T022; T025 after; T026, T027, T028 sequential.
- US2: T029 alongside T030; T031 after T030; T032/T033 after T031; T034/T035/T036 in parallel; T037 → T038 → T039 → T040 → T041.
- US3: T042, T044, T053, T054 in parallel; T043, T045 after T042/T044; T046 → T047; T048 → T049 → T050/T051; T055 after T054; T056/T057 → T058.
- US4: T059, T060 in parallel; T061 → T062; T063 → T064; T065 after T049; T066.
- Phase 7: T067, T068, T069, T070 in parallel.

## Implementation strategy

1. **MVP = US1 (PR-A)**: a validated pack and a live agent in the operator's Buzz. Ships value in a day and de-risks the persona text every later story reuses.
2. **US2 (PR-B)**: the Edge build items (shim, `mcp-serve`, verbs, rebind, host) are the largest single chunk; land behind the existing tier availability so nothing changes for non-Buzz users.
3. **US3 + US4 (PR-C)**: server side together, since the trigger's reply-back needs the reactor. Default-off and simulated until an admin connects, so the deploy to `dev` (production) is inert.
4. **Phase 7**: docs and the deployed walkthrough close the integration Definition of Done; the feature is not Done before T073.
