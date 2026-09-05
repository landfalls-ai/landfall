# Implementation Plan: Buzz Integration via ACP

**Branch**: `20260905-104436-buzz-acp-integration` | **Date**: 2026-09-05 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260905-104436-buzz-acp-integration/spec.md`

## Summary

Put a Landfall investigator inside Block's Buzz without any hosted ACP transport: Buzz
Desktop's own `buzz-acp` harness spawns a local ACP agent on the responder's Mac, and that
agent is either Claude Code with the `landfall` CLI's MCP tools (Story 1, via a public persona
pack) or Landfall Edge fronting Claude Code (Story 2, room context per turn, capture, local
guardrail). Server-side (Stories 3 and 4), a `buzz` chat integration posts incident lifecycle
and admitted claims into one org channel threaded per incident using a server-generated Nostr
identity that never leaves the secrets backend, republishes the canvas as markdown, exposes
channel messages through the signal catalog, and accepts a Buzz workflow `call_webhook` as a
trigger source. Research (research.md) found the Edge Full tier's host-side pieces are not
built yet (no `landfall-edge` command, no registration writer, no `mcp-serve`, no incident
rebind), so Story 2 is real build work rather than wiring.

## Technical Context

**Language/Version**: TypeScript (Node 20 via pnpm/Nx; Electron-bundled Node in Edge). Go is
not touched (the CLI is a separate repo and untouched).
**Primary Dependencies**: NestJS (core-api), `@agentclientprotocol/sdk` 1.4.0 (Edge, pinned),
`@modelcontextprotocol/sdk` (new Edge `mcp-serve` entry; already used by `libs/mcp-gateway`,
verify at task time), **`nostr-tools` (new, exact pin)** for BIP-340 signing, NIP-01 events and
NIP-98 HTTP auth, Prisma, NATS (`@landfall/events`), MockServer (dev compose).
**Storage**: PostgreSQL (RLS): `IntegrationConfig` row for the connection, new `BuzzDelivery`
table (migration 0056, also adds `organizations.buzz_webhook_secret_hash` + resolver), secrets
in `SecretsBackend`; timeline events `buzz.post.recorded|failed`, `incident.triggered` with
`source: buzz`. Edge: encrypted mirror gains an `attach_hosts` table.
**Testing**: Jest unit (`pnpm test`), core-api Testcontainers integration
(`trigger-buzz.integration-spec.ts`, run one at a time locally), Edge Jest
(`nx run edge:test`, fake `buzz-acp` client), `buzz pack validate` in the pack repo's CI
(macOS runner), deployed walkthrough against the operator's Landfall community.
**Target Platform**: core-api on Fly/K8s (Linux); Edge and Buzz Desktop on macOS; pack is
platform-neutral.
**Project Type**: monorepo (NestJS services + React web + Electron app) plus one new public
submodule.
**Performance Goals**: lifecycle post within 60 s of the event p99 (SC-005); proxied ACP turn
overhead stays under the existing 200 ms budget (`sc008-latency.spec.ts`); sweep tick 15 s.
**Constraints**: every ACP frame local (FR-011); no private key ever leaves `SecretsBackend`
(FR-012, FR-016); default-off with zero egress unless real-egress flag AND connection
(FR-014); suggest-only (FR-025); admitted claims only (FR-015, FR-026); nothing written into
Buzz Desktop's own files; no Go CLI edits in this repo.
**Scale/Scope**: one Buzz connection per org (FR-013 clarified), one channel, threads per
incident; sweep handles up to a few thousand pending deliveries per tenant without a full
scan (indexed on `nextAttemptAt`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy over build | PASS | `buzz-acp` is the bridge (nothing bridged is built); `nostr-tools` adopted for signing/NIP-98 (research D8 records alternatives); MockServer for the local relay; Buzz persona pack is Buzz's own extension format. The only new plumbing is the delivery ledger + sweep, justified in Complexity Tracking. |
| II. Security & tenant isolation | PASS | Admin-only routes (`SessionAuthGuard, PoliciesGuard`, `@RequirePermission('admin')`), server-generated key kept in `SecretsBackend` and never exported, uniform reason-free webhook rejection with aggregated audit, SECURITY DEFINER resolver for the secret hash, RLS on `BuzzDelivery`, per-tenant secret ref, Buzz author gate left to Buzz. |
| III. Stateless & scale | PASS | Reactor and sweep are role-gated background workers; sweep takes a per-tenant advisory lock so replicas do not double-send; no in-process state beyond caches with TTL. |
| IV. Event-sourced truth | PASS | Every delivery state change is a timeline event; `BuzzDelivery` is a derived, rebuildable index; `incident.triggered` remains seq 0 for Buzz-opened incidents; captures land as `edge.capture.summarized`. |
| V. Suggest only | PASS | `propose_action` is the only remediation verb on every surface (CLI MCP, Edge `mcp-serve`); no approve/execute; Buzz `request_approval` is not used; outbound posts are templated facts plus already-admitted claims under a standing approval (D10), never agent-drafted prose. |
| VI. Monorepo & NestJS | PASS with one recorded exception | New `BuzzModule` in core-api, pure logic in `libs/buzz-bridge`; the persona pack is a public submodule like the CLI (distribution reason, same precedent as feature 050). |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; unit + integration + Edge fake-client tests; deterministic fixtures captured read-only. |
| Integration DoD 1 (docs + screenshots) | PLANNED | `/integrations/buzz`, `/triggering/buzz`, Edge attach section, screenshots of pack install, agent creation, Edge attach, connection page. |
| Integration DoD 2 (dynamic agent access) | PLANNED | `buzz` `SourcePlugin` registered through `SignalsProxyConfig` + `TenantPluginRegistry.listFor`; no bespoke agent tool. |
| Integration DoD 3 (triggering) | PLANNED | `POST /triggers/buzz/:slug`, `TriggerSourceSchema` widened, own docs subsection. |
| Integration DoD 4 (architecture page) | PLANNED | one row + lead sentence on `architecture/Integrations.tsx`. |
| Integration DoD 5 (local runnability) | PLANNED | `mock-buzz-relay` MockServer seeded from a read-only capture; fake `buzz-acp` client for Edge; captured workflow body fixture. |

Post-design re-check (after Phase 1): unchanged. One deviation recorded below.

## Project Structure

### Documentation (this feature)

```text
specs/20260905-104436-buzz-acp-integration/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── buzz-connection-api.md      # Settings routes: connect, status, rotate, approve, secret
│   ├── buzz-trigger-webhook.md     # POST /triggers/buzz/:slug and the workflow YAML
│   ├── buzz-relay-events.md        # what Landfall signs and sends to a relay; canvas section
│   ├── edge-buzz-attach.md         # landfall-edge shim, acp/mcp-serve subcommands, attach host
│   └── persona-pack.md             # the public pack's layout and guarantees
├── checklists/requirements.md
└── tasks.md                        # /speckit-tasks output
```

### Source Code (repository root)

```text
libs/buzz-bridge/                          # NEW pure lib (no Nest, no Prisma)
├── src/
│   ├── identity.ts                        # generateIdentity(), npub display (nostr-tools)
│   ├── events.ts                          # buildChannelMessage(), buildCanvas(), NIP-10 tags
│   ├── nip98.ts                           # authHeaderFor(url, method, secretKey)
│   ├── relay-client.ts                    # RelayClient port + fetch impl (POST /events|/query|/count)
│   ├── templates.ts                       # lifecycle/claim message templates + TEMPLATE_VERSION
│   ├── canvas-markdown.ts                 # renderCanvasMarkdown(), replaceLandfallSection()
│   └── index.ts
└── test/                                  # contract tests against captured recording shape

