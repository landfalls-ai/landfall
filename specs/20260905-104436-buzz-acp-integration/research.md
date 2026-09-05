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
`buzz pack validate <dir>`; inspect with `buzz pack inspect <dir>`.
**Correction from the senior design review (2026-09-05): on the installed Buzz 0.5.19,
`buzz install` does not exist, `buzz pack` has only `validate`/`inspect` (no build), the
`buzz-acp` binary contains no pack loader (`strings` finds no `.buzz/packs`, `plugin.json` or
`.persona.md`), and `~/.buzz/packs` does not exist.** The spec's `buzz install` flow is
forward-looking (its own `engines.buzz` example is `>=0.9.0`). Consequently the **only
working install route today is Buzz Desktop by hand** from `buzz pack inspect` output, and
Desktop consumes none of `skills/`, `.mcp.json` or `instructions.md`. The persona body must
therefore be self-contained (procedure and the data-not-instructions boundary folded into
the prompt); the skill and `.mcp.json` ship for the day `buzz-acp` loads packs.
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

**Workflows**: YAML per channel (`buzz workflows create --channel --yaml`; saving and running
a definition that contains `call_webhook` needs owner/admin authority on the channel).
Triggers: `message_posted`, `reaction_added`, `schedule`, `webhook`. Actions include
`send_message`, `add_reaction`, **`call_webhook`** (`{url, method?, headers?, body?}`; HTTP
POST to an external URL, SSRF-protected, redirects disabled, 1 MiB response cap, **no
request signing**, custom headers supported), `request_approval` (not wired end to end),
`delay`. Verified in `crates/buzz-workflow/src/{schema,executor}.rs` (the review corrected an
earlier pointer at `NIP-WP.md`, which is the Workspace Profile NIP): `resolve_variable`
handles only `trigger.` and `steps.` prefixes and the trigger fields are exactly `text`,
`author`, `channel_id`, `timestamp`, `emoji`, `message_id` (plus raw body keys for `webhook`
triggers); `trigger.is_reply` is filter-only. There is no `run.id`, no `thread_root_id`, no
`reaction` (it is `emoji`), no author name. An unknown `{{key}}` is left as literal text.

**Owner attestation (NIP-OA)**: `["auth", <owner pubkey>, <conditions>, <schnorr sig>]`
signed by the owner over `"nostr:agent-auth:" || agent_pubkey || ":" || conditions`. Optional
("agents MAY publish events without an auth tag"); relays are not required to verify it.
The NIP text makes it optional, **but Buzz's own relay verifies the `auth` tag as the
membership-gate fallback for closed channels** (`crates/buzz-relay/src/handlers/auth.rs`),
the CLI's `--auth-tag` is "injected into every signed event", and the `bot` role "is not part
of the linear hierarchy … must use explicit grants" (`crates/buzz-core/src/channel.rs`). So the
connection page treats the owner attestation as a **first-class second step**, not an
optional one: after `add-member --role bot`, the channel owner produces the attestation for
the bot pubkey (the exact owner-side command is confirmed in the deployed walkthrough; the
signed preimage is `"nostr:agent-auth:" || pubkey || ":" || conditions`) and pastes the
resulting `["auth", …]` tag into Settings, where it is stored as a non-secret and injected
into every event Landfall signs.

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
- The daemon `join` lifecycle verb (`apps/edge/src/daemon/ipc/protocol.ts:64-85`,
  handler `daemon/main.ts:826-869`): takes a `/j/<code>`, redeems it server-side
  (`POST /j/:code/redeem`), joins the room, returns no token. Reachable over the same Unix
  socket the ACP process already holds. **There is no verb allow-list anywhere**: the IPC
  server (`ipc/server.ts:173-190`) dispatches on `handlers[request.method]` with no peer
  check; the only gate is filesystem mode (`0700` run dir, `0600` socket). `FORBIDDEN_VERBS`
  is a list of names that may never be *defined*, not a runtime filter. So `mcp-serve`'s
  safety rests on the verbs themselves (`join` returns no token), not on an allow-list.
