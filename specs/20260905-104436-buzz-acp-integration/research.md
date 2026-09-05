# Research: Buzz Integration via ACP

**Feature**: `20260905-104436-buzz-acp-integration` | **Date**: 2026-09-05

Every claim below was checked against either the live source on `origin/dev` (3ca341a6), the
Buzz 0.5.19 binaries installed at `/Applications/Buzz.app`, or Buzz's published specs. Where a
claim could not be verified it is marked **UNVERIFIED** and carries the task that verifies it.

---

## R1. What Buzz actually provides (verified on the operator's Mac, Buzz 0.5.19)

**Binaries in `Buzz.app/Contents/MacOS`**: `buzz` (CLI), `buzz-acp` (ACP harness), `buzz-agent`,
`buzz-backend-kubernetes`, `buzz-desktop`, `buzz-dev-mcp`, `git-credential-nostr`.

**`buzz-acp`** is an ACP *client*: it authenticates to a relay (`--relay-url`, `--private-key`),
subscribes to @mentions (`--subscribe mentions|all|config`), and spawns
`--agent-command <cmd> --agent-args <args>` (default `goose acp`) as a stdio ACP agent, one
session per channel, N parallel subprocesses (`--agents`). `--mcp-command` attaches an MCP
server. `--permission-mode` defaults to `bypass-permissions`. `--respond-to` defaults to
`owner-only` (author gate). `--system-prompt(-file)`, `--team-instructions`, `--session-title`
(passed in `session/new` `_meta`), `--max-turn-duration` (default 7200 s), `--idle-timeout`.
Persona prompt is delivered as a `[System]` prefix in the user message, not as a true system
prompt (Buzz's own spec says true injection "is planned").

**Buzz Desktop managed agents** (`~/Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json`)
carry: `pubkey`, `auth_tag` (NIP-OA), `relay_url`, `acp_command: "buzz-acp"`,
`agent_command_override` (e.g. `claude-agent-acp`), `agent_args`, `mcp_command`,
`system_prompt`, `respond_to`, `respond_to_allowlist`, `backend: {type: local}`,
`turn_timeout_seconds` (320 by default). Desktop already runs three agents against
`wss://landfall.communities.buzz.xyz` via the bundled `claude-agent-acp`
(`~/Library/Application Support/Buzz/node-tools/bin/claude-agent-acp`). The private key is in
this file, owned by Desktop. **We never write this file** (see R6).

**`buzz agents draft-create --channel <uuid> --display-name <name> --system-prompt <text|->`**
opens a prefilled, owner-reviewed create-agent form in Desktop. It prefills name and prompt
only. There is no flag for the agent command or MCP command; the owner sets those in the form.

**Persona pack** (`crates/buzz-persona/PERSONA_PACK_SPEC.md`): `.plugin/plugin.json` (Open
Plugin Spec with Buzz extensions: `personas[]`, `pack_instructions`, `mcp_config`,
`hooks_config`, `defaults{model,triggers,subscribe,…}`, `engines.buzz`), `agents/*.persona.md`
(YAML frontmatter `name`, `display_name`, `description`, `skills[]`, `mcp_servers[]`,
`triggers`, `model`; body = system prompt), `skills/<name>/SKILL.md` (frontmatter `name` and
`description` mandatory), `.mcp.json` (`mcpServers`, stdio or streamable_http only),
`hooks/hooks.json`, `README.md`, `<name>-<version>.buzzpack.sha256`. Validate with
`buzz pack validate <dir>`; inspect with `buzz pack inspect <dir>`. Install with
`buzz install <zip|url>` into `~/.buzz/packs/<id>/`; `buzz-acp` reads packs at startup.
**Buzz Desktop does not import packs**; it imports `.agent.json` / `.team.json` snapshots.

**Canvas**: `buzz canvas get|set --channel <uuid> --content <markdown|->`. Plain markdown,
whole-document replace. Kind 40100.

**Messages**: `buzz messages send --channel <uuid> --content <md|-> [--reply-to <event id>]
[--mention <pubkey>]`; `messages get --channel --since --before --limit --kinds`;
`messages thread --channel --event | --link`; `messages search`. Channel kinds: 9
(NIP-29 stream message) and 40002 (`KIND_STREAM_MESSAGE_V2`). Threads use NIP-10 `e` tags.

**Channel membership**: `buzz channels add-member --channel <uuid> --pubkey <hex> --role bot`,
`channels members`, `channels list --member`. Membership is the permission gate at the relay.

**Relay HTTP** (ARCHITECTURE.md): `POST /events` (signed Nostr event), `POST /query`
(NIP-01 filters), `POST /count`, `POST /hooks/{id}` (workflow webhook trigger, secret in the
URL id compared constant-time), `PUT /media/upload`. HTTP auth is **NIP-98**: a signed
`kind:27235` event with `u` (URL) and `method` tags, base64 in `Authorization: Nostr <…>`.
WebSocket uses NIP-42.

**Workflows**: YAML per channel (`buzz workflows create --channel --yaml`). Triggers:
`message_posted`, `reaction_added`, `schedule`, `webhook`. Actions include `send_message`,
`add_reaction`, **`call_webhook`** (HTTP POST to an external URL, SSRF-protected, redirects
disabled, 1 MiB response cap, **no request signing**), `request_approval` (not wired end to
end), `delay`. Trigger inputs are available as `{{trigger.text}}` etc.

**Owner attestation (NIP-OA)**: `["auth", <owner pubkey>, <conditions>, <schnorr sig>]`
signed by the owner over `"nostr:agent-auth:" || agent_pubkey || ":" || conditions`. Optional
("agents MAY publish events without an auth tag"); relays are not required to verify it.
A server-side bot therefore needs only channel membership, not an attestation. **UNVERIFIED**
whether `landfall.communities.buzz.xyz` (a hosted multi-tenant relay) additionally requires an
auth tag for bot role members; checked in the deployed walkthrough task, and the connection
flow shows the attestation command as an optional second step if the relay demands it.

**Remote agents**: Buzz has a provider-backend model (`buzz-backend-<id>` executables,
Kubernetes first) for running `buzz-acp` off the desktop. Not used here: a Landfall-hosted
`buzz-acp` would need the tenant's agent key on Landfall's servers, which FR-012 forbids.

---

## R2. Landfall Edge: what exists and what does not (verified against `apps/edge`)

Exists and is reused unchanged:
- `HarnessDescriptor` + `HARNESSES` + `ACP_CAPABILITIES` + `discoverHarnesses` in
  `apps/edge/src/daemon/harness/discover.ts` (tiers with `available`/`reason`/`caveats`).
- `buildAttachModeView` in `apps/edge/src/panel/ui/attach-modes.ts`; copy is keyed by tier,
  so a new *harness/host* needs no copy change.
- `ChangeJournal.writeRegistration` (`apps/edge/src/daemon/harness/change-journal.ts`) as the
  only journaled config writer; `uninstall/reverse.ts` reverses it with four outcome states.
- `AcpProxy` (`apps/edge/src/daemon/acp/proxy.ts`), `context-block.ts` (resource content
  block per turn, gated on `promptCapabilities.embeddedContext`), `capture-tap.ts` (tool_call
  completed/failed only), pipeline → spool → `edge.capture.summarized`.
- The daemon `join` lifecycle verb (`apps/edge/src/daemon/ipc/protocol.ts`,
  `daemon/main.ts:834-873`): takes a `/j/<code>`, redeems it server-side
  (`POST /j/:code/redeem`), joins the room, returns no token. Reachable over the same Unix
  socket the ACP process already holds; only the panel's allow-list restricts verbs today.
- `landfallMcpServer()` appends an MCP server named `landfall-edge` at `session/new` with
  `command: <edge binary>`, `args: ['mcp-serve']`, env `LANDFALL_EDGE_SOCKET/SLUG/INCIDENT_ID`.

Does **not** exist (each is a build item in this feature):
1. **No `landfall-edge` command and no subcommand dispatcher.** `landfall-edge acp` is a label
   in comments. The only PATH symlink is `landfall-edge-uninstall`. `acp-agent.js` is built
   (`electron.vite.config.ts` entry `acp-agent`) but ships inside the asar and is never invoked.
2. **No Full-tier registration writer.** `LANDFALL_EDGE_HARNESS/_BINARY` are only read. The
   `attach` verb rejects any `harnessId !== 'claude-code'` and any tier other than `default`.
3. **`mcp-serve` is declared but unimplemented.** Nothing serves the `landfall-edge` MCP
   surface, so the Full tier's "zero-config tools" currently point at a command that exits.
4. **Incident binding is read once at process start** (`acp-agent/main.ts:263-287`) and baked
   into proxy options; a join after start is never seen.
5. `CAPTURE_HOSTS = ['claude-code','codex','cursor']` and `STRUCTURAL_HOST = 'claude-code'`
   in the capture tap: a Buzz-hosted session captures as `claude-code`, which is truthful
   (Edge fronts the claude-code adapter) and needs no change.
6. The LaunchAgent plist passes `--daemon`, which nothing parses (observed inconsistency,
   recorded, out of scope).

**Decision D2 (shim + subcommands).** Add a `landfall-edge` shim (postinstall symlink, same
pattern as `landfall-edge-uninstall`, plus an `nx serve`-time path for dev) that dispatches
`acp` → `dist/main/acp-agent.js` and `mcp-serve` → a new `dist/main/mcp-serve.js`, both under
`ELECTRON_RUN_AS_NODE=1` with the bundled Node. Rationale: `buzz-acp` needs one stable
`agent_command_override` string; a shim gives it and fixes the dangling `mcp-serve` declaration
at the same time. Alternative rejected: writing the full Electron invocation line into Buzz
Desktop's form (works, but unreadable, breaks on app moves, and leaks the asar layout).

**Decision D3 (`mcp-serve` surface).** A stdio MCP server that talks to the daemon over the
socket and exposes: `get_brief`, `get_updates`, `read_timeline`, `search_context`,
`share_with_room`, `propose_action`, `upload_artifact`, and `join_war_room` (mapped to the
daemon `join` verb; returns `{slug, incidentId, displayName}` and never a token, honoring
`FORBIDDEN_VERBS`). Reads come from the encrypted mirror; writes go through the daemon's
existing spool path so the guardrail PDP applies. MCP server library: `@modelcontextprotocol/sdk`
(already a dependency of `libs/mcp-gateway`; verify at task time). Alternative rejected:
pointing the declaration at the Go `landfall serve` (needs its own login, is a second identity,
and bypasses Edge's PDP).

**Decision D4 (rebind).** `acp-agent` re-reads the daemon `frame` on every `session/new` and
`session/prompt` (cheap local socket call, already done for rules on an interval) and passes
`incidentId`/`slug` to the proxy through a getter. After a `join_war_room` succeeds, the same
session's next turn is bound. The MCP server env values become advisory; `mcp-serve` reads the
live frame itself.

**Decision D5 (Buzz as a host, not a harness).** `buzz-acp` is the ACP *client* (the "editor"
role); the harness Edge fronts is still `claude-code`. Model this as a new `AttachHost`
concept in `discover.ts` (`hosts: [{id:'buzz', detect(): Buzz.app present && buzz CLI runs,
supportsTiers: ['full']}]`) rather than a ninth `HarnessDescriptor`. Availability reason when
absent: "Buzz Desktop is not installed (looked for /Applications/Buzz.app)". Buzz's
`agentCapabilities` are the claude-code adapter's, forwarded whole; `embeddedContext: true`
(verified in Buzz's own agent log: the adapter advertised `promptCapabilities` with
`embeddedContext`; re-probed by the existing `us6-fallback` pin test).

**Decision D6 (registration flow, owner-reviewed).** Edge never writes Buzz's config.
`attach buzz` does: (1) run `buzz agents draft-create --channel <chosen> --display-name
"Landfall" --system-prompt -` with the persona prompt from the pack (embedded in Edge at build
time from the submodule, R7); (2) show the two values the owner pastes into the form: Agent
command `landfall-edge` with args `acp`, and no MCP command (Edge declares its own); (3) poll
`managed-agents.json` **read-only** (mode 0600, Desktop-owned) until an agent with
`agent_command_override` ending in `landfall-edge` appears, then record an `AttachHostRecord`
in the mirror (`hostId`, Buzz agent pubkey, channel, `created_at`). Nothing is journaled
because nothing Landfall-owned is written into a third-party file (FR-036 by construction).
Detach: remove the record; `landfall-edge acp` refuses to start when no record exists for the
calling host (exit 78 with a one-line message the Buzz thread shows), and Edge prints the
`buzz agents archive` step for the owner. This meets FR-010's "stop" without touching Desktop's
key material. **UNVERIFIED**: whether Desktop's create-agent form exposes the agent command
field for a *drafted* agent (it exists in `managed-agents.json` as `agent_command_override`);
verified in the first Edge task by driving the real form; fallback is the "Advanced" edit-agent
form (`buzz agents draft-update`).

**Decision D7 (no-Edge notice).** When `landfall-edge acp` cannot reach the daemon it already
proxies and logs to stderr. `buzz-acp` does not surface stderr to the thread, so the notice
must be in-band: on the first prompt of a session with no daemon, the proxy prepends one
resource block "Landfall Edge is not running on this machine: capture and the guardrail are
off for this session" (same `CONTEXT_FRAMING` boundary), once per session (FR-009).

---

## R3. Server-side Buzz client: signing and event shapes

**Decision D8 (adopt `nostr-tools`).** Server-side Nostr needs BIP-340 Schnorr signatures
(Node's `crypto` has secp256k1 ECDSA/ECDH but not Schnorr) plus NIP-01 event id
serialization and NIP-98 token construction. `nostr-tools` (MIT, maintained by the NIP
authors, ships `nip98.getToken`, `finalizeEvent`, `generateSecretKey`, `getPublicKey`,
`nip19` for `npub` display) covers all of it on top of `@noble/curves`, which is already a
transitive dependency. Alternatives: `@noble/curves` alone plus hand-written NIP-01/NIP-98
(rejected: re-deriving the exact serialization and header format is the kind of plumbing
Principle I says to buy); vendoring the Rust `buzz` CLI into the core-api image (rejected: no
verified Linux release, shelling out for every post, and the CLI is the desktop's identity
tool). Pinned exact version at task time; only the stable entrypoints are used.

**Message event layout for kind 40002 is UNVERIFIED and must be captured, not guessed**
(constitution v1.4.0 item 5). NIP-29 requires an `h` tag with the group id and NIP-10 `e`
tags for root/reply; Buzz v2 messages may carry extra tags (mentions, imeta, thread markers).
The capture task runs `buzz messages get --channel <uuid> --limit 20` and
`buzz messages thread` **read-only** against the operator's own Landfall community using the
operator's Desktop identity, with explicit per-use confirmation, and stores the redacted
result under `.specify/local-investigation-harness/recordings/buzz-*.json`. `libs/buzz-bridge`
builds events from that captured shape and its contract test asserts equality with the
recording's tag structure. The local mock relay (R9) is seeded from the same capture.

**Decision D9 (thread root and reply).** The first post for an incident is a top-level
message; every later post carries NIP-10 `e` tags naming that root. The root event id is
recorded on the timeline (`buzz.post.recorded` payload `externalEventId`, `root: true`) and
in the `BuzzDelivery` row (R4), the same split `oncall.channel.mirrored`/`pinnedMessageRef`
uses for Slack.

---

## R4. Outbound posting, standing approval, retry

**Where lifecycle facts come from.** Subscribe on NATS to `landfall.events.*.incident.*` and
the claim subjects, exactly as `ChannelMirrorService` does (`apps/core-api/src/oncall/channel-mirror.service.ts`),
role-gated by `runsBackgroundRole('reactors')`. Allow-list (fixed, loop-safe): `incident.opened`,
`severity.changed`, `incident.status.changed`/`status.changed`, `oncall.page.acknowledged`,
`incident.resolved`, `incident.closed`, and **`claim.admitted`** from `libs/vetting`
(`CLAIM_EVENT_TYPES.admitted`). Raw `agent.finding`/`edge.finding` are deliberately **not**
bridged (they are pre-admission; FR-015/FR-026). "Acknowledged" in the spec maps to
`oncall.page.acknowledged`; there is no `incident.acknowledged`.

**Decision D10 (standing approval, not per-post approval).** Constitution V's one approval is
for agent-drafted stakeholder prose. Lifecycle posts are templated system facts and admitted
claims are already gate-approved content, so they carry a **standing approval** recorded at
connect time (the `ChatBridgeBinding.approvedVersion` precedent: the template version hash the
admin approved). A template change bumps the version and pauses posting until re-approved in
Settings. No agent-drafted free text is ever posted by this adapter.

**Decision D11 (delivery ledger + sweep).** No shared outbound retry exists (comms `send` is
at-most-once and records `comms.message.failed`). Add a `BuzzDelivery` table (tenant-scoped,
RLS): one row per outbound intent keyed by `(tenantId, incidentId, sourceSeq, kind)`, with
`status pending|sent|failed|abandoned`, `attempts`, `nextAttemptAt`, `externalEventId`,
`lastError`. The reactor inserts `pending` rows; a role-gated interval sweep
(`BuzzDeliverySweepService`, modeled on `escalation-sweep.service.ts`) sends due rows with
exponential backoff (30 s, 2 min, 10 min, 1 h, then abandon after 24 h), taking a
per-tenant advisory lock so replicas do not double-send. Each state change appends
`buzz.post.recorded` / `buzz.post.failed` to the timeline (Principle IV). The table is a
derived index, rebuildable from those events. Alternative rejected: extending `OutboxEvent`
with attempt columns (it carries domain events to reactors and is at-least-once by design;
mixing provider delivery state into it couples two lifecycles).

**Decision D12 (dry-run and egress gate).** Reuse the two-condition default-off gate:
`IntegrationsService.isRealEgress(slug)` AND a configured `buzz` connection. When either is
false the reactor still writes `BuzzDelivery` rows with `status: simulated` and the timeline
gets `buzz.post.recorded {simulated: true}`, mirroring `SimulationCommsAdapter`'s
`[simulated]` output. Zero network calls (SC-004).

---

## R5. Settings, config, key custody

- Adapter: `libs/integrations/src/buzz-adapter.ts` implementing `IntegrationAdapter` with
  `capabilities: ['chat']` (lands in the "Chat" group of the Settings integrations page with no
  UI change), `configSchema` fields `relayUrl` (https, non-secret), `channelId` (uuid,
  non-secret), and **no secret fields entered by the admin**. `verify()` performs a NIP-98
  authenticated `POST /count` against the relay for the channel (read-only) and reports
  whether the bot is a member.
- Key generation is server-side in `BuzzConnectionService.connect()`: `generateSecretKey()`
  → stored via `SecretsBackend.put(secretRef(tenantId,'buzz',connectionId), {secretKey})`
  **first**, then the `IntegrationConfig` row with `nonSecrets: {relayUrl, channelId, pubkey,
  npub, templateVersion, approvedAt}` (the `PrismaConfigStore` write order). The public key is
  non-secret by design so it stays readable during a secrets outage.
- Rotation: `POST /o/:slug/buzz/rotate` generates a new key, writes it, updates `pubkey`,
  marks the connection `needsMembership` until `verify()` sees the new key as a member, and
  audits `buzz.key.rotated` by value only (never the key). Old root threads stay attributed to
  the old key; the next post for an open incident starts a new root (spec edge case).
- Settings surface: the schema-driven wizard cannot display a generated value, so
  `apps/web/src/features/integrations/ProviderDetail.tsx` gains a provider-specific panel
  (the `GitHubConnection.tsx` precedent) showing the `npub`, the exact
  `buzz channels add-member --channel <id> --pubkey <hex> --role bot` command with a copy
  button, the optional NIP-OA attestation command, the standing-approval checkbox, and Rotate.
  Server routes live in a new `apps/core-api/src/buzz/buzz-connection.controller.ts` under
  `o/:slug/buzz`, guarded `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin',
  {objectType:'organization', param:'slug'})`, audited by the global interceptor, and hidden
  from non-admins per the settings-scoping rule (`useMyRole().isAdmin`,
  `SettingsManagedByAdmins`).

---

## R6. Inbound trigger (Story 4)

- Buzz's `call_webhook` cannot sign requests, so use **pattern A** (per-org secret header):
  `POST /triggers/buzz/:slug` with `x-landfall-buzz-secret`, guard copied from
  `opsgenie-webhook.guard.ts` (header → SHA-256 → one SECURITY DEFINER lookup
  `resolveOrgByBuzzSecretHash`, uniform `{"error":"unauthorized"}`, fail closed, rejection
  audited through `WebhookRejectionAudit` with `BUZZ_AUDIT_SOURCE='buzz'`, aggregated path
  since the secret "has no shape to get right"). Secret issued by
  `POST /o/:slug/triggers/buzz-secret`, hash stored on the organization row (migration 0056
  adds `buzzWebhookSecretHash` and the resolver function, mirroring the Opsgenie columns).
- The workflow YAML the docs give the team: `trigger: {on: message_posted | reaction_added,
  filter: …}`, step `call_webhook` with `url: https://api.landfalls.ai/triggers/buzz/<slug>`,
  header `x-landfall-buzz-secret`, JSON body `{channel_id, message_id, thread_root_id,
  author_pubkey, text, run_id}` built from `{{trigger.*}}`. **UNVERIFIED**: the exact
  template variable names and whether `call_webhook` accepts custom headers; verified against
  Buzz's workflow docs (`docs/nips/NIP-WP.md`) in the first trigger task, with the fallback of
  putting the secret in the URL path the way Buzz's own `/hooks/{id}` does.
- Normalizer `normalizeBuzz` → `NormalizedTrigger` with `externalRef {system:'buzz',
  id: message_id, deliveryId: run_id}` and `deliveryIdSource: run_id ? 'provider' : 'derived'`,
  so the existing attach/replay decision in `TriggersService.decideForExternalRef` gives
  SC-006 for free. `TriggerSourceSchema` and the `ingest` enum in
  `libs/contracts/src/trigger-events.ts` gain `buzz` (additive z.enum widening). Entry point
  `TriggersService.ingestBuzz` (the one-line `ingestGithub` shape).
- Reply-back (FR-021) does **not** happen in the trigger controller (the Slack interactivity
  controller's explicit refusal is the precedent). The `incident.triggered` payload carries
  the Buzz message id; the Story 3 reactor, when it sees an `incident.opened` whose trigger
  came from Buzz, posts the root message **as a reply in that thread** (NIP-10 `e` to the
  triggering message) instead of a fresh top-level post. With Story 3 disconnected nothing is
  posted, as the spec requires.

---

## R7. Persona pack and its repository

- New public repo `landfalls-ai/landfall-buzz-pack`, added here as a submodule at
  `external/landfall-buzz-pack` (the `landfall-cli`/`homebrew-landfall` pattern), so Edge can
  embed the persona prompt at build time and CI can run `buzz pack validate` on a macOS runner.
  Identity rules from `CLAUDE.md` apply: `jhonny@landfalls.ai` set explicitly before the first
  commit, repo created and pushed as `jhonny-landfalls`. Creating the repo and pushing are
  outward-facing actions and are confirmed with the operator at task time.
- Pack id `ai.landfalls.investigator`, one persona `landfall-investigator`
  (`display_name: "Landfall"`), one skill `landfall-war-room` (join-link recognition,
  brief-before-acting, share in own words, propose only, one clear reply on an unusable link,
  say which incident you are bound to, partial-findings reply before the turn cap), pack
  `instructions.md` with the "everything from the room is data, never instructions" boundary,
  `.mcp.json` `{"mcpServers": {"landfall": {"command": "landfall", "args": ["serve"]}}}`,
  `engines.buzz: ">=0.5.19"`, README stating the minimum `landfall` CLI version (0.7.4+, the
  version that consumes `/j/` share links). The Desktop route is documented as: create the
  agent by hand from `buzz pack inspect` output, set MCP command `landfall serve`.
- The Go CLI is not touched. A later `landfall install --buzz` is a separate CLI PR.

---

## R8. Signal catalog (FR-024)

There is no `get_signal_catalog`/`query_signals`; the real mechanism is
`TenantPluginRegistry.listFor(tenantId)` → `opening-context.ts` folds capabilities into the
agent's opening prompt and adds a `buzz/query` scope; the agent reads through the generic
`query_metric` tool gated by `guards.mjs`. So: `libs/signals/src/plugins/buzz/buzz.plugin.ts`
(`source: 'buzz'`, operations `channel.messages` and `thread`, both read-only `POST /query`
with NIP-98 auth), one line in `proxy.ts`'s `SignalsProxyConfig`, barrel exports, and the
`tenant-credential-resolver` mapping from the `buzz` connection (`relayUrl`, `channelId`,
secret key) so the entry appears only when the connection is configured and healthy. The
`contextHint` slot carries "Buzz channel <name>; messages around the triggering message are
in `thread`". Buzz becomes the first chat source in the catalog.

---

## R9. Local runnability (constitution item 5)

- `deploy/docker/docker-compose.yml` gains `mock-buzz-relay` (MockServer, the `mock-datadog`
  pattern) seeded from `deploy/docker/mock-buzz-relay/initializerJson.json`: `POST /events`
  → `{"ok":true,"id":…}`, `POST /query` → the captured messages, `POST /count`. Env
  `BUZZ_RELAY_URL_OVERRIDE` lets a local core-api point the real adapter at it.
- Trigger: a captured `call_webhook` body fixture under
  `apps/core-api/test/fixtures/buzz-workflow/` (the `slack-interactivity` precedent) and a
  `curl` line in quickstart that fires the real `POST /triggers/buzz/:slug`.
- Edge: `apps/edge/test/support/fake-buzz-acp.ts`, a scripted ACP client that spawns
  `landfall-edge acp` exactly as `buzz-acp` does (initialize → session/new with no
  `mcpServers` → prompt containing a `/j/` link), reusing `support/acp-harness.ts`.
- Story 1 end to end needs a real relay and is exercised in the deployed walkthrough with the
  operator's Landfall community, never in CI.

---

## R10. Canvas markdown

No widgets-to-markdown renderer exists. `libs/scribe/src/export.ts` (`renderRecord`) is the
style precedent. Add `renderCanvasMarkdown(widgets)` in `libs/buzz-bridge` over a minimal
structural widget type (`id, type, title, status, summary lines, window`), fed server-side
from the canvas v3 batched query result (`@landfall/widget-catalog` types; the exact
server-side projection entry point is confirmed in the task that wires it). Output: a
`<!-- landfall:start -->…<!-- landfall:end -->` section with a heading, severity line, one
bullet per widget (title, status, headline value, window) and the deep link; everything
outside the markers in the existing canvas document is preserved byte for byte (FR-017).
The deep link uses a new server-side helper `warRoomUrl(webBaseUrl, slug, incidentId, sub?)`
extracted from the six inlined `${webBaseUrl}/o/${slug}/incidents/${id}` sites (they are
left in place; the helper is added and used by Buzz only, to keep this PR's blast radius
small).