libs/integrations/src/buzz-adapter.ts      # IntegrationAdapter, capabilities ['chat'], verify()
libs/signals/src/plugins/buzz/buzz.plugin.ts  # SourcePlugin: channel.messages, thread
libs/signals/src/proxy/proxy.ts            # + config.buzz registration line
libs/contracts/src/trigger-events.ts       # + 'buzz' in TriggerSourceSchema and ingest enum
libs/contracts/src/buzz-events.ts          # NEW: buzz.post.recorded|failed payload schemas
libs/persistence/prisma/schema.prisma      # + BuzzDelivery, organizations.buzzWebhookSecretHash
libs/persistence/prisma/migrations/0056_buzz_integration/

apps/core-api/src/buzz/                    # NEW BuzzModule
├── buzz.module.ts
├── buzz-connection.controller.ts          # o/:slug/buzz (admin)
├── buzz-connection.service.ts             # connect/status/rotate/approve; key in SecretsBackend
├── buzz-reactor.service.ts                # NATS subscriber → BuzzDelivery rows (allow-list)
├── buzz-delivery-sweep.service.ts         # role-gated sender with backoff + advisory lock
├── buzz-canvas.service.ts                 # canvas republish on dashboard change
└── buzz.audit.ts                          # action names
apps/core-api/src/triggers/
├── buzz-webhook.guard.ts                  # pattern A (opsgenie-webhook.guard.ts copy)
├── buzz-webhook.controller.ts             # POST /triggers/buzz/:slug
├── buzz-body-limit.ts
├── normalize.ts                           # + normalizeBuzz
└── triggers.service.ts                    # + ingestBuzz, issueBuzzWebhookSecret
apps/core-api/src/signals/tenant-credential-resolver.ts   # + buzz mapping
apps/core-api/test/integration/trigger-buzz.integration-spec.ts
apps/core-api/test/fixtures/buzz-workflow/

apps/web/src/features/integrations/BuzzConnection.tsx      # npub, add-member command, approve, rotate
apps/web/src/api/buzz.ts

apps/docs/src/pages/integrations/Buzz.tsx
apps/docs/src/pages/triggering/Buzz.tsx
apps/docs/src/pages/architecture/Integrations.tsx          # + Buzz row
apps/docs/src/pages/deploy/EdgeManagedDeployment.tsx       # + "Attach through Buzz" section (or new /deploy/edge-buzz)
apps/docs/src/nav.ts, App.tsx
apps/docs/public/images/buzz/

