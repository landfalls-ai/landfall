# Edge Agent Integration Architecture

> **Status:** Architecture proposal
> **Date:** 2026-07-22
> **Product:** Landfall
> **Scope:** Let each war-room member investigate with a preferred local agent, publish useful
> local work into the shared incident, and receive new context discovered by other participants.
>
> **Implementation note (feature 050, 2026-08-03):** the `landfall` CLI/Edge Bridge described
> below shipped (features 012/021/024/025/049) as `libs/edge-bridge` in this monorepo, then moved
> to its own public repo, [`landfalls-ai/landfall-cli`](https://github.com/landfalls-ai/landfall-cli)
> — installable via `brew install landfalls-ai/landfall/landfall` — so it can be distributed to
> people who were never going to have access to this private monorepo. See
> `specs/050-extract-cli-homebrew/` for why and how.
>
> **Second implementation note (2026-08-31, feature `20260831-105509-landfall-edge`, T210): the CLI
> is written in Go, and has been since `5ac3f55`.** The TypeScript/Node implementation this
> document was written against was **deleted** in `5e698b4` (`specs/20260822-golang-cli-rewrite/`).
> That matters to a reader of this file rather than being trivia, because several claims below were
> reasoned from Node's runtime and do not transfer: see the Node/`SO_PEERCRED` correction and the
> Windows named-pipe correction in §6.1.1. It also matters to anyone planning work on top of the
> CLI — Landfall Edge's own Minimum tier (spec A1, FR-032) is *"the existing `landfall` CLI's
> current stdio-MCP tool server, unmodified"*, and "unmodified" is a claim about a **Go** binary in
> a **separate repo**, not about editable source in this one. `research.md` R9's first-draft reuse
> list assumed otherwise and had to be corrected. **Verify against the running binary or the
> submodule at its pinned commit, never against this document's prose.**

## 1. Executive summary

Landfall should support local coding agents such as Claude Code, Codex, and Cursor as first-class
incident participants through a small local process called the **Landfall Edge Bridge**.

The bridge exposes an incident-scoped MCP server to the local agent and maintains an outbound,
authenticated connection to Landfall. It gives the agent access to the current incident brief,
timeline, shared findings, and credential-proxied telemetry without giving it production
credentials. In the other direction, it publishes sanitized activity, structured findings,
evidence, hypotheses, and investigation summaries into the same immutable timeline used by the
SaaS war room.

The recommended communication model is hybrid:

- Push room events from Landfall to the local bridge in real time.
- Let agents pull context from the bridge through MCP using durable cursors.
- Push local findings and evidence from the bridge to Landfall.
- Recover either direction after a disconnect by replaying from the last acknowledged sequence.

MCP is the portable compatibility layer. Vendor-specific hooks may improve automatic activity
capture and context refresh, but the core product must not depend on them. Landfall can guarantee that
new context reaches the bridge and is never lost; it cannot guarantee that every agent host will
inject an unsolicited update into an active model turn.

The incident event stream remains the source of truth. An indexed, incident-scoped knowledge base
should be a derived projection for search and retrieval. Obsidian can serve two useful roles: a
company or organization second brain that Landfall reads through a permission-aware connector, and a
generated per-room mirror for human navigation. Neither role replaces the canonical incident
event stream.

## 2. Product goal

Any authenticated war-room member should be able to:

1. Join an incident from a terminal using a link, incident ID, or one-time ticket.
2. Connect a preferred MCP-capable local agent.
3. Give that agent the current shared incident context.
4. Investigate using local repository and development-environment access.
5. Publish useful findings, evidence, hypotheses, and proposed fixes to the SaaS room.
6. See new context discovered by central agents or other team members.
7. Resume without losing updates after sleep, network interruption, or agent restart.
8. Retain human control over what local data leaves the machine.

The feature should make local and centralized investigation complementary:

- The central Landfall crew has incident-wide telemetry, infrastructure, topology, and collaboration
  context.
- Local agents have repository, build, test, reproduction, bisect, and draft-fix context.
- Both meet through structured events, findings, evidence, and shared incident state.

## 3. Non-goals

The first release should not:

- Capture or request hidden model chain-of-thought.
- Upload an entire repository or arbitrary local files by default.
- Stream raw terminal output without redaction and an explicit policy.
- Give local agents production credentials.
- Let a local agent execute production mutations without the room approval workflow.
- Depend on one model vendor's private protocol or lifecycle hooks.
- Treat an Obsidian vault or vector database as the incident source of truth.
- Guarantee automatic mid-turn context injection in every supported agent host.

## 4. Existing Landfall foundations

The repository already provides most of the server-side foundation:

- An append-only, event-sourced incident timeline with optimistic concurrency.
- Human, system, and agent actor attribution in shared event contracts.
- Cross-instance Socket.IO fan-out through Redis.
- Snapshot subscription and sequence-based replay after reconnect.
- Tenant-scoped authentication, authorization, and Postgres row-level security.
- Read-only, credential-proxied signal plugins for incident telemetry.
- Immutable audit records and an outbox-backed event bus.
- A planned dynamic dashboard engine that local agents can drive later.

The following pieces do not yet exist:

- The `landfall` CLI and Landfall Edge Bridge.
- Incident-scoped edge-agent credentials.
- The MCP tools and resources described here.
- Participant presence and local investigation lifecycle records.
- A structured sub-investigation model.
- Local and server-side redaction policies.
- An incident knowledge projection and retrieval API.
- Agent-specific optional adapters for Claude Code, Codex, and other clients.

## 5. Alternatives considered

### 5.1 Local MCP edge bridge

A local process exposes MCP over stdio to the agent and connects to Landfall over HTTPS and WebSocket.

**Advantages**

- Agent-neutral and compatible with the direction of Claude Code, Codex, and other tools.
- Keeps repositories, commands, and development credentials on the engineer's machine.
- Requires only outbound network connectivity.
- Centralizes authentication, buffering, redaction, and cursor management.
- Separates the MCP protocol presented locally from Landfall's public API evolution.

**Disadvantages**

- MCP does not guarantee that every host will automatically inject update notifications into the
  current model context.
- Generic MCP calls do not expose every internal agent action or private transcript.

**Decision:** Use as the core architecture.

### 5.2 Direct remote MCP server

Each local agent connects directly to a hosted Landfall MCP endpoint.

**Advantages**

- No local daemon lifecycle.
- Fewer components for simple read and write tools.

**Disadvantages**

- Authentication and token storage move into each agent configuration.
- Offline buffering and reconnect behavior become client-dependent.
- Local redaction cannot be guaranteed before data leaves the machine.
- Vendor clients differ in remote MCP transport and OAuth support.
- Harder to add local-only context, policy, or approval prompts.

**Decision:** Offer later as a reduced-capability mode, not the primary integration.

#### 5.2.1 Implemented — the hosted manager connector (feature 042, superseding 030)

The reduced-capability remote mode above is implemented for **assistant clients that cannot run a
local process**: Claude mobile, **Claude desktop**, and ChatGPT mobile. It is a **hosted, read-only
lens** — deliberately not a control surface — and its hero is a **manager**, not an on-call engineer.

> **Claude desktop uses THIS connector, not the local `landfall` CLI bridge.** A manager on a desktop
> is the same person as a manager on a phone and should not have to install a command-line tool or a
> runtime. The stdio Edge Bridge (feature 012) is unchanged and remains the **engineer's**
> write-capable laptop path. One connector, three clients, one code path to keep correct.

- **Endpoints (per tenant, and per incident):** `https://<host>/o/<slug>/mcp` — the MCP **Streamable
  HTTP** transport — and `https://<host>/o/<slug>/i/<number>/mcp` for a connection pinned to one
  incident, which is refused for every other incident in the same organization.

- **Auth — Landfall is its OWN OAuth 2.1 authorization server.** This is the load-bearing change from
  feature 030, which advertised a **Keycloak realm** as the authorization server: `dev` is deployed
  without Keycloak (035), and after feature 043 Keycloak is the identity provider for **Landfall's
  own personnel only**, so a Keycloak-fronted flow has no customer it can serve. Discovery now names
  Landfall itself — RFC 9728 protected-resource metadata at
  `/.well-known/oauth-protected-resource/o/<slug>/mcp` and RFC 8414 authorization-server metadata at
  `/.well-known/oauth-authorization-server`. The protocol machinery is **adopted** from
  `@modelcontextprotocol/sdk`'s authorization server (Principle I); Landfall implements two adapter
  interfaces and one consent screen.

  **`authorize()` authenticates nobody.** It redirects the manager into the existing web
  application, which signs them in with whatever method their organization already uses. The
  connector therefore inherits native email+password today (037) and a tenant's own OIDC provider
  when one is configured (043), without a line of connector code changing.

- **Registration (RFC 7591)** is open but pinned: public client, PKCE-S256, authorization-code +
  refresh only, and a redirect rule that follows RFC 8252 §7.3 — **`http` loopback is allowed**
  (`127.0.0.1`, `[::1]`, `localhost`, any port), every other unencrypted host is refused, and custom
  schemes must look like reverse-DNS application identifiers. Feature 030 refused *all* http
  including loopback, which is how a desktop client receives its authorization response, and then
  accepted *any* other scheme, including `javascript:`. Registration is independently disableable,
  capped, expiring and rate-limited. **A registered client grants nothing** — access requires a human
  to sign in and consent on a Landfall screen that shows the app's self-declared name as *unverified*.

- **The credential is a different family from a session** — distinct signing key
  (`MCP_TOKEN_SECRET`), distinct issuer and audience (`landfall-mcp`), 30-minute TTL, pinned to one
  organization and one resource URL, carrying only the approved scopes, and **refused by every other
  interface in the platform**. Without that, one consent tap on a self-registered third-party
  application would yield a full API session on a public endpoint.

- **Six READ-ONLY capabilities plus one scoped write.** `list_incidents`, `get_incident_status`,
  `get_investigation_summary`, `read_shared_context` (all four kept from 030, read-only character
  unchanged), plus `get_manager_brief` and `list_open_decisions`. `acknowledge_incident` is the one
  write: it requires a scope the human ticked explicitly, is members-only, is rate-limited, appends a
  single attributed timeline event, and changes **no** incident state. Every write/presence tool of
  the local bridge — the agent-facing `share_with_room`, `upload_artifact`, `propose_action`,
  `join_war_room`, and the tools the background worker now speaks on the agent's behalf
  (`post_finding`, `note`, `post_widget`, `record_activity`, the vetting four) — is refused **by
  name**, before any reader is touched.

- **Incidents are named `{organization} {number}`** (feature 031) in both directions. No raw
  identifier is accepted as a reference or emitted anywhere, asserted structurally: every serialized
  result is checked for UUID-shaped and token-shaped strings before it leaves.

- **The manager brief is a deterministic projection — no language model runs in the connector.** It
  is assembled field by field from an allow-list of named projections with fixed sentence templates,
  so identical recorded state yields byte-identical output. Every element is classed `established` /
  `working-theory` / excluded; quarantined content (029) is filtered *before* classification;
  and when 034's corroboration gate is **off — its shipped default** — nothing claim-shaped is
  established and the brief says so, because disabling a safety mechanism must make it more cautious,
  not less.

- **Enforcement (one in-process point, core-api `McpGatewayModule`):** verify the connector token →
  check its `resource` against the endpoint actually addressed → re-read the grant (this is what
  makes revocation effective in seconds) → cross-check the path's organization against the grant's
  tenant → re-read **active membership** under `withTenant` with an explicit tenant filter → throttle
  per identity → check scope per capability. Every refusal is byte-identical, so the endpoint is not
  an organization-enumeration oracle. Config-gated and default-OFF (`MCP_GATEWAY_ENABLED`), which is
  also the documented emergency stop.

### 5.3 Vendor-specific plugins and hooks

Build dedicated Claude Code, Codex, Cursor, or IDE integrations that observe tool lifecycle events.

**Advantages**

- Richer command, file, tool-call, and task-boundary activity.
- Better opportunities to prompt an agent to refresh context.
- More native setup and user experience.

**Disadvantages**

- Separate implementation and maintenance per vendor.
- Hook semantics and payloads change over time.
- Some agents expose less lifecycle information than others.
- A deep integration can accidentally collect sensitive local data.

**Decision:** Build optional adapters over the edge bridge after the portable MCP path works.

> **Status: implemented for Claude Code (2026-08-31, feature `20260831-105509-landfall-edge`).**
> This is Landfall Edge's **Default tier** — a real `PostToolUse` hook written into the harness's
> own configuration, feeding Edge's capture pipeline:
> `apps/edge/src/daemon/harness/install-hooks.ts` (the registration; journaled, idempotent,
> appends rather than replaces) and `apps/edge/src/daemon/capture/hook-bridge.ts` (the short-lived
> process the harness executes, which forwards the payload to the daemon and interprets nothing).
> The "separate implementation and maintenance per vendor" disadvantage above is why it ships for
> **one** host: `apps/edge/src/daemon/capture/hooks/` carries adapters for Claude Code, Codex and
> Cursor, but only Claude Code's config has been round-tripped against a live install, so `attach`
> refuses the other two **by name** rather than silently no-opping.

### 5.4 CLI-only explicit publication

Users manually run commands such as `landfall finding` or pipe selected output into the CLI.

**Advantages**

- Simple, transparent, and privacy-preserving.
- Useful even when an agent does not support MCP.

**Disadvantages**

- Context sharing depends on user discipline.
- The agent does not naturally consume room updates.
- Investigation trails become incomplete.

**Decision:** Include as a fallback and manual-control surface, not as the only workflow.

### 5.5 Hosted or remote coding agents

Run all incident agents in Landfall-controlled infrastructure with checked-out repositories.

**Advantages**

- Full orchestration, consistent telemetry, and easier event capture.
- Centralized lifecycle and policy management.

**Disadvantages**

- Requires source access, build environments, secrets, and customer trust.
- Does not satisfy the requirement to use an engineer's existing local agent and environment.
- Increases isolation, cost, and supply-chain risk substantially.

**Decision:** Possible future enterprise mode, not a substitute for local participation.

### 5.6 Filesystem, shell, or network instrumentation

Instrument the operating system to observe all local commands and files.

**Advantages**

- Broad visibility independent of agent cooperation.

**Disadvantages**

- Intrusive, noisy, difficult to interpret, and dangerous for privacy.
- Captures unrelated work and sensitive values.
- Creates endpoint-security and platform-maintenance burdens.

**Decision:** Reject.

### 5.7 Dedicated Obsidian vault per incident

Represent room context as Markdown files in an incident-specific vault.

**Advantages**

- Portable, inspectable, and friendly to human editing.
- Works well for summaries, decisions, and post-incident review.

**Disadvantages**

- Weak transactional concurrency and event ordering.
- Poor fit for tenant ACL enforcement, immutable audit, and fine-grained provenance.
- File synchronization conflicts can corrupt shared state.
- Does not naturally support realtime event replay or structured approval workflows.

**Decision:** Use only as a generated mirror or export.

### 5.8 Indexed incident knowledge base

Project durable room events and artifacts into full-text and semantic indexes.

**Advantages**

- Strong search, retrieval, deduplication, and historical incident comparison.
- Natural basis for rolling context briefs and agent retrieval.

**Disadvantages**

- Requires permission-aware indexing and retrieval.
- Summaries can become stale or lose provenance if treated as authoritative.

**Decision:** Build as a projection of the event stream, never as the source of truth.

## 6. Recommended architecture

```mermaid
flowchart LR
    Agent[Claude Code / Codex / Other Agent]
    CLI[landfall CLI]
    Bridge[Landfall Edge Bridge]
    API[Landfall Edge API]
    Realtime[Incident Realtime Gateway]
    Timeline[Event-Sourced Timeline]
    Signals[Credential-Proxied Signals]
    Knowledge[Incident Knowledge Projection]
    Dashboard[Dashboard Engine]

    Agent <-->|stdio MCP| Bridge
    CLI --> Bridge
    Bridge <-->|HTTPS commands| API
    Bridge <-->|Outbound WebSocket| Realtime
    API --> Timeline
    Realtime --> Timeline
    API --> Signals
    API --> Knowledge
    API -. later .-> Dashboard
```

### 6.1 Local components

The `landfall` executable should provide both user-facing commands and a long-running bridge:

```text
landfall join <incident-link-or-ticket>
landfall status
landfall watch
landfall say "message"
landfall finding [--file path | --stdin]
landfall serve
landfall leave
```

> **What actually shipped (2026-08-31, T210).** The list above is the 2026-07-22 *proposal* and is
> left as written. The Go CLI at submodule pin `6d8c3ba` registers: `login`, `logout`, `instance`,
> `serve`, `join`, `note`, `leave`, `install`, `uninstall`, `hooks`, `status`, `connect`,
> `remediation` (`internal/cli/root.go:207-222`). `watch`, `say` and `finding` were never built
> under those names — `note` covers the message/finding path and the room is watched through the
> MCP session rather than a terminal command. Anything planning against "the existing CLI,
> unmodified" (spec A1/FR-032) must read that file at the pinned commit, not this list.

`landfall serve` should:

- Start a local MCP server over stdio for the configured agent.
- Open an outbound realtime connection to the incident.
- Keep a small encrypted local cache and durable cursor.
- Apply local redaction and publication policy.
- Queue permitted outbound events while offline.
- Expose local notifications to the terminal or editor.
- Register heartbeats and participant presence.

The bridge should not listen on a public network interface. Stdio is the default MCP transport;
an optional loopback-only transport may be added for clients that require it.

#### 6.1.1 Local IPC: the hook query socket

**Status: decided 2026-08-04 (issue #225), not yet implemented.** Lifecycle hooks (`Stop`,
`FileChanged`, `PreToolUse`) run as short-lived processes spawned by the agent harness. They
cannot reach the serve process's in-memory `cursor` and `pending[]`, which is what blocked
issues #225 and #227. The decision is a **Unix domain socket**, chosen over a shared state file
because it is the only option that yields exact per-session cursors — under a state file,
"what has this session consumed?" is a snapshot race between processes.

> **Still unimplemented, and not to be confused with the thing that now exists (2026-08-31,
> feature `20260831-105509-landfall-edge`).** Landfall Edge ships a hook mechanism that runs the
> **opposite direction**: `harness/install-hooks.ts` registers a `PostToolUse` hook and
> `capture/hook-bridge.ts` pushes that tool call *into* Edge's daemon over the panel socket. It
> reads nothing, has no cursor, and its verb set is one write (`hookEvent`). The socket described
> here is the *pull* side — a hook asking the CLI's `serve` process "what has this session not
> yet seen?" — and nothing has built it. Neither substitutes for the other, and Edge's bridge does
> not close issues #225/#227.

The listener belongs to `landfall serve` itself. **No separate daemon process is introduced by
this socket**, so for the CLI there is nothing to supervise, no PID file, and no start/stop
command.

> **Correction (2026-08-31, feature `20260831-105509-landfall-edge`, T209).** This paragraph used
> to read *"No separate daemon process is introduced… nothing to supervise, no PID file, and no
> start/stop command"* as a property of the **product**, and that is no longer true. Landfall Edge
> (FR-042) ships a long-lived desktop daemon that starts on user login, so the platform now has
> exactly the thing this sentence said it did not. The claim is narrowed above to what it can still
> support — a statement about the CLI's hook socket, which genuinely introduces no process — rather
> than deleted, because the socket-vs-state-file reasoning around it is unaffected.
>
> **This reverses a decision recorded twice** (here, and again at
> `specs/20260822-092836-warroom-background-bridge/research.md:76-96`), and the reversal is cheap
> for one reason: **launchd is the supervisor.** The PID files, start/stop commands and hand-rolled
> supervision the earlier decision was avoiding are precisely what a user-level `LaunchAgent`
> removes — the daemon is declared, not managed, and `launchd` owns restart, login-start and
> teardown. What was rejected was *building* a supervisor; what shipped is *declaring* to one that
> already exists on every macOS machine. The two are not the same decision, which is why the
> earlier one was correct when it was made and is superseded rather than wrong.
>
> The two lifecycles remain separate: `landfall serve` is still spawned by the harness per
> workspace and still supervises nothing, and Edge's daemon does not manage it (FR-040/SC-012 —
> quitting Edge must leave the CLI working).