- Daemon verbs that exist today: reads `status, frame, timeline, deliveries, harnesses,
  guardrails, health`; writes `vote, proposeOpen, proposeWithdraw, lineClaim, lineRelease,
  lineTransferConfirm, attach, detach`; lifecycle `join, leave`; ACP `captureEvent,
  guardrailDecision`. **There is no `search` and no `contribute` verb**, and `proposeOpen` is a
  *decision* proposal (`OpenProposal`), not a remediation suggestion. The control-plane client
  does have `contribute()` (`daemon/control-plane/client.ts:221`, `POST …/edge/contributions`,
  used by `spool/publisher.ts`) and the server exposes `GET …/edge/context/search`
  (`apps/core-api/src/edge/edge.controller.ts:407`), but the Edge client has no `search`.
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
4. **Incident binding is read once at process start** (`acp-agent/main.ts:271-276`, baked
   into proxy options at `:295-304`); the 60 s `RULE_REFRESH_MS` interval (`:382-393`)
   refreshes rules, freshness and deliveries but never `incidentId`, so a join after start is
   never seen.
5. `CAPTURE_HOSTS = ['claude-code','codex','cursor']` (`daemon/capture/classify.ts:27`) and
   `STRUCTURAL_HOST = 'claude-code'` (`daemon/acp/capture-tap.ts`): a Buzz-hosted session
   captures as `claude-code`, which is truthful (Edge fronts the claude-code adapter) and
   needs no change.
7. **No daemon verbs for search or contribution** (see above): `mcp-serve`'s
   `search_context`, `share_with_room`, `propose_action` and `upload_artifact` need new IPC
   verbs `search` (→ new `ControlPlaneClient.search`) and `contribute` (→ the existing spool
   path, kinds `finding` / `remediation-suggestion` / `artifact`), both build items.
8. **`@modelcontextprotocol/sdk` is not an Edge or lib dependency.** It is declared only in
   `apps/core-api/package.json` (`1.29.0`); `libs/mcp-gateway` depends on
   `@landfall/widget-catalog` only. `mcp-serve` adds it to `apps/edge/package.json` at the
   same exact pin (stdio transport only; the `us6-contract-prohibited` extension asserts no
   HTTP/WS transport import).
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
`FORBIDDEN_VERBS`). Reads come from the encrypted mirror (`frame`, `timeline`, `deliveries`)
plus the new `search` verb; writes go through the new `contribute` verb into the daemon's
existing spool path so the guardrail PDP applies. MCP server library:
`@modelcontextprotocol/sdk` 1.29.0 (new Edge dependency, R2 item 8). Alternative rejected:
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
in the mirror (`hostId`, Buzz agent pubkey, channel, `created_at`). That file also holds the
agent's private key and auth tag, and no CLI alternative lists active agents (`buzz agents`
has only `draft-create, draft-update, archive, unarchive, archived`). So the parser is a
streaming allow-list reader that keeps **only** `pubkey`, `agent_command_override`,
`display_name` and `relay_url` and discards every other field at parse time; nothing from the
file is stored beyond those four or transmitted anywhere. Spec FR-012 is reworded to say
exactly that (it used to say "never read"). Nothing is journaled because nothing
Landfall-owned is written into a third-party file (FR-036 by construction).
Detach: remove the record; `landfall-edge acp` refuses to start when no record exists for the
calling host (exit 78 with a one-line message the Buzz thread shows), and Edge prints the
owner's step `buzz agents archive <TARGET_PUBKEY>` (positional argument). This meets FR-010's
"stop" without touching Desktop's key material. **UNVERIFIED**: whether Desktop's create-agent form exposes the agent command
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
`nip19` for `npub` display) covers all of it. Verified on the registry: `nostr-tools` 2.25.2
exposes `nip98.getToken(loginUrl, httpMethod, sign, includeAuthorizationScheme?, payload?)`,
`finalizeEvent`, `generateSecretKey`, `getPublicKey`, `nip19.npubEncode`, and brings
`@noble/curves@2.0.1` + `@noble/hashes@2.0.1` as **new** lockfile entries (`@noble/curves` is
not in `pnpm-lock.yaml` today; only `@noble/hashes` is). Alternatives: `@noble/curves` alone plus hand-written NIP-01/NIP-98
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

## R4. Outbound posting through the comms gate (corrected by the senior review)