apps/edge/
├── build/scripts/postinstall                  # + landfall-edge symlink
├── build/landfall-edge.sh                     # shim: acp | mcp-serve → dist/main/*.js under ELECTRON_RUN_AS_NODE
├── electron.vite.config.ts                    # + mcp-serve entry
├── src/mcp-serve/main.ts                      # NEW stdio MCP server over the daemon socket
├── src/acp-agent/main.ts                      # rebind on session/new + prompt; no-daemon in-band notice
├── src/daemon/acp/proxy.ts                    # incident getter; first-prompt notice block
├── src/daemon/harness/discover.ts             # + AttachHost concept, 'buzz' host
├── src/daemon/harness/buzz-host.ts            # detect Buzz.app, draft-create, read-only managed-agents poll
├── src/daemon/ipc/write-verbs.ts              # attach/detach accept host 'buzz' at tier 'full'
├── src/daemon/mirror/                         # + attach_hosts table
├── src/panel/ui/attach-modes.ts, AttachModePicker.tsx   # host row + paste-these-values step
└── test/{us7-buzz-attach.spec.ts, us7-rebind.spec.ts, us7-mcp-serve.spec.ts, support/fake-buzz-acp.ts}

deploy/docker/docker-compose.yml               # + mock-buzz-relay
deploy/docker/mock-buzz-relay/initializerJson.json
.specify/local-investigation-harness/recordings/buzz-*.json   # read-only capture

external/landfall-buzz-pack/                   # NEW public submodule (landfalls-ai/landfall-buzz-pack)
├── .plugin/plugin.json
├── agents/landfall-investigator.persona.md
├── skills/landfall-war-room/SKILL.md
├── instructions.md
├── .mcp.json
├── README.md
└── .github/workflows/validate.yml             # buzz pack validate on macos-latest
```

**Structure Decision**: pure Buzz protocol logic lives in a new `libs/buzz-bridge` so the
Edge app, the signals plugin and core-api share one event builder and one NIP-98
implementation without importing Nest or Prisma. Runtime wiring is one NestJS `BuzzModule`
in core-api plus additive edits to the existing triggers, signals and integrations seams.
Edge changes stay inside `apps/edge` and add one new entry (`mcp-serve`) and one shim. The
persona pack is a public submodule for the same distribution reason the CLI is.

## Delivery order and PR plan

1. **PR-A (monorepo, Story 1 prerequisites + pack submodule)**: create and push
   `landfalls-ai/landfall-buzz-pack` (operator-confirmed), add the submodule, CI validate.
2. **PR-B (monorepo, Story 2)**: `libs/buzz-bridge` skeleton not needed here; Edge shim,
   `mcp-serve`, rebind, Buzz attach host, tests, Edge docs section.
3. **PR-C (monorepo, Stories 3 + 4)**: `libs/buzz-bridge`, migration 0056, `BuzzModule`,
   trigger route, signals plugin, web connection panel, docs pages, mock relay, integration
   test.
4. Deployed walkthrough (`verification-deployed-<date>.md`) against the operator's Landfall
   community; screenshots captured there feed the docs.
5. Follow-up in `landfalls-ai/landfall-cli` (optional `landfall install --buzz`), sequenced
   after PR-A lands in `dev`.

## Corrections to the spec applied by this plan

- Spec FR-024 and the feature description name `get_signal_catalog`/`query_signals`; those
  tools do not exist. The mechanism is `TenantPluginRegistry.listFor` + the opening-context
  fold + the generic `query_metric` tool (research R8). Tasks are written against the real
  names.
- Spec Story 2 assumes Edge's Full tier is complete; research R2 lists four missing pieces.
  Story 2's tasks build them. The spec's acceptance scenarios stay valid.
- Spec FR-010 "detaching MUST stop the Buzz agent": Edge cannot stop a Desktop-managed
  process directly and must not touch Desktop's key file. The plan satisfies "stop" by
  making `landfall-edge acp` refuse to start once the attach record is gone, and prints the
  owner's archive step (research D6).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New `BuzzDelivery` table + sweep worker (new plumbing under Principle I) | Spec edge case requires retry with backoff and a record of each failed attempt; no shared outbound retry exists (research R4) | Extending `OutboxEvent` couples provider-delivery lifecycle to the domain-event relay; at-most-once `comms.send` cannot meet the retry requirement |
| New `landfall-edge` shim binary surface | `buzz-acp` needs one stable command string; `mcp-serve` is already declared but unimplemented | Writing the Electron+asar invocation into Buzz's form is fragile and leaks packaging layout |
| New direct dependency `nostr-tools` | BIP-340 Schnorr + NIP-01 + NIP-98 are not in Node's `crypto` | Hand-rolling serialization is the plumbing Principle I says to buy; vendoring the Rust CLI has no verified Linux release |
| Public submodule for the pack (Principle VI exception) | Buzz teams install packs from a public URL; a private monorepo path is not installable | Same precedent and rationale as feature 050 for the CLI |