```text
$XDG_RUNTIME_DIR/landfall/<sha256(realpath(cwd))[0..16]>/<pid>.sock
```

- **Keyed on the workspace directory.** The harness runs hooks with `cwd` set to the workspace
  and starts the MCP server there too, so cwd pairs them without threading a session id.
  Fall back to `~/.local/state/landfall/run/` where `XDG_RUNTIME_DIR` is unset (macOS).
  **Correction (2026-08-31, T210):** this bullet used to add *"Windows uses a named pipe
  (`\\.\pipe\landfall-<hash>`) through the same API"* — true of Node's `net` module, which is what
  made it cheap enough to assert. Go has no such single API, and the rewrite put Windows named
  pipes **explicitly out of scope** (`specs/20260822-golang-cli-rewrite/` FR-012); `socket.go`'s
  header says so, and there is no `win32` branch in the shipped code. Windows has no hook socket
  today.
- **One socket per serve process.** Two agent windows on one repository are two sessions with
  two cursors. A hook queries every socket in the directory and unions the results, which
  over-reports (a sibling session's context may be shown) and never under-reports.
- **Three verbs, request/response, no subscriptions**: `status`, `peek` (non-destructive), and
  `consume` (advances the cursor). A hook lives for milliseconds; a subscription would
  reintroduce the lifecycle this design avoids.

The verb set is the security boundary. There is deliberately **no verb that writes to the room,
posts a finding, or returns the session token** — `peek` discloses incident context the caller
already has through their own MCP session, and `consume` moves a cursor. The socket must never
become a second way to act in the war room.

Access control is the directory's `0700` mode (socket `0600`). It must be enforced on the
**directory**, because some BSD-derived kernels — macOS included — historically ignore
permission bits on the socket file itself. The filesystem mode is the whole enforcement story:
the connecting process's uid is **not** verified in-process.

> **Correction (2026-08-31, T210).** This paragraph used to justify that with *"Node exposes no
> `SO_PEERCRED`"*, which was true of the deleted Node implementation and is not a reason that
> survives the Go rewrite — Go can read peer credentials (`unix.GetsockoptUcred` on Linux,
> `unix.GetsockoptXucred`/`getpeereid` on Darwin). So the enforcement story is unchanged but the
> **reason** is: not verifying the peer uid is now a **choice**, not a language limit. It is the
> right choice here — the socket lives inside a `0700` directory under the user's own runtime dir,
> so a peer that can reach it is already running as that user and a uid check would re-assert what
> the directory mode already guarantees. Recorded rather than silently repaired, because "we could
> not" and "we decided not to" are different claims and only one of them is worth revisiting.

This narrows, but does not break, the "stdio only" guarantee stated above and in the
`landfall-cli` README: there is still **no network listener**, no port, and nothing routable
from another host. The guarantee is restated in both places as a claim about network exposure
rather than about listening in general, so that it stays true rather than technically true.

### 6.2 SaaS components

Add an edge-agent module to `core-api` or a separately deployed edge gateway when scale requires
it. The initial module should own:

- Ticket exchange and edge-session lifecycle.
- Incident-scoped authorization and capabilities.
- Agent registration, presence, and heartbeat processing.
- Stable agent share-link resolution and instruction-block generation.
- MCP-facing API operations used by the local bridge.
- Structured finding and evidence validation.
- Realtime publication and replay.
- Rate, size, and retention limits.
- Audit records for every edge invocation.

The existing incident service remains the only writer to the canonical timeline. The edge module
must call the incident append path rather than creating a parallel event store.

## 7. Joining and identity

### 7.1 Join flow

1. A user runs `landfall join <link-or-ticket>`.
2. The CLI opens browser-based PKCE authentication or starts device authorization.
3. Landfall verifies the human identity and tenant membership.
4. A one-time ticket is exchanged for a short-lived incident-scoped edge session.
5. The bridge registers an `agentInstance` beneath the human participant.
6. Landfall returns the incident snapshot, latest sequence, granted capabilities, and room policy.
7. The bridge subscribes to events after that sequence.

A ticket must be single-use, short-lived, bound to the target tenant and incident, and useless
without successful human authentication unless an explicit guest policy says otherwise.

### 7.2 Agent share link

Every war room exposes a **Share with agent** action. It produces a short, opaque, single-use
HTTPS link — as shipped, `<code>` is a server-side-resolved lookup key, not a self-describing
locator, so the URL a human copies carries no incident data, no ticket, and no instructions in
its own text:

```text
https://landfall.app/j/aB3xK9pQ
```

That bare link IS the whole ask — no instruction block is copied alongside it. What used to be a
prose-plus-URL block is now resolved server-side instead: an agent with the `landfall` MCP server
already configured gets "recognize and act on a `/j/<code>` link" from the server's own
`initialize` connect instructions and the `join_war_room` tool description, not from per-link
text. A cold start (no MCP configured yet, or a human fetching the link outside any agent) still
gets a bootstrap: `GET` on the link itself returns a minimal landing page in a browser, or
plain-text setup instructions to a non-browser/`Accept: text/plain` fetch — resolved on demand
from the code, never baked into the link.

Possessing the link never grants incident access on its own: redeeming it (`POST
/j/<code>/redeem`) authenticates the user, verifies active incident membership and capabilities,
and only then issues a short-lived edge session — the same guarantee the longer, self-describing
predecessor link made, just without spelling out slug/incident/ticket in the URL text itself.

If the Landfall MCP bridge is already configured, the agent calls:

```text
join_war_room(shareUrl)
```

immediately on seeing the link, with no other prompting required. Because joining opens a
standing, potentially long-running investigation rather than a quick question, the connect
instructions also tell the agent to prefer spawning an independent background subagent to hold
the room end-to-end when its environment supports one, so joining does not consume the
main/interactive session the human was already talking to (see §7.2.1 and the shipped tool
surface below). If the bridge is configured but the user is signed out, it opens browser
authentication and continues after the callback. If it is not installed, opening the HTTPS link
displays a short setup flow and then resumes the same join request; the user should not need to
copy the link again.

### 7.2.1 MCP detection and first-use bootstrap

The prompt can check whether `join_war_room` appears in the agent's available MCP tools. It cannot
silently grant itself permission to install software or modify the host's configuration. The
portable bootstrap therefore has two branches:

```mermaid
flowchart TD
  Prompt[Agent receives Landfall instruction block]
  Check{join_war_room available?}
  Join[Call join_war_room]
  Web[Open trusted Landfall HTTPS share URL]
  Detect[Detect helper and supported local agents]
  Consent[User approves install or configuration repair]
  Configure[Helper configures Landfall MCP idempotently]
  Relaunch[Launch fresh connected agent session]
  Resume[Resume original war-room join]

  Prompt --> Check
  Check -->|yes| Join
  Check -->|no| Web
  Web --> Detect
  Detect --> Consent
  Consent --> Configure
  Configure --> Relaunch
  Relaunch --> Resume
  Join --> Resume
```

The trusted join page should first attempt the registered `landfall://` protocol. If the Landfall helper
responds, it checks the preferred agent immediately. If no helper responds, the page offers the
signed installer for the user's operating system. Browser protocol detection is not perfectly
reliable, so the page must also provide explicit **Open Landfall** and **Install Landfall** controls rather
than claiming with certainty that the helper is absent.

The helper performs an idempotent compatibility check:

1. Detect supported agent executables and versions.
2. Inspect only the known MCP configuration locations for the selected agent.
3. Verify that the Landfall server entry points to the signed installed helper.
4. Start an MCP handshake and confirm required tools such as `join_war_room` are advertised.
5. Add or repair only the Landfall-owned configuration entry after user approval.
6. Preserve unrelated MCP servers and create a backup before changing configuration.
7. Launch a fresh agent session when the host cannot reload MCP servers dynamically.
8. Pass the pending share URL to that session and resume the join automatically.

Installation should be automatic **after one explicit OS/user approval**, not silent. Packages
must be signed and notarized where supported, distributed through the trusted Landfall domain and
standard package channels, and verified before execution. The copied prompt must never contain a
shell pipe, embedded token, temporary download URL, or instruction to disable platform security.

For organization-managed devices, administrators can preinstall the helper and MCP configuration
through MDM or developer bootstrap tooling. In that mode, the pasted prompt takes the fast branch
on first use and team members see only authentication when their existing session has expired.

The instruction block must be generated from a fixed Landfall template. Incident titles, messages,
and other user-controlled text must not be inserted into executable instructions, preventing a
room title or message from becoming prompt injection in the copied block.

After authorization, Landfall returns a versioned **investigation context manifest** rather than
embedding knowledge in the share URL:

```json
{
  "incidentId": "incident-id",
  "latestSequence": 184,
  "briefVersion": "brief-v12",
  "knowledgeScope": {
    "incidentTimeline": true,
    "incidentIndex": true,
    "organizationKnowledge": ["approved-runbooks", "service-architecture"]
  },
  "capabilities": ["incident:read", "finding:write", "signal:read"],
  "roomPolicyVersion": "policy-v4"
}
```

The bridge then reads the current brief and retrieves related knowledge through Landfall. This keeps
the copied link small and durable while the attached context stays live. It also ensures that
organization Obsidian results, previous incidents, and restricted evidence are filtered using the
joining member's current permissions at retrieval time.

The share link may be disabled at the incident level, and every resolve, authorization denial,
ticket issuance, and agent join is audited. Disabling agent sharing prevents new edge sessions but
does not replace membership revocation for sessions that are already active.

### 7.3 Actor model

Every local agent action must retain both identities:

- `humanActorId`: the accountable war-room member.
- `agentInstanceId`: the particular local agent session.

An instance should also record agent kind and version, bridge version, device name or pseudonym,
capability set, creation time, last heartbeat, and revocation time. The human remains accountable;
the agent identity supplies provenance.

### 7.4 Capability model

Issue a default-deny capability set such as:

```text
incident:read
timeline:read
message:write
finding:write
evidence:write
signal:read
dashboard:personal:write
action:propose
```

Do not grant production mutation capabilities to an edge session. A local agent may propose a
change, but execution must pass through Landfall's human approval workflow.

## 8. Push, pull, and synchronization

### 8.1 Landfall to bridge

Push over the existing realtime channel:

- New findings and evidence.
- Hypothesis changes.
- Human and central-agent messages selected by room policy.
- Severity, ownership, and incident-state changes.
- Requests directed to a participant or local agent.
- Context-brief version changes.
- Action proposal and approval-state changes.

Each event carries the canonical incident sequence. The bridge persists the last sequence it has
processed and acknowledged.

### 8.2 Bridge to local agent

MCP resource subscriptions can notify a compatible host that a resource changed, but the host
controls whether it reads that resource or adds it to model context. Therefore, expose both
resources and tools:

```text
landfall://incident/current
landfall://incident/timeline
landfall://incident/brief
landfall://incident/updates/{cursor}
landfall://incident/investigations
```

```text
get_incident()
join_war_room(shareUrl)
get_brief()
get_updates(afterCursor, limit)
read_timeline(afterSeq, types, actors, limit)
search_context(query, filters)
acknowledge_context(throughSeq)
```

Agent instructions should require `get_updates` at task boundaries, before publishing a finding,
and before giving a final conclusion. Vendor adapters may invoke or suggest refresh more often.

### 8.3 Bridge to Landfall

Publish structured records over HTTPS commands. Landfall appends accepted records to the timeline and
fans them out to all room subscribers.

Every command needs an idempotency key. The bridge retains pending commands until acknowledged so
that a retry cannot duplicate a finding after a disconnect.

### 8.4 Reconnect

On reconnect:

1. Authenticate or refresh the edge session.
2. Join the realtime room before replay to avoid a replay/live gap.
3. Request all events after the last committed sequence.
4. Deduplicate by event ID and sequence.
5. Flush queued outbound commands using their idempotency keys.
6. Mark the participant active and update the context resource.

## 9. MCP contract

### 9.1 Read tools

- `get_incident`: metadata, severity, status, participants, and current sequence.
- `get_brief`: compact known/suspected/disproved/tried/next summary with source references.
- `get_updates`: new structured events after a durable cursor.
- `read_timeline`: filtered canonical event history.
- `search_context`: permission-filtered keyword and semantic retrieval.
- `get_signal_catalog`: available read-only telemetry sources and operations.
- `query_signals`: invoke a permitted credential-proxied signal operation.
- `get_investigation`: read a participant sub-investigation and its published records.

### 9.2 Publication tools

- `post_message`: post a concise attributed room message.
- `post_activity`: publish sanitized, coarse progress when policy allows it.
- `post_finding`: publish a structured conclusion with confidence and source references.
- `attach_evidence`: publish selected command output, test results, patches, or artifact references.
- `propose_hypothesis`: create or update a testable hypothesis.
- `reject_hypothesis`: record why evidence disproved a hypothesis.
- `update_investigation_summary`: publish the local thread's current summary.
- `complete_investigation`: close the thread with result and recommended next step.
- `propose_action`: create an action proposal; never execute it.
- `upload_artifact`: share a locally-created file (HTML report, chart image, PDF, CSV/text) into the
  war room — client-side size/type pre-check, then base64 to core-api, which appends `artifact.shared`
  and stores the bytes in the S3-compatible object store (feature 025). Collaboration content only; an
  artifact is never an execution channel and renders in a locked-down sandboxed iframe. See the
  "Shared artifacts (feature 025)" section below for the full contract.

### 9.3 Later dashboard tools

- `list_dashboards`
- `get_dashboard`
- `upsert_personal_dashboard`
- `resolve_widget_data`
- `propose_dashboard_promotion`
- `mutate_canvas`

These should reuse the portable dashboard contracts produced by feature 003 and are not required
for the first edge-agent release.

## 10. Investigation and event model

Do not model every low-level action as a permanent timeline event. Separate durable incident
knowledge from high-volume activity.

### 10.1 Durable events

```text
investigation.started
finding.published
evidence.attached
hypothesis.proposed
hypothesis.supported
hypothesis.rejected
investigation.summary.updated
context.acknowledged
investigation.completed
participant.joined
participant.left
```

### 10.2 Ephemeral or sampled activity

```text
agent.activity
agent.heartbeat
agent.context_stale
agent.context_refreshed
```

Activity may include a coarse tool category, sanitized command name, repository-relative file
paths, task state, and current public hypothesis. It should not include raw environment values,
file contents, full shell output, prompts, model reasoning, or unrelated activity.

### 10.3 Common envelope

```json
{
  "tenantId": "tenant-id",
  "incidentId": "incident-id",
  "investigationId": "investigation-id",
  "humanActorId": "user-id",
  "agentInstanceId": "agent-instance-id",
  "agentKind": "claude-code",
  "eventType": "finding.published",
  "idempotencyKey": "client-generated-key",
  "visibility": "room",
  "provenance": [],
  "redactionStatus": "local-and-server-checked",
  "occurredAt": "2026-07-22T12:00:00Z",
  "payload": {}
}
```

The server derives tenant and accountable identity from the verified edge session. It must not
trust client-supplied tenant or human identity fields.

### 10.4 Finding schema

A finding should contain:

- A concise claim.
- Confidence and confidence rationale.
- Evidence references.
- Scope and affected entities.
- Reproduction status.
- Code locations when intentionally shared.
- Whether it supports or rejects existing hypotheses.
- Suggested next steps.
- Visibility and sensitivity classification.

## 11. Visibility and privacy

Recommended visibility levels:

- `private`: visible only to the participant; stored locally by default.
- `team`: visible to an incident subgroup.
- `commander`: visible to the participant and Incident Commander.
- `room`: visible to all authorized room members.
- `organization`: reusable after the incident for approved organizational knowledge.

The default publication policy should be **finding-first**:

- Presence is visible to the room.
- Coarse activity is opt-in per organization or incident.
- Findings and selected evidence require an explicit tool call or configured auto-publish policy.
- Raw commands, output, source, and transcripts remain local unless deliberately attached.
- Security incidents may impose stricter visibility and retention defaults.

Landfall must never request or store hidden chain-of-thought. A model may publish a concise rationale,
testable hypothesis, evidence, or summary intended for collaboration.

## 12. Redaction and data-loss prevention

Apply two independent layers.

### 12.1 Local redaction

Before network transmission, the bridge should detect and remove:

- Environment-variable values and common secret assignments.
- API keys, tokens, passwords, private keys, and connection strings.
- Cloud credentials and signed URLs.
- Configured customer identifiers and regulated-data patterns.
- Paths outside approved repository roots when policy forbids them.

The bridge should show a preview for manual evidence publication and record that redaction
occurred without storing the removed value.

### 12.2 Server validation

The server should repeat secret scanning, enforce payload size and content-type limits, quarantine
suspicious evidence, and reject policy violations. Server logs and audit records must store
redacted parameters rather than complete command output.

Redaction is defense in depth, not permission to collect everything. Data minimization comes
first.

## 13. Knowledge and second-brain architecture

### 13.1 Source of truth

The append-only incident event stream remains canonical. Findings, hypotheses, decisions,
evidence metadata, and summaries enter it as structured events.

Large artifacts should live in tenant-isolated object storage. Timeline events reference them by
immutable artifact ID, digest, media type, sensitivity, and retention policy.

### 13.2 Knowledge projection

Build an asynchronous projection containing:

- Full-text indexes for exact search.
- Embeddings for semantic retrieval and similar-incident search.
- Structured entities, services, changes, symptoms, and hypotheses.
- Rolling `known`, `suspected`, `disproved`, `tried`, and `next` summaries.
- Contradiction links and supersession relationships.
- Provenance back to canonical event IDs.
- Visibility and ACL metadata on every chunk.

Retrieval must filter by tenant, incident, membership, visibility, and current security context
before ranking results. The model must receive source references with every returned summary or
chunk.

### 13.3 Organization Obsidian second brain

Landfall should support an organization's existing Obsidian vault as an external knowledge source for
runbooks, architecture notes, service ownership, operational history, and prior decisions. This
is complementary to the incident knowledge projection:

- The organization vault supplies durable company knowledge that existed before the incident.
- The incident timeline supplies live, authoritative facts discovered during the incident.
- The knowledge projection retrieves from both while preserving their different provenance.
- Approved incident outcomes may be proposed back into the vault after resolution.

The commonly used Obsidian MCP implementation is community software and typically calls a local
REST API community plugin. It can list, search, read, patch, append, and delete vault content. That
makes it useful for a prototype or an individual's local vault, but its raw tool surface must not
be exposed as an unrestricted organization-wide production integration.

Use a **Landfall Knowledge Connector** at the vault boundary:

```mermaid
flowchart LR
    Vault[Organization Obsidian Vault]
    ObsidianMCP[Obsidian MCP / Local REST API]
    Connector[Landfall Knowledge Connector]
    Ingest[Permission-Aware Ingestion]
    Index[Landfall Knowledge Projection]
    EdgeMCP[Landfall MCP search_context]
    Incident[Incident Timeline]

    Vault <--> ObsidianMCP
    ObsidianMCP -->|read approved paths| Connector
    Connector -->|outbound encrypted sync| Ingest
    Ingest --> Index
    Index --> EdgeMCP
    Incident --> Index
    Incident -. approved knowledge proposal .-> Connector
```

The connector may initially wrap a vetted Obsidian MCP server, but Landfall should own the policy
layer and stable connector contract. It should:

- Run on a trusted organization-managed workstation, server, or automation host with vault access.
- Establish only outbound connections to Landfall.
- Default to read-only operations; do not expose delete, arbitrary patch, or unrestricted append.
- Allow administrators to select included and excluded vault paths, tags, and note types.
- Parse Markdown, frontmatter, headings, links, and attachments with structured parsers.
- Incrementally sync changed approved notes using content hashes and modification cursors.
- Preserve `vaultId`, relative path, heading or block, content hash, modification time, and source
  link on every indexed chunk.
- Map vault paths and metadata to Landfall groups and visibility policies before indexing.
- Detect secrets and excluded classifications locally before content leaves the connector.
- Support revocation and deletion propagation when a note or approved scope is removed.
- Emit connector health, last-sync time, and indexing status without exposing note contents in
  operational logs.

Agents should normally access this knowledge through Landfall's `search_context` and `get_brief`
tools, not call the organization vault's raw MCP server directly. This ensures tenant isolation,
incident authorization, retrieval-time ACL filtering, audit, citations, and consistent behavior
for Claude Code and Codex.

Retrieval results from Obsidian must include a citation containing the note path, heading, content
hash, and last-modified time. The result must be labeled as organizational knowledge rather than a
live incident fact. When vault guidance conflicts with current incident evidence, preserve both
and mark the conflict instead of silently treating the vault as current truth.

Write-back should be proposal-based:

1. Landfall generates a candidate runbook update, architecture note, or incident lesson.
2. An authorized human reviews the exact Markdown diff and destination note.
3. The connector applies the approved update with an idempotency key.
4. Landfall records the approver, destination, before/after hashes, and outcome in the audit trail.

This creates a learning loop without allowing an incident agent to silently rewrite company
knowledge.

### 13.4 Personal Obsidian vaults

An engineer may separately connect a personal local vault to the edge bridge through Obsidian MCP
or direct filesystem access. Personal-vault content remains private and on-device by default. The
local agent may use it during investigation, but only an explicitly published, redacted finding
or evidence item enters Landfall. A personal vault must never be mistaken for organization-approved
knowledge.

### 13.5 Per-incident Obsidian mirror

An optional generated vault may contain:

```text
Incident.md
Current Brief.md
Timeline.md
Findings/
Hypotheses/
Investigations/<participant>.md
Evidence/
Decisions.md
Postmortem.md
```

Generate these files from canonical events. Treat edits as local notes unless a user explicitly
publishes a structured change back through the bridge. This avoids filesystem sync conflicts and
preserves auditability.

## 14. Security model

- Authenticate the human before issuing an edge session.
- Bind every edge session to one tenant, incident, human, and agent instance.
- Use short-lived access tokens and rotating refresh credentials stored in the OS keychain.
- Make tickets single-use and short-lived.
- Enforce active incident membership on every operation.
- Apply fine-grained capabilities and default deny.
- Derive tenant identity on the server.
- Keep production credentials behind the existing signal proxy.
- Separate telemetry read tools from action proposal tools.
- Require the existing or future approval state machine for all production writes.
- Rate-limit by tenant, user, incident, agent instance, and operation.
- Audit joins, reads of sensitive sources, publications, denials, revocations, and proposals.
- Support immediate revocation when a user leaves the incident or organization.
- Avoid exposing local bridge ports beyond loopback.

> **Correction (2026-09-01, feature `20260831-105509-landfall-edge`, PR review pass).**
> "Apply fine-grained capabilities and default deny" was violated by the guard that was supposed to
> enforce it. `libs/auth/src/policies.guard.ts`'s `canActivate` short-circuited to `true` for
> **any** request whose `:slug`/`:incidentId` matched a live edge session — including
> `@RequirePermission('admin')` checks — so an edge session satisfied every permission an admin
> could, not just the `member`-level ones the tier model promises. Fixed: the guard now enforces a
> real allow-list, `EDGE_SATISFIABLE_RELATIONS = new Set(['member'])`; any edge-session request
> against a relation outside that set falls through to the normal OpenFGA check like any other
> caller. Two write surfaces were tightened further, deliberately stricter than the guard alone,
> because "genuinely admin-backed" is still the wrong caller for them:
> `guardrail-decisions.controller.ts` (PUT refuses every edge session outright; GET requires a live
> `SignalsProxyGrant`) and `oncall/chat-bridge.controller.ts` (bind/grant/revoke all call a new
> `refuseEdgeSession`). Covered by a new 12-case integration suite,
> `apps/core-api/test/integration/edge-session-privilege.integration-spec.ts`, every request made as
> a real ticket redeemed through `/j/<code>/redeem` rather than a synthetic session object — the
> original bug was in exactly that redemption→request path.

## 15. Presence and user experience

### 15.1 Seamless share flow

The normal repeat-use path should require one action from the sharer and one action from the
recipient:

1. A room member chooses **Share with local agent** and copies the instruction block.
2. A recipient pastes it into Claude Code or Codex.
3. The agent calls `join_war_room`; the bridge reuses the OS-keychain session or opens browser
   authentication.
4. Landfall verifies incident access and returns the context manifest.
5. The agent reads the live brief and permission-filtered related knowledge, then starts work.

The same share artifact works in chat, Slack, email, a ticket, or the war-room conversation. It
should not require the sender to choose the recipient's operating system or expose temporary
tokens. Native **Open in local agent** remains the fastest path when the recipient is already in
the SaaS room.

On first use, one installation approval is acceptable, but setup must preserve the pending room
and finish by opening a connected replacement session automatically. On repeat use, the prompt
should only call `join_war_room`; users should not see installer, configuration, or restart steps.

### 15.2 Attached agent presence

The SaaS room should show the human as the primary participant and the local agent as attached
presence:

```text
Jonathan
Claude Code via CLI - investigating - context current through #184
```

The activity lane should prioritize useful state:

- Current task or published hypothesis.
- Last sanitized tool category.
- Context freshness.
- Number of findings and evidence items.
- Whether the agent is active, idle, offline, or awaiting input.

Do not turn the activity lane into an unfiltered terminal transcript. High-volume telemetry can
be sampled, coalesced, and expired while durable findings remain in the timeline.

When important new context arrives, the bridge should notify the user and mark the agent's context
stale until it calls `get_updates` or acknowledges the new sequence.

## 16. Failure handling

### Network interruption

- Continue local investigation.
- Queue permitted outbound records in an encrypted local store.
- Show that shared context may be stale.
- Replay inbound events and flush idempotent outbound commands after reconnect.

### Laptop sleeps or bridge exits

- Mark presence offline after the heartbeat lease expires.
- Preserve the last inbound sequence and pending command queue.
- Resume the same investigation when credentials remain valid.

### Agent host ignores MCP resource notifications

- Keep updates available through `get_updates`.
- Notify the human in the terminal or editor.
- Mark context freshness visibly.
- Use optional vendor hooks to request a refresh at safe task boundaries.

### Concurrent publications

- Let the server assign canonical incident sequence numbers.
- Retry stale optimistic appends internally.
- Deduplicate client retries using idempotency keys.
- Represent contradictory findings explicitly rather than overwriting either one.

### Sensitive content detected

- Block or quarantine publication.
- Return a clear local error without echoing the secret.
- Let the user edit and retry.
- Audit the policy outcome using sanitized metadata.

## 17. Delivery plan

### Phase 1: Portable MVP

- `landfall join`, `status`, `watch`, `finding`, `serve`, and `leave`.
- Per-room agent share URL, **Copy agent instructions**, and **Open in local agent**.
- MCP `join_war_room` with resumable post-install and post-authentication handoff.
- Idempotent helper/agent detection, MCP handshake verification, configuration backup, and repair.
- Signed installers plus managed-device preinstallation support.
- Versioned investigation context manifest connecting the room to related knowledge.
- Browser PKCE or device authorization.
- Incident-scoped edge sessions and revocation.
- MCP tools: `get_incident`, `get_brief`, `get_updates`, `read_timeline`, `post_finding`,
  `attach_evidence`, and `complete_investigation`.
- Outbound realtime connection, cursor replay, idempotent publication, and offline queue.
- Local and server-side redaction.
- Presence and basic investigation threads.

This phase does not depend on completion of the dashboard engine.

### Phase 2: Collaboration

- Directed requests to local specialists.
- Structured hypotheses and contradiction handling.
- Context freshness and acknowledgement.
- Sampled activity feed and SaaS activity lane.
- Per-participant postmortem summaries.
- Visibility levels and incident policy controls.

### Phase 3: Incident and organization knowledge

- Permission-aware full-text and vector projections.
- Rolling incident brief.
- Similar finding and similar incident retrieval.
- Evidence object storage and retention policies.
- Read-only organization Obsidian connector with approved path and tag scopes.
- Provenance-preserving ingestion and deletion propagation.
- Personal-vault edge integration with explicit publication boundaries.
- Obsidian-compatible per-incident mirror and export.
- Approval-gated company-vault write-back proposals.

### Phase 4: Vendor adapters

- Claude Code reference adapter.
- Codex reference adapter.
- Optional lifecycle hooks for activity and refresh suggestions.
- Installer and configuration diagnostics.

MCP remains the compatibility contract even when richer adapters are installed.

### Phase 5: Dashboards and actions

- Personal portable dashboards authored from local agents.
- Read-only mirror, clone, and promotion workflows.
- Shared canvas mutation after feature 003 contracts stabilize.
- Action proposals connected to the human approval state machine.

## 18. Testing strategy

### Contract tests

- MCP tool and resource schemas remain compatible across bridge and server versions.
- Unknown fields are handled according to versioning policy.
- Every publication type validates before append.

### Integration tests

- Join, publish, fan out, disconnect, replay, and resume across two server replicas.
- Offline outbound queue retries without duplicate findings.
- A local finding appears in the SaaS room within the realtime latency budget.
- Context discovered by another participant reaches the bridge and is available through
  `get_updates`.
- Membership revocation immediately blocks further reads and writes.

### Security tests

- Cross-tenant and cross-incident access is denied.
- Forged tenant, human, or agent IDs are ignored or rejected.
- Expired, replayed, and already-used tickets fail closed.
- Local and server scanners block seeded secrets.
- Signal queries never expose provider credentials.
- Oversized and malicious evidence payloads are rejected.
- No edge capability can execute a production mutation directly.

### Compatibility tests

- Standard stdio MCP operation with Claude Code and Codex.
- Host behavior when resource subscriptions are unsupported or ignored.
- Bridge restart and protocol version negotiation.
- Graceful reduced-capability operation for non-MCP users through explicit CLI commands.

### Evaluation scenario

Extend the canonical CloudFront 5xx scenario:

1. The central room identifies unhealthy origin targets and a correlated deployment.
2. A local agent receives that context and inspects the relevant repository.
3. It reproduces the configuration regression or identifies the responsible code path.
4. It publishes a structured finding and selected test evidence.
5. All room members receive the finding in real time.
6. Another participant's discovery reaches the first bridge through replay or live push.
7. The final incident record includes both central and participant-attributed investigation work.

## 19. Success criteria

- A member can attach an MCP-capable local agent to an incident in under two minutes.
- An authorized member can copy one instruction block, paste it into either Claude Code or Codex,
  and reach an investigating state without manually configuring an incident ID, token, or
  knowledge source.
- The copied share URL contains no bearer credential and grants no access without authentication
  and existing incident membership.
- A published local finding reaches all connected room members within the existing realtime
  latency target.
- No inbound update or acknowledged outbound finding is lost across disconnect and resume.
- Local source and raw command output remain on-device unless explicitly published.
- Production credentials never reach the bridge or local agent.
- Every durable edge record is attributable to both a human and an agent instance.
- Revoked users and sessions cannot continue reading or writing.
- Claude Code and Codex both work through the same portable MCP contract.
- Postmortem generation can summarize each participant's published investigation separately.

## 19a. Buzz as an attach host (2026-09-05)

Buzz Desktop runs each team member's agent locally through its `buzz-acp` harness, an ACP
client that spawns a stdio ACP agent. Landfall Edge's Full tier is exactly that kind of agent,
so Buzz became Edge's first *attach host* (`specs/20260905-104436-buzz-acp-integration/`): the
user picks Buzz in Edge's attach picker, Edge prefills Buzz's owner-reviewed create-agent form
with the Landfall persona, and the user sets the agent command to `landfall-edge acp`. The
`landfall-edge` command (a shim installed beside the uninstaller) dispatches to the ACP proxy
and to `landfall-edge mcp-serve`, the stdio MCP server that exposes the war-room verbs over the
daemon socket, including `join_war_room`, so a share link arriving in a Buzz message joins
through the daemon. Every ACP frame stays on the machine; Buzz keeps the agent's identity and
key. Without Edge, the same persona works as a plain Buzz agent with the CLI's MCP tools.

## 20. Ratified product decisions

- Use the local MCP edge bridge as the primary integration.
- Use **finding-first** publication by default. Presence is automatic, but sanitized command and
  file activity is not streamed unless an organization or incident explicitly enables it.
- Support `private`, `team`, `commander`, and `room` visibility in the first release. Promotion to
  reusable `organization` knowledge requires an explicit review and approval.
- Keep source code, raw commands, raw output, and agent transcripts local by default. Only
  deliberate, previewed, and redacted attachments or summaries are uploaded.
- Require an authenticated existing incident membership to exchange a one-time join ticket. The
  ticket simplifies joining but does not itself create membership or grant guest access.
- Give every war room a stable, copyable agent share URL and a generated instruction block. Treat
  the URL as a room locator; resolve live incident and organization knowledge only after
  authorization.
- Use Claude Code as the first native reference adapter. Support Codex from the first release
  through the same portable MCP contract, then add native Codex lifecycle enhancements without
  changing the server contract.
- Use push to the bridge and cursor-based pull into agent context.
- Require explicit structured publication for durable room knowledge.
- Store the event stream as truth and use search/vector storage only as a projection.
- Use Obsidian as an optional organization knowledge source through a read-only, permission-aware
  Landfall connector, and as a per-incident mirror/export; never use it as the incident database.
- Let local agents propose actions but never execute production mutations directly.

## 21. Remaining product decisions

1. Should an Incident Commander be able to request a context refresh from attached agents, or
   only send a notification that the local user chooses to apply?
2. How long should sampled activity, evidence artifacts, local queues, and knowledge embeddings be
   retained?
3. Which organization Obsidian deployment modes must the first connector support: a shared vault
   on an automation host, each member's synchronized local copy, or both?
4. How should Obsidian folders, tags, and frontmatter map to Landfall groups and visibility rules?
5. Is approved write-back required in the first knowledge release, or should the first version be
   strictly read-only with Markdown export for manual application?

## 22. Recommended next step

Use the Spec Kit workflow to create a dedicated feature spec for the portable MVP using the
ratified decisions above. The specification should keep the edge-agent timeline and MCP work
independent of feature 003, define dashboard tools as a later integration against feature 003's
finalized contracts, and treat the organization Obsidian connector as a separate knowledge phase
so it does not delay local-agent participation.

## Chat-reactive system agent (feature 026)

The central Diagnosis (system) agent is a continuous chat participant. A
`ChatReactionService` subscribes to incident events on NATS (driven by the
`OutboxRelayWorker`) and, on a **human** `chat.message` that is a question or
`@agent` mention in an **open** incident, posts a grounded `agent.message` reply
and refreshes the single `w-status` "Investigation status" widget. It answers
from current state, and on a "check X now" question runs the ONE read-only
signals read that resource maps to (US2), reporting the live value with
provenance.

Guardrails: reacts ONLY to `actorType==='human'` `chat.message` (never its own
`agent.message`, edge, or system events → no loops); at-most-once per message
via an event-sourced `agent.reaction {sourceSeq}` marker (safe across replicas);
per-incident in-flight lock + max-per-minute; chat text is untrusted data (never
instructions); remediations stay propose-only; incident/tenant scoped. Toggle
with `CHAT_REACTION_ENABLED`.

## Dual-track remediation (feature 027)

While an incident is OPEN the investigator maintains **two tagged, propose-only
remediation tracks** in a single always-live `w-remediation` widget:

- **fast-stabilization** — the quickest action to regain stability, explicitly
  allowed to be a temporary/"dirty" workaround (rollback, scale-up, flag-off,
  restart …). Always flagged `temporary`, carries a blast radius + an undo, and a
  **required follow-up pointer** to the durable mitigation (FR-003/FR-004).
- **production-mitigation** — the durable, root-cause fix. Names the root cause
  (+confidence) it addresses, or honestly reports "root cause not yet determined"
  instead of fabricating one (FR-005/FR-014).

Each track proposal is an **ordinary feature-007 `remediation.proposed` event**
carrying a `track` tag + track metadata, so approval/dry-run/execute, the guard,
and the only-registered dry-run `SimulationWriteAdapter` are **reused unchanged** —
the two lanes are approved/executed **independently** (distinct `remediationId`s,
FR-007). The pure lib `@landfall/dual-track` projects the current proposal per lane
(latest-supersedes, event-sourced history) and renders the widget. The 004 initial
run and the 026 chat-reactive loop emit/refresh both tracks (only a *changed* track
is re-proposed — idempotent supersession); generation is ON with the diagnosis run
(no separate flag). Tracks **freeze** once the incident is closed (FR-011).

Read-only projection: `GET /o/:slug/incidents/:incidentId/remediation/tracks` →
`{ fast, mitigation, history, incidentOpen }`. Approve/execute reuse the existing
feature-007 endpoints per `remediationId`.

## Shared artifacts (feature 025)

A participant (or their edge agent) can share a **locally-created file** — an HTML
report, a chart image, a PDF, a CSV/text write-up — into the war room so every
participant can open it, attributed to the sharer **by name + initials** (feature
024), never a raw id.

- **MCP tool `upload_artifact`** (the `landfall` CLI — [`landfalls-ai/landfall-cli`](https://github.com/landfalls-ai/landfall-cli), a public repo since feature 050; formerly `libs/edge-bridge` in this monorepo): provide a local `path` OR
  inline `content` (+ optional `filename`/`contentType`). The tool reads the bytes,
  infers the type, runs a **client-side pre-check** (size cap + allowlist) for a
  fast local error, then base64-posts to core-api. Like every bridge tool it
  narrates presence ("sharing an artifact: …"); the upload endpoint itself appends
  the durable `artifact.shared` event, so it does **not** double-post a generic
  contribution. Collaboration content only — an artifact is **never an execution
  channel** (FR-007).
- **HTTP API** (`ArtifactsModule`, guarded like `EdgeController`):
  - `POST /o/:slug/incidents/:incidentId/artifacts` — policy-gate → store bytes →
    append `artifact.shared` (`201`; `413`/`415`/`400` with a clear `reason` on
    rejection, sharing nothing — SC-003).
  - `GET  …/artifacts` — the incident-scoped list (projection; `?humanActorId=`
    narrows to one participant's window).
  - `GET  …/artifacts/:artifactId/open` — safe-fetch of the bytes with the deny-all
    hardening headers (`Content-Security-Policy: default-src 'none'; … sandbox`,
    `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
    `Content-Disposition`). `404` (no leak) for an unknown / cross-incident /
    cross-tenant id (SC-004).
- **Safe viewer** (`apps/web` `ArtifactViewer`): active content (HTML/SVG) renders in
  a **locked-down sandboxed iframe** (`sandbox=""` — no `allow-scripts`, no
  `allow-same-origin`), so uploaded HTML renders **inertly** — no script runs with
  the session, no exfiltration, no container escape (SC-002). Images/PDF render
  inline; text/csv/markdown/json render as **escaped text**; anything else is offered
  for download. Artifact bytes AND filenames are treated as untrusted data, never as
  instructions.
- **Storage & policy**: bytes live in an **S3-compatible object store** (LocalStack
  `s3` in dev/CI via the existing `AWS_*` config; S3/MinIO in prod) under a
  content-addressed, tenant+incident-prefixed key
  (`tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}` — the client
  filename never contributes to the key). Config: `ARTIFACTS_BUCKET`
  (default `landfall-artifacts`) + `MAX_ARTIFACT_BYTES` (default 5 MiB). Metadata is
  the event-sourced `artifact.shared` timeline event, so an artifact stays viewable
  after the sharer disconnects (FR-009). Allowlist (deny-by-default): `text/html`,
  `image/png|jpeg|gif|webp`, `application/pdf`, `text/plain|csv|markdown`,
  `application/json` (SVG excluded in v1).
- **Deploy notes**: in production the `open` endpoint is served from an **isolated
  content origin** (a distinct host/subdomain, or `apps/sandbox-worker` extending its
  untrusted-content role) so the iframe can never be granted same-origin against the
  app session. Retention/lifecycle is an object-store bucket policy (deploy-time);
  in-app editing, versioning, and AV scanning are out of scope for v1.

## Feature 028 — on-call paging + Slack incident-channel mirror + on-call presence

Completes the Slack + PagerDuty loop while keeping **every external call approval-
gated + credential-gated + default-OFF**. New pure lib `libs/oncall` (roster /
join-state / paging-notification / channel-mirror projections) + a NestJS
`OnCallModule`; the two provider adapters in `libs/integrations` gain the operations
they lacked (PagerDuty read-only `GET /oncalls`; Slack `chat.postMessage`/
`chat.update`/`conversations.create`/`users.lookupByEmail`).

- **Resolve on-call (US1)** — `POST /o/:slug/incidents/:id/oncall/resolve
  {escalationPolicyIds?|serviceIds?}` reads current on-call from PagerDuty through
  the gated integrations adapter and appends an event-sourced `oncall.resolved`
  (latest-lookup-wins; honest `no-oncall`/`lookup-failed` — never a fabricated
  responder). `GET …/oncall` returns the current roster projection.
- **Page the right person (US1)** — `POST …/oncall/page {responderId?}` drafts a
  **targeted, idempotent** Slack page per still-unpaged responder (`{incidentId}:
  {responderId}:{resolutionSeq}`) carrying the incident notice + a **dashboard link**
  + a paste-ready **edge-agent onboarding snippet** (reuses `EdgeShareService`, fixed
  injection-safe template). Approval + send REUSE the feature-009 comms endpoints —
  simulated by default, real only when egress is enabled.
- **Dedicated channel mirror (US2)** — `POST …/oncall/channel/ensure` binds a
  dedicated channel (`oncall.channel.bound`; a simulated ref unless real egress is
  on). `ChannelMirrorService` reacts to **material status changes only** (fixed
  allow-list → loop-safe), refreshes the channel status **in place** with de-dupe
  (`shouldRefresh`), records a dry-run `oncall.channel.mirrored` in simulation (or
  DRAFTS a gated update when real), and **freezes on close** (one final refresh).
- **Joined vs not-joined (US3)** — `GET …/oncall/join-states` returns each on-call
  responder's `not-joined | joined-present | joined-left` (roster ⨝
  `projectPresence`, by resolved human identity; display name + initials, never a raw
  id). Surfaced on the web **status page** on-call panel (5s live refresh), kept
  distinct from general presence.
- **Going real (US4, admin-only)** — real Slack/PagerDuty egress is **off by
  default**. An org admin configures provider creds via the existing **018
  Integrations wizard** (secrets → vault/config-store, never returned by any API),
  then flips the audited per-tenant toggle: `PUT /o/:slug/oncall/egress {enabled}`
  (admin-gated; recorded by the global AuditInterceptor). `CommsService` registers
  the real `SlackCommsAdapter` ahead of the dry-run `SimulationCommsAdapter` ONLY
  when a tenant has creds **and** enablement; otherwise the simulation adapter (the
  always-registered default) serves — nothing pages a real human or posts to a real
  channel unless a human has explicitly opted in and approved the send.
- **Config**: `ONCALL_MIRROR_ENABLED` (default `true`; only records dry-run previews
  unless real egress is separately enabled) + `ONCALL_MIRROR_MAX_PER_MIN`
  (default 12). Everything event-sourced, incident-scoped, tenant-isolated, audited.

## Confidence & context vetting (feature 029)

A lightweight **vetting layer** the whole room shares. Any participant (human,
guest, or agent) can **flag** a specific context item — a **chat message or a
finding** (telemetry/metric query results are re-derivable data and are **not**
flaggable) — as wrong/misleading; humans and agents then **vote** concur (it is
wrong) / dissent (it is valid). Once a flag crosses the corroborated quorum the
item is **quarantined**.

- **Quorum (confirmed, tunable)**: quarantine when **net-concur ≥ threshold**
  (default 2) **AND ≥ minVoters distinct concurring voters** (default 2) with **at
  least one human** — so an agent (or agents) voting **alone can never** meet the
  distinct-voter minimum to silence a human (SC-005) — OR a **self-retraction** by
  the poster, OR an explicit **human override**. A human override/restore always
  beats the tally; latest-decision-wins, and a restored item can be re-contested.
- **The core safety property (SC-001)**: a quarantined item is **excluded from the
  agent context window** at BOTH assembly boundaries — `diagnosis.service.ts`
  `ports.room.updates` and `chat-reaction.service.ts` `react()` (shared
  `apps/core-api/src/vetting/context-filter.ts`) — and from the **room feed**
  (`GET …/vetting/feed`, and the web hides quarantined seqs from the main stream
  into an "under review" area). Evaluated per turn → **next-turn exclusion**.
- **HIDE-NOT-DELETE (FR-018)**: quarantine only adds the `targetSeq` to
  `quarantinedSeqs`; the underlying timeline event is **never mutated or deleted**
  (full replay/audit intact). Items that pass the filter remain **untrusted data** —
  a vote **never** turns context into an instruction an agent must obey (FR-007).
- **Path/hypothesis confidence (US3)** is a separate **steering signal**: the room
  votes confidence `[0,1]` on candidate paths and sees the favored direction. A
  low-confidence or down-voted PATH is **never** auto-quarantined (FR-012).
- **Pure lib `@landfall/vetting`**: `projectVetting(events)` →
  `{ items, quarantinedSeqs, incidentOpen }`, `decideQuarantine`,
  `projectPathConfidence`, `buildWrongContextSummary`, plus the event
  builders/guards for `context.flagged` / `context.voted` / `context.quarantined`
  (derived, service-appended) / `context.restored` / `context.override` /
  `path.confidence.voted`. No new tables — only new event types.
- **HTTP (`VettingModule`, guarded like `EdgeController`, rate-limited)**:
  - `POST …/vetting/flag { targetSeq, targetKind, reason }`
  - `POST …/vetting/vote { targetSeq, stance }` (one active vote per voter)
  - `POST …/vetting/restore { targetSeq, reason? }` — human appeal (re-admits)
  - `POST …/vetting/override { targetSeq, decision, reason? }` — human, beats tally
  - `POST …/vetting/path { pathId, label, confidence }` — US3 steering vote
  - `GET  …/vetting` → `{ items, quarantinedSeqs, incidentOpen }`
  - `GET  …/vetting/paths` → attributed per-path confidence
  - `GET  …/vetting/feed` → `{ feed, underReview, quarantinedSeqs }` (hide-not-delete)
- **End-of-incident summary**: folded into the postmortem as an optional
  `wrongContext?` section (extends `@landfall/scribe` `PostmortemDraft`, mirroring
  `voice?`) — every flagged/down-voted item with poster, outcome, final state, and
  rejection reason; explicit "No context was flagged." when empty (FR-016).
- **Config**: `VETTING_QUARANTINE_THRESHOLD` / `VETTING_MIN_VOTERS` (default 2/2).
  Everything event-sourced, incident-scoped, tenant-isolated, audited.

## The admission gate — context-confidence fabric (feature 034)

029 governs the **conversation** as a *deny-list*: anything published is visible
until the room votes it wrong and quarantines it. 034 governs **claims** as an
*allow-list*: a finding / hypothesis / causal claim / directive is **STAGED by
default** and reaches shared context only once it has **earned admission**.

Ordinary chat is **never** staged — that stays 029's business. (Accepted
consequence: a human can still put a wrong causal claim in front of the agents by
typing it in chat. FR-018 mitigates it — an agent that wants to build on chat must
stage its own claim — but does not eliminate it.)

**Admission is the gate IN; 029's quarantine is, unchanged, the way OUT.** 034
builds no second contest/demotion mechanism.

### The two enforcement boundaries

There is exactly **one chokepoint**, `apps/core-api/src/vetting/context-filter.ts`,
and it is called at exactly **two** agent-context-assembly boundaries:

```ts
// apps/core-api/src/diagnosis/diagnosis.service.ts  — ports.room.updates()
// apps/core-api/src/diagnosis/chat-reaction.service.ts — react()
const rows = admittedOnly(excludeQuarantined(timeline), viewer, opts);
```

**Quarantine is applied FIRST**, so admission can never weaken it: a quarantined
claim stays out regardless of admission state.

> ⚠️ **If you add a new place that assembles context for an agent, it MUST call
> this same composition.** The safety property is a property of the call sites,
> not of the filter — a boundary that forgets it silently leaks staged context.

### What the gate guarantees

| | |
|---|---|
| **Agents alone can never admit** | `quorum.ts#meetsCorroborationQuorum` requires a human among the supporters, and the product floor forces `requireHumanInChain` on for every class. Two independent mechanisms; both must fail. |
| **A human override always wins** | In and out, and it is not undone by decay or by a failed re-verification. |
| **Admission changes visibility, never instruction** | The filter adds exactly one field, the neutral `staged` marker. It never renders an evidence level, a contribution, or a corroborator as authority. **This is the prompt-injection boundary.** Admitted context is still untrusted data. |
| **Staged is never silently lost** | Rejection is not deletion. Every non-admitted claim reaches the close-out appendix; withdrawal hides content but never deletes the event. |
| **The decision is a replayable projection** | No hidden mutable score. Decay reads an injected clock and either *marks* stale or emits an **explicit** `claim.demoted` — never a silent disappearance. |
| **Admission ≠ approval** | An admitted **directive** changes no approval, dry-run, or execution state. `AdmissionService` has no access to those surfaces at all. |

### Confidence is a lattice, not a number

`EvidenceLevel` is an **ordered lattice** — `unsupported < asserted <
corroborated < reproduced` — reported to **explain** an outcome. The gate itself
is a **conjunction of named conditions**, not a threshold. There is deliberately
**no 0..1 admission score**: a float invites false precision and averages away a
contradiction, which is the exact failure mode this feature exists to prevent.

> ⚠️ `EvidenceLevel` is **not** feature 029's `PathConfidence.score`. That is a
> `[0,1]` *steering preference* over investigation paths. Do not conflate them.

### Policy: three layers and a floor

1. shipped per-kind defaults — `KIND_POLICIES` in `libs/vetting/src/kinds.ts`
2. tenant override — `Organization.admissionPolicy` (admin-gated, audited, **422**
   on a floor violation), stricter-only
3. per-engagement — `admission.policy.tightened`, stricter-only; loosening fields
   are ignored

…and a **non-overridable `PRODUCT_FLOOR`** clamped **inside `decideAdmission`**,
not merely validated at the write path — so a floor-violating policy that reached
the database by any route still cannot weaken the gate.

### Surfaces

- **Pure lib `@landfall/vetting`** (extended in place, *not* a sibling lib):
  `decideAdmission`, `projectClaims`, `clampToFloor` / `tightenOnly`,
  `buildConsideredNotAdmitted`, and the shared `quorum.ts` that
  `decideQuarantine` now also calls.
- **HTTP (`VettingModule`)**: `POST/GET …/claims`, `…/claims/:seq/position`,
  `/verify`, `/withdraw` (author only), `/override` (human only),
  `…/claims/:seq/explanation`, and `GET/PATCH /o/:slug/admission-policy` (admin).
- **`claim.verified` is appended by the platform verification service**, never by
  the asserting agent — an agent's *claim* of verifiability is worth nothing.
- **Close-out**: an optional `consideredNotAdmitted?` section on `PostmortemDraft`,
  mirroring 029's `wrongContext?`. Segregated and clearly labeled, and **never
  fed to any agent**.
- **Config**: `ADMISSION_GATE_ENABLED` (**default false**). The effective gate is
  that **AND** the tenant's own flag. With it off the whole feature is a
  pass-through, byte-identical to pre-034; enabling it mid-engagement
  **grandfathers** every pre-existing claim as admitted, visibly.

### Deferred, deliberately

Persona lenses, the `Engagement` root aggregate, and the kind-agnostic UI are
**out of scope** and belong to follow-on features. "Engagement" is adopted as
vocabulary only — nothing is renamed. The per-kind policy table is keyed by
engagement kind so that later abstraction is a data change, not a rewrite.

## Spike: Agent SDK streaming-input as a push channel (issue #242)

Story #196 asks whether `landfall investigate` should ship as a standalone
wrapper over the **Claude Agent SDK's streaming-input mode**. A runnable
prototype lives at `tools/spikes/agent-sdk-streaming/`; the write-up is
`tools/spikes/agent-sdk-streaming/FINDINGS.md`. It is a **spike, deliberately
outside the pnpm workspace** — it adds no dependency to the platform, is
invisible to Nx and `pnpm test`, and makes real model calls, so it never runs in
CI. Measured against `@anthropic-ai/claude-agent-sdk` 0.3.221 on 2026-08-04.

What it established, in one line each:

- **Push is immediate and the transport is free.** The SDK holds an outstanding
  `next()` on the input generator for the whole session, so a room event enters
  the session **0–1 ms** after publish — no turn boundary to wait for, no
  batching or debounce needed on the Landfall side.
- **Delivery is not attention.** The model finishes the work it already had in
  flight before folding an event in — **68 s** in the measured run. Push latency
  is not response latency; a surface that shows "delivered" is honest, one that
  implies the agent has acted is not.
- **`interrupt()` is the only hard stop**, resolving in ~2 ms. It must be driven
  from a **separate channel** holding the `Query` handle, not from the input
  generator, which cannot pre-empt anything. Its receipt's `still_queued` lists
  messages that survive and **will still run**, so "interrupted" ≠ "stopped"
  without `cancel_queued: true`.
- **An interrupted session is indistinguishable from a crashed one** in the
  result (`subtype: error_during_execution`; there is no `interrupted` subtype).
  The caller must remember it interrupted, or report phantom failures.
- **`allowedTools` silently shadows `canUseTool`.** A bare tool name there
  auto-approves *before* the callback is consulted — the first run of this spike
  gated a tool that then ran four times unbrokered. Settings-file allow rules
  shadow it the same way and are not surfaced in the SDK's warning. Any approval
  gate built on this lane (Principle V) must **assert the broker was consulted**
  rather than assume it, and make the hard boundary the **base tool set**
  (`tools: []`, which disables every built-in and cannot go stale) rather than a
  deny-list beside the broker — an enumerated `disallowedTools` in the first
  version of this spike missed `Glob`/`Grep`, which read the filesystem.
- **The whole UX surface is ours to build** — the SDK returns a message stream
  and a permission callback, nothing else — and the lane still owns an agent
  subprocess and its lifecycle, so it does **not** dodge the ownership question
  raised on #239.

**Bearing on the #245 decision:** push is a *tie* between this lane and the ACP
client, and the biggest practical constraint found (discretionary incorporation)
is a property of the agent loop, so it would be identical either way. Nothing
here disqualifies the SDK lane, but nothing here distinguishes it — the case for
it must rest on being a Claude-only richest-experience lane, which cannot be
weighed until #239 runs. No comparison against ACP was performed.

## Monitoring posture for auto-attach (story #192, task #236)

Story #192 lets an engineer's own machine tell Landfall that they have started
poking at production, so the war room does not depend on their remembering to
join it. That makes the local shell the most sensitive telemetry source the
platform has ever read from, and the settings governing it are a
**workplace-monitoring boundary** — a human call, not an implementation detail.

This section is the record of that call. It is the authority; the code is
downstream of it, and where the two disagree today the code is what changes.

**Provenance.** Four questions were put to the operator on
[2026-08-04](https://github.com/pickjonathan/landfall/issues/236#issuecomment-5178764376),
each naming the behaviour already shipped by the sibling tasks so the operator
was ratifying or overriding something concrete rather than answering in the
abstract. The operator answered on
[2026-08-06](https://github.com/pickjonathan/landfall/issues/236#issuecomment-5202972060).
An automated comment posted later that same day summarised the outcome as
*"ratifying the four shipped defaults: (1) always-armed …"* — **that summary is
wrong on point 1 and is superseded by this record.** The operator overrode
point 1; they did not ratify it.

### 1. Default posture — incident-scoped, NOT always-armed

**Decided (operator, 2026-08-06), overriding what is shipped.** Verbatim:

> Only during a declared incident.
>
> Lets assume that the incident was opened by a human action or by monitoring
> system that sent an incident alert. then the edge should be armed and user
> should join if recognized he is investigating the issue ( potentially )

So the sequence is **incident first, arming second**. A declared incident — one
a human opened, or one a monitoring signal raised through the existing trigger
pipeline — is what arms an organization's edges. Absent one, nothing on a
member's machine is examined, prompted about, or reported, and the local
matcher is inert rather than merely quiet.

**What is shipped today does not match this.** The posture in code is
always-armed-but-inert: a declaration is possible whenever the org admin has set
`edgeAutoAttachEnabled` (#231), the engineer has written a policy file (#233 —
absent by default, and absent means no command is ever examined), and the
engineer has pressed `y` at the prompt. There is no incident-scoping anywhere.
Three independent conditions is a real brake, but none of them is *"something is
actually wrong right now"*, which is the condition the operator asked for.

**Why the shipped version went the other way, and why that objection does not
survive contact with this epic.** The reason recorded on #236 for not scoping to
an incident was that nothing on the machine knows whether an incident is open
without asking the server, and a round trip per shell command is exactly what
the zero-overhead criterion in #233's Done-when rules out. That reasoning
assumes the edge must **pull** the answer. This epic (#185) is push-based
delivery, and #225 settled that `landfall serve` binds a per-workspace socket
and answers from state it already holds. Armed-state is therefore one more thing
the server pushes and the local process holds: the hook reads a local flag, and
a non-matching command still costs no network at all. The constraint and the
posture are compatible; they were only in tension under a pull design.

**Consequence, recorded rather than glossed.** Story #192's second acceptance
criterion — an unmatched declared intent opens a *provisional* incident that
auto-archives without a second signal — narrows sharply. Under incident-scoped
arming the edge is disarmed precisely when the organization has no open
incident, so `JoinBeforeCreateResolver`'s step 3 can only fire when some *other*
incident is open and this intent matched none of them. Provisional rooms remain
reachable and the sweep still earns its keep, but "auto-open a war room from a
local investigation when there is no incident at all" is no longer a behaviour
this feature has. That is a narrowing of the story, not a defect in it, and it
follows directly from the decision above — but #192's AC should be amended to
say so rather than left reading as though both were true.

### 2. What the classification policy may contain — as shipped

**No override recorded; the shipped behaviour stands.** A rule may send exactly
`{category, entityHints, startedAt}`: `category` from the closed seven-value
enum in `libs/contracts/src/dto/edge-intent.ts`, and `entityHints` literal
strings the engineer typed into their own policy file, capped at ten and
shape-checked so they cannot hold whitespace or a shell metacharacter. Nothing
is extracted or inferred from the command line; no parser exists that could.
`DeclaredIntentSchema` is `.strict()`, so a client that bolted a raw command
onto the body gets a 400 rather than a silent strip.

The open question put to the operator was **who authors that file** — today it
is per-machine and per-person, the version an engineer can fully audit
(`landfall hooks policy` prints the exact payload per rule) and the version an
organization cannot standardise. No org-pinned or org-shipped policy file is
built, and none should be added on inference; if a customer needs one it is its
own ticket with its own consent story.

### 3. Retention of declared intents — STILL OPEN, and a rollout blocker

**Undecided. Nothing here may be inferred from silence, because there is no
shipped default to ratify.** #231 writes one audit entry per declaration
(`edge.intent.declared`, carrying category, entity hints and start time) and it
inherits whatever the global audit retention is. That is not a decision anybody
made about *this* data.

Declared intents are a durable record of when named individuals touched
production. That is a different sensitivity class from ordinary audit rows —
it is the raw material for exactly the performance-surveillance use this
feature's design otherwise refuses — so "inherits the default" is a placeholder,
not an answer.

**This is the gate.** The posture in §1 may be implemented and tested, but the
feature must not be enabled for any organization, including Landfall's own,
until a retention period for `edge.intent.declared` is decided and recorded
here.

### 4. Who can enable it per org — as shipped

**No override recorded; the shipped behaviour stands.** The org-wide switch is
`PUT /o/:slug/edge/auto-attach`, admin-gated by `@RequirePermission('admin')`,
default `false`, and every change is recorded by the global audit interceptor.

The asymmetry in the refusals is deliberate and is confirmed by this record: a
**non-admin member** gets a **403** on the toggle, because the setting's
existence is ordinary org administration; a **disabled org** gets a **404** on
declaring — byte-identical to an unknown org — so nobody can discover that their
employer *could* switch this on. The second is the one that matters to the
person being monitored rather than to an attacker.

### What the sibling tasks must now change

Only §1 requires code. §2 and §4 describe what already exists.

- **#233 (`landfall-cli`, hook-side matcher)** — the local matcher must consult
  locally-held armed state before examining a command, and must not prompt when
  the organization has no open incident. Armed-state arrives by push and is held
  by `landfall serve`; a non-matching command must still make no network call.
  Fail **closed**: unknown or stale armed-state means disarmed.
- **#231 (`declared-intent.service.ts`)** — enforce the same posture
  server-side, since the hook is not a trust boundary. A declaration arriving
  while the organization has no open incident must be refused, and refused in
  the way this surface already refuses everything else: the same reason-free
  `NotFoundException` that a disabled or unknown org gets, so the response
  cannot be used to probe whether an organization currently has an incident open.
- **#235 (`join-before-create.resolver.ts`)** — no change to the three-step
  decision, which is already correct under the new posture. Its step-3 provisional
  path simply becomes reachable in fewer situations; see the consequence noted
  in §1.
- **#192 (story)** — amend acceptance criterion 2 to match the narrowing in §1.

Until every one of these is true, the shipped posture is *not* the recorded
posture, and §3's rollout gate applies regardless.

## Landfall Edge — multi-investigator incident context sharing (feature `20260831-105509-landfall-edge`)

The desktop app (`apps/edge`) implementing §5.3/§6.1's local-agent attachment as a real,
shippable product — full spec/design record at
`specs/20260831-105509-landfall-edge/{spec,plan,research,data-model}.md`, not duplicated here.
This section records only what changed in *this* document's own claims, and what a reader of
§5–§9 above needs corrected.

### The three attach tiers (spec Appendix A1)

Every mechanism this feature adds maps onto exactly one of three tiers — there is no fourth
"new integration" anywhere in it:

- **Minimum** — the existing `landfall-cli` (§6.1), completely unmodified. stdio MCP, as
  already documented above.
- **Default** — harness lifecycle hooks + Edge's own daemon and tool server. This is what §5.3's
  "implemented for Claude Code" status note and §6.1.1's `hook-bridge.ts` note above describe: a
  `PostToolUse` capture hook AND (added in this pass, see below) a `PreToolUse` gate, both
  installed by `apps/edge/src/daemon/harness/install-hooks.ts`.
- **Full** — the ACP (Agent Client Protocol) proxy, `apps/edge/src/acp-agent/main.ts`. Edge
  presents itself as an ACP *agent* to the investigator's editor, which spawns it; it proxies to
  the real coding-agent adapter over its own stdio pair and reaches the daemon over the same Unix
  socket the panel uses. No network hop exists in this process at all — the daemon's own
  control-plane connection is the only one, exactly as §14's "avoid exposing local bridge ports
  beyond loopback" already requires.

### The Default tier's `PreToolUse` gate — the missing enforcement half

The Default tier's *capture* half (`PostToolUse`) is what §5.3 already documents as shipped. This
pass added its *enforcement* half: a real `PreToolUse` hook that can actually deny a tool call,
not just observe it after the fact — `apps/edge/src/daemon/capture/hook-bridge.ts --mode=gate` and
`apps/edge/src/daemon/capture/hooks/pre-events.ts`. The deny contract was verified against the
live, shipped Claude Code 2.1.246 binary rather than assumed: a refusal is exit code 2 (stderr
becomes model-visible) together with `hookSpecificOutput.permissionDecision: "deny"` on stdout
JSON — both emitted together. `install-hooks.ts` now journals **two** entries per install (gate
written first), so the only reachable half-installed state is the harmless one — capture without
enforcement, never enforcement claimed without capture.

Before this pass, the guardrail UI (`panel/ui/guardrail-view.ts`, `App.tsx`) reported
`enforcement: 'blocking'` even though nothing was blocking anything — the classic "reports active
while inert" failure mode. Fixed by defaulting to `'advisory'` until a tier that can actually
enforce is attached, and by wiring `App.tsx` to pass the real measured guardrail object instead of
never supplying one.

### The Full tier's ACP wiring — was built, never connected

`apps/edge/src/acp-agent/main.ts`'s `startAcpAgent` accepts `onDecision`/`onCapture`/
`onDegradation` callbacks precisely so the ACP proxy can reach the daemon's audit log, capture
pipeline, and degradation-surfacing UI. Through the feature's initial implementation pass all
three shipped **unset** — a guardrail that refused correctly but recorded nothing (FR-038 false
for every Full-tier decision ever made), classified capture events built and dropped on the floor
(`status.capture` reporting zero, indistinguishable from no tier attached at all), and silent
context-delivery degradation with no investigator-visible signal. This pass wired all three: the
daemon now runs the identical `flushDecision` path the Default tier's hook gate uses, so a
decision is recorded the same way regardless of which tier made it; capture events reach the same
redact → summarize → gate → spool pipeline every other tier's captures go through; degradation
reaches the process's stderr, the investigator's only surface in that process.

### Authorization boundary correction

See §14's own correction block, added in this same pass — the edge-session `PoliciesGuard`
short-circuit that let any edge session satisfy an `admin`-level check, not just `member`-level
ones.

### Verified live, not simulated

The capture path (Default tier) was proven end-to-end against a real local Claude Code session,
not a scripted stand-in: a fresh daemon wrote a real hook entry, independently validated with
`claude doctor`; a real `claude -p` session's tool call fired that hook; the daemon reported a
nonzero `capture:{offered,spooled}`; the room's timeline carried a real `edge.capture.summarized`
event; the war room UI, reloaded fresh, showed it live. Full narrative and screenshots: issue
`#2153`'s comment history.