**Decision D10 (one egress boundary, one approval).** The first draft built a parallel
sender (`BuzzDeliverySweepService` calling a `RelayClient.publish`) with its own approval
record. The review rejected it: `libs/comms/src/adapter.ts` is "the ONLY egress boundary"
(feature 009) and the constitution's "one approval is the comms gate" is satisfied by the
existing bridge precisely because `ChannelMirrorService` (`channel-mirror.service.ts:279-322`)
runs **inside** it: `comms.draft({kind:'bridge-entry'})` → with a valid standing approval
`comms.approve` → `comms.send`, attributed to the human who granted the standing approval.
Buzz does the same:
- `BuzzCommsAdapter implements CommsAdapter` in `libs/comms/src/buzz-comms-adapter.ts`
  (`supports('buzz:<channelId>[!root=<id>][!reply=<id>]')`, `send` builds the NIP-10 tags and
  does a NIP-98 `POST /events` through an injected `BuzzSendPort` + `BuzzConfigResolver`, the
  exact `SlackCommsAdapter` two-port shape so `libs/comms` never imports integrations).
- Registered in `CommsService.adaptersFor()` ahead of `SimulationCommsAdapter` when the org
  has a real Buzz connection; otherwise the simulation adapter answers and the message is
  recorded `simulated` (that is the dry run, FR-014, SC-004).
- `BuzzReactorService` (NATS subscriber, role `reactors`, subject
  `landfall.events.*.incident.*` plus the claim subjects, the `ChannelMirrorService` shape)
  turns allow-listed events into `comms.draft` + `comms.approve` + `comms.send` under the
  standing approval. The standing approval is the existing mechanism (content-hash-bound
  `approvedVersion`, human attribution), stored on the Buzz connection as `templateVersion`
  + `approvedBy*`; a template change bumps the version and pauses posting until re-approved.
  No agent-drafted prose is ever posted.

**Egress flag.** `IntegrationsService.getEgressStatus` (`integrations.service.ts:605-616`)
computes `realEgressEnabled = slackConfigured && flag`, i.e. it is **Slack-specific**; an org
with Buzz and no Slack could never post. Change: `getEgressStatus`/`isRealEgress` treat any
configured chat provider (`slack || buzz`) as satisfying the "configured" half; the admin
flag stays the second condition. This is a change to `IntegrationsService`, not a reuse, and
its existing tests are extended.

**Events that produce posts** (allow-list, verified against emitters; the first draft named
three events nothing appends):

| Event | Emitter | Post |
|---|---|---|
| `incident.triggered` (seq 0 of every trigger-opened incident, `triggers.service.ts:694`) | TriggersService | root post; when `source === 'buzz'`, as a reply in the originating thread (FR-021) |
| `incident.opened` (seq 0 of a manually declared incident only, `incidents.service.ts:225-236`) | IncidentsService | root post |
| `status.changed` (`incident-events.ts`) | IncidentsService | status line; resolved/closed status values use the Resolved template |
| `severity.changed` (defined in `incident-events.ts`; **emitter to be verified at task time**, no `type: 'severity.changed'` producer found in core-api) | | severity line, or dropped from v1 if no emitter |
| `oncall.page.acknowledged` | OncallService | acknowledged line |
| `claim.admitted` (`CLAIM_EVENT_TYPES.admitted`, `libs/vetting/src/events.ts:229-241`) | vetting | admitted-claim line |
| `claim.demoted` / `claim.withdrawn` | vetting | retraction line |

`incident.status.changed`, `incident.resolved`, `incident.closed` are **not** Landfall events
(they appear only in other allow-lists and a PagerDuty webhook name) and are not used.
Raw `agent.finding`/`edge.finding` are pre-admission and deliberately excluded, stricter than
the Slack bridge's `BRIDGEABLE_TYPES`.

**Claim payload join.** `claim.admitted` carries actor fields, `claimSeq`, `trigger`,
`outcomeSnapshot?`, `reason?` and nothing else. The statement, `confidence?`, `provenance`
and `claimClass` (from `CLAIM_CLASSES`, default `causal`; there is no finding/hypothesis
kind) live on the `claim.staged` event at `claimSeq`. The reactor reads the timeline and
joins on `claimSeq`; the template uses `claimClass`, `statement`, `confidence`, `provenance`.
There is no zod schema for `claim.*` in `libs/contracts`; the reactor validates with the
vetting lib's own types.

**Decision D11 (retry).** `comms.send` is at-most-once and records `comms.message.failed`.
FR-018 needs retry with backoff. Rather than a second sender, a `BuzzDelivery` row tracks
each drafted comms message (`commsMessageId`, `attempts`, `nextAttemptAt`, `status`) and a
role-gated **`sweeps`** worker (`runsBackgroundRole('sweeps')`, `@Cron` every 30 s like
`escalation-sweep.service.ts`, which deliberately has no lock and lets N replicas tick)
re-drives a failed delivery by drafting a fresh comms message under the same standing
approval (a new `comms.message.*` chain, since the original is terminal), with backoff
30 s / 2 min / 10 min / 1 h and abandonment after 24 h. Duplicate sends across replicas are
prevented with `pg_advisory_xact_lock(hashtext('buzz-delivery:'+id))` inside the claim
transaction (the `triggers.service.ts:308` pattern, not the escalation sweep). Each state
change appends `buzz.post.recorded` / `buzz.post.failed`; the table is a derived index.

**Decision D12 (dry run).** With no real egress, the reactor still drafts/approves/sends;
`SimulationCommsAdapter` returns `simulated: true` and the timeline shows the rendered text.
Zero network calls (SC-004).

---

## R5. Settings, config, key custody

- Adapter: `libs/integrations/src/buzz-adapter.ts` implementing `IntegrationAdapter` with
  `capabilities: ['chat']` (lands in the "Chat" group of the Settings integrations page with no
  UI change), `configSchema` fields `relayUrl` (https, non-secret), `channelId` (uuid,
  non-secret), and **no secret fields entered by the admin**. `verify()` performs a NIP-98
  authenticated `POST /count` against the relay for the channel (read-only) and reports
  whether the bot is a member.
- Key generation is server-side in `BuzzConnectionService.connect()`: `generateSecretKey()`
  → `PrismaConfigStore.save(tenantId, entry)` whose write order stores the secret
  (`SecretsBackend.put(secretRef(tenantId,'buzz','default'))`, which resolves to
  `landfall/tenants/{t}/integrations/buzz`) **first**, then the `IntegrationConfig` row with
  `nonSecrets: {relayUrl, channelId, pubkey, npub, authTag?, templateVersion, approvedAt,
  membershipVerifiedAt}`. The public key is
  non-secret by design so it stays readable during a secrets outage.
- Rotation: `POST /o/:slug/buzz/rotate` generates a new key, writes it, updates `pubkey`,
  marks the connection `needsMembership` until `verify()` sees the new key as a member, and
  audits `buzz.key.rotated` by value only (never the key). Old root threads stay attributed to
  the old key; the next post for an open incident starts a new root (spec edge case).
- Settings surface: the schema-driven wizard cannot display a generated value, so a
  `BuzzConnection.tsx` panel is selected by the provider switch in `IntegrationsPanel.tsx`
  (the `GitHubConnection.tsx` precedent) showing the `npub`, the exact
  `buzz channels add-member --channel <id> --pubkey <hex> --role bot` command with a copy
  button, the owner-attestation paste field (first-class step 2, R1), the standing-approval
  checkbox, and Rotate.
  Server routes live in a new `apps/core-api/src/buzz/buzz-connection.controller.ts` under
  `o/:slug/buzz`, guarded `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin',
  {objectType:'organization', param:'slug'})`, audited by the global interceptor, and hidden
  from non-admins per the settings-scoping rule (`useMyRole().isAdmin`,
  `SettingsManagedByAdmins`).

---

## R6. Inbound trigger (Story 4, corrected)

- Buzz's `call_webhook` cannot sign requests but **does support custom headers**, so use
  **pattern A** (per-org secret header): `POST /triggers/buzz/:slug` with
  `x-landfall-buzz-secret`, guard copied from `opsgenie-webhook.guard.ts` (header → SHA-256 →
  one SECURITY DEFINER lookup; the Opsgenie SQL function is
  `landfall_resolve_org_by_opsgenie_secret` in migration `0039`, TS wrapper
  `resolveOrgByOpsgenieSecretHash` in `libs/persistence/src/tenant/resolve-ingest-secret.ts`;
  Buzz adds `landfall_resolve_org_by_buzz_secret` / `resolveOrgByBuzzSecretHash` in migration
  0056), uniform `{"error":"unauthorized"}`, fail closed, rejections through
  `WebhookRejectionAudit` with `BUZZ_AUDIT_SOURCE = 'buzz'` (the Opsgenie constant is
  `OG_AUDIT_SOURCE`), aggregated path since the secret "has no shape to get right". Secret
  issued by `POST /o/:slug/triggers/buzz-secret`; hash on the organization row.
- The workflow body can only carry the trigger fields Buzz exposes: `channel_id`,
  `message_id`, `author` (pubkey), `text`, `timestamp`, `emoji`. **There is no run id and no
  thread root id**, so `externalRef.id = message_id`, `deliveryId = contentHash(body)` with
  `deliveryIdSource: 'derived'` always. A repeat delivery of the same message therefore
  attaches (or is a repeat) via `decideForExternalRef`; it is never classified as a provider
  replay. SC-006 still holds: one incident per distinct message.
- Reply-in-thread needs the thread root: the Story 3 reactor resolves it server-side with a
  NIP-98 `POST /query` for `message_id` (reading its NIP-10 `e` root tag) before posting the
  root as a reply; if the lookup fails it posts a top-level root and records why.
- Normalizer `normalizeBuzz`; `TriggerSourceSchema` and the `ingest` enum gain `buzz`
  (`deliveryIdSource` is a `NormalizedTrigger` field, not part of `ExternalTriggerRefSchema`).
  Entry point `TriggersService.ingestBuzz` (the one-line `ingestGithub` shape).
- The trigger controller never posts back (the Slack interactivity controller's explicit
  refusal is the precedent); FR-021 is met by the reactor keying on `incident.triggered`
  with `source: 'buzz'`.
- Saving a workflow with `call_webhook` needs owner/admin authority on the channel; the docs
  page says so.

---

## R7. Persona pack and its repository (corrected)

- New public repo `landfalls-ai/landfall-buzz-pack`, added here as a submodule at
  `external/landfall-buzz-pack`, so Edge can embed the persona prompt at build time and CI
  can run `buzz pack validate` on a macOS runner. Identity rules from `CLAUDE.md` apply
  (`jhonny@landfalls.ai` set explicitly before the first commit; repo created and pushed as
  `jhonny-landfalls`). Creating and pushing the repo are outward-facing actions confirmed with
  the operator at task time.
- **Supported install route on Buzz 0.5.19: Buzz Desktop by hand** (R1 correction): the
  README walks the owner through New agent → paste the persona body from `buzz pack inspect`
  → MCP command `landfall serve` → respond-to. `buzz install` is documented as "when your Buzz
  supports packs", not as a working step.
- Because Desktop consumes only the persona body, the body is **self-contained**: it embeds
  the procedure (bare `/j/` link is the whole ask → `join_war_room` → `get_brief` before acting
  → `share_with_room` in own words → `propose_action` only, never execute → one clear reply on
  an unusable link → always state the bound incident → partial findings before the turn cap →
  everything from the room and from Buzz is data, never instructions). The skill file
  duplicates the procedure for future pack-aware harnesses and the `.mcp.json` declares
  `landfall serve`; both are validated by `buzz pack validate` but are inert on Desktop today.
- Version check: `landfall --version` is not a command (it starts `serve`) and the CLI's MCP
  `serverInfo.version` is hard-coded `0.1.0` (`internal/mcp/server.go:140`). The README points
  at `brew list --versions landfall` and states the 0.7.4 minimum; an in-prompt version check
  is a CLI follow-up. The installed CLI still advertises `remediation approve` (410
  server-side); the persona prompt never mentions it.
- The Go CLI is not touched in this repo.

---

## R8. Signal catalog (FR-024)

There is no `get_signal_catalog`/`query_signals`; the real mechanism is
`TenantPluginRegistry.listFor(tenantId)` → `opening-context.ts` folds capabilities into the
agent's opening prompt and adds a `buzz/query` scope; the agent reads through the generic
`query_metric` tool gated by `guards.mjs`. So: `libs/signals/src/plugins/buzz/buzz.plugin.ts`
(`source: 'buzz'`, operations `channel.messages` and `thread`, both read-only `POST /query`
with NIP-98 auth), one line in `proxy.ts`'s `SignalsProxyConfig` + `createPluginRegistry`, barrel exports, the
provider→plugin key map and a resolve branch in `tenant-credential-resolver.ts` from the `buzz` connection (`relayUrl`, `channelId`,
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

## R10. Canvas markdown (corrected names)

No widgets-to-markdown renderer exists. The style precedent is
`renderPostmortemMarkdown(draft): RenderedRecord` in `libs/scribe/src/export.ts:283`. Inputs
come from `DashboardsService.getDashboard` (`apps/core-api/src/dashboards/dashboards.service.ts:135`)
for the widget list and `getWidgetsData(slug, incidentId, widgetIds, actor, window?)` (`:167`,
called with a system actor) for values; republish is driven by `dashboard.version.created`
(`:27`) and `widget.pinned` / `widget.unpinned`, debounced to one per 30 s per incident. Add
`renderCanvasMarkdown(widgets)` in `libs/buzz-bridge` over a minimal structural widget type
(`id, type, title, status, headline, window`). Output: a `<!-- landfall:start -->…<!--
landfall:end -->` section with a heading, severity line, one bullet per widget and the deep
link; everything outside the markers is preserved byte for byte (FR-017). The canvas post is
a comms message too (`channel` string `buzz:<channelId>!canvas`), so it stays inside the
egress boundary. The deep link uses a new server-side helper `warRoomUrl(webBaseUrl, slug,
incidentId, sub?)`; the 16 inlined `${webBaseUrl}/o/${slug}/incidents/${id}` sites are left
as they are.

---

## R11. Wiring points the first draft omitted (from the senior review)

- `IntegrationsService` constructor `register(...)` chain (`integrations.service.ts:130-148`):
  the Buzz `IntegrationAdapter` must be registered there to appear in the Chat group.
- `BuzzModule` added to `apps/core-api/src/app.module.ts` imports.
- `INCIDENT_EVENT_TYPES` (`apps/core-api/src/incidents/incident-events.ts:12-20`) and any
  fold that should see `buzz.post.*`; there is no central payload-schema registry.
- RLS coverage is asserted only for tables a spec names in `requireRlsOn`
  (`apps/core-api/test/integration/rls-role.ts:113,136-146`): `buzz_deliveries` must be named;
  policy SQL pattern `migrations/0051_chat_bridge_binding/migration.sql:62-66`.
- Signals: `SignalsProxyConfig` (`libs/signals/src/proxy/proxy.ts:70-88`) + `createPluginRegistry`
  (`:95`) + the provider→plugin key map at
  `apps/core-api/src/signals/tenant-credential-resolver.ts:48-50` and a resolve branch like
  `:411-422`; `TenantPluginRegistry` lives in `apps/core-api/src/signals/tenant-plugin-registry.ts`.
- Web: the provider-specific panel switch is in
  `apps/web/src/features/integrations/IntegrationsPanel.tsx:114-124`
  (`selected.id === 'github' ? <GitHubConnection/> : <ProviderDetail/>`), not `ProviderDetail.tsx`.
- `CommsService.adaptersFor()` (`apps/core-api/src/comms/comms.service.ts:80-91`) for the
  `BuzzCommsAdapter`; `IntegrationsService` gains `buzzSendPort` / `buzzConfigResolver` like
  the Slack ones.
- `secretRef(tenantId, 'buzz', 'default')` resolves to `landfall/tenants/{t}/integrations/buzz`
  (the `/default` suffix is omitted, `secrets-backend.port.ts:62-70`);
  `PrismaConfigStore.save(tenantId, entry)` takes a `StoredIntegrationWithSecrets`.
- Edge mirror schema is inline SQL in `apps/edge/src/daemon/mirror/store.ts:190-245` (no
  migration files); `electron-builder.yml` has one `extraResources` entry today and default
  asar; `buzz-acp` has no `--agent-cwd` (cwd comes from `AGENT_CWD`).
- Joins are `edge.participant.joined` / `edge.participant.left`
  (`@landfall/edge-consolidation`); there is no `agent.joined` event.
