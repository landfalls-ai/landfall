# Push-based investigation sync — architecture research

> **Status:** Research. No code changed.
> **Date:** 2026-08-02
> **Supersedes (in part):** `EDGE_AGENT_INTEGRATION.md` §5.1 "Decision", §3 non-goals (last bullet)
> **Question:** the MCP/CLI integration works, but it depends on an SRE's good will — to install it,
> to join the room, and to actually read what the room tells them. Can updates be *pushed* into the
> investigator's live session instead? And can a locally-started investigation *open* a war room by
> itself?

---

## 1. The finding that reframes the question

"Good will" is not one dependency. It is **four**, and they have four different answers. Conflating
them is why the problem looks unsolvable.

| # | Dependency | Where it lives | Can it be removed? |
|---|---|---|---|
| G1 | Will they **install** the bridge at all? | Laptop provisioning | **Yes** — fleet config management. Not a protocol problem. |
| G2 | Will they **attach** it to *this* incident? | `join_war_room` | **Mostly** — by making the room the cheapest path to telemetry, not by enforcement. |
| G3 | Will the agent **consume** pushed context? | `get_updates` is model-discretionary | **Yes** — two mechanisms below, neither requiring model cooperation. |
| G4 | Will they **tell us** they started investigating? | Nothing exists today | **Yes** — but this is the one with a real ethical cost. §6. |

Only **G3** is what most people mean by "MCP can't push". It is also the one that is already solved
in the codebase's own architecture doc — and then given away in the last line of the implementation.

---

## 2. What the code does today

The push path already exists and is already *working*. It stops one inch from the finish line.

`libs/edge-bridge/src/live.mjs:1-11` — the bridge holds an authenticated Socket.IO subscription to
the incident room. Server-side fan-out is real and cross-instance (`realtime.gateway.ts:52-62`, Redis
adapter). Events arrive at the laptop in milliseconds.

Then:

```js
// live.mjs:9-11
// the teammate is NUDGED (stderr) the moment other investigators publish shared
// context; the agent then pulls it with `get_updates` at its next task boundary
// (pull stays authoritative — an MCP host controls its own context).
```

and the delivery mechanism is a string ending in — literally — `call get_updates.`
(`live.mjs:describeEvent`).

**So the last mile is: print a line to stderr, and hope.** Hope a human is looking at the terminal,
and hope the model chooses to call an optional tool. Both are good will. Everything upstream of that
line is a genuinely push-based, reconnect-safe, tenant-isolated delivery system.

The reinforcement is in `tools.mjs:58-60` — `EDGE_AGENT_INSTRUCTIONS` *asks* the model to "Call
get_updates at task boundaries". A prompt is a request, not a mechanism.

---

## 3. Don't build this on MCP notifications — the protocol is moving the other way

The obvious fix is "make the MCP server push a notification." That is a dead end, and it is getting
deader. From the official spec blog for the **2026-07-28** release:

- **SEP-2260**: *"Server-initiated requests may now only be issued while the server is actively
  processing a client request"* — previously a recommendation, **now a requirement**. The stated
  design intent is that *"a user is never prompted out of nowhere."* Unsolicited server→idle-client
  traffic is not an implementation gap to route around; it is a prohibition the spec just tightened.
- **MRTR** (Multi Round-Trip Requests) replaces persistent bidirectional streams for
  elicitation/sampling: the server returns `InputRequiredResult` + opaque `requestState`, the client
  re-issues. Explicitly designed so *"any server instance can pick that retry up"* — i.e. the
  protocol is being made **stateless**, removing the always-open channel a push design would need.
- The **logging** capability is deprecated in favour of "stderr for stdio transports; OpenTelemetry
  for structured observability" — which is exactly the stderr nudge the bridge already does, now
  blessed as the *only* thing it is for.

> The RC post does not state the fate of `resources/updated` subscriptions specifically. But the
> direction of travel is unambiguous, and no MCP notification has ever carried a guarantee of
> injection into an active model turn. Building the product's core reliability property on one would
> be building on sand that the spec authors are actively shovelling away.

**Conclusion:** MCP is the right *portability* layer and the wrong *delivery* layer. Every mechanism
below is deliberately in-band or out-of-band, never a notification.

---

## 4. Mechanism M1 — piggyback on tool results (the primary fix)

**Idea:** the bridge is an MCP server that Landfall controls, and *every* tool the agent calls goes
through it. So stop waiting for the agent to call `get_updates` — **append pending war-room updates
to the result of whatever tool it just called.**

The agent asked `post_finding("cache hit rate collapsed at 14:02")`. It gets back:

```
Finding posted to the war room.

⚠ 2 updates from other investigators since your last tool call:
  #48 agent.finding [Dana · claude-code] — origin rollback at 13:58 preceded the cache drop
  #51 vetting.quarantined — the "DNS flap" hypothesis was voted wrong; stop pursuing it.
```

That text is a tool result. It is in-band, mid-turn, and **the model cannot not see it** — it is in
the context window as a direct consequence of an action the model itself chose to take.

**Why this is the strongest available mechanism:**

- **Zero protocol risk.** Tool results are the most stable surface in MCP. SEP-2260 explicitly
  permits server activity *while processing a client request* — this is precisely that.
- **Vendor-neutral by construction.** Works on every MCP host: Claude Code, Cursor, Codex, Zed,
  anything. No hooks, no host-specific config, no adapter matrix.
- **The seam already exists.** `tools.mjs:142` wraps *every single tool* in `narrated()`. `live.mjs`
  already receives the events. The change is: `live.mjs` drains into an in-memory queue, `narrated()`
  flushes that queue onto the return value. **~30 lines, one file, no new dependency, no schema
  change, no server change.**
- **Cursor's ordering is already right.** Its `beforeMCPExecution`/`afterMCPExecution` hooks mean
  even hook-capable hosts see this consistently.

**Its one real failure mode:** if the agent stops calling tools, nothing is delivered. An agent that
has decided it is finished will never see the message that says it is wrong. That is exactly the
moment that matters most — and it is what M2 is for.

---

## 5. Mechanism M2 — harness hooks (the teeth)

Hooks are run by the **harness**, not the model. They fire at fixed points in the request loop
regardless of sampling. That is the entire property "not trusting good will" requires.

`EDGE_AGENT_INTEGRATION.md` §3 lists as a non-goal: *"Depend on one model vendor's private protocol
or lifecycle hooks."* **That non-goal was correct in July 2026 and is now obsolete.** Hooks have
converged across all three major CLI agents:

| | Claude Code | Codex CLI | Cursor |
|---|---|---|---|
| Config | `~/.claude/settings.json` | `~/.codex/hooks.json` (+ `codex_hooks = true`) | `hooks.json` |
| Events | **31** | 5 | ~18 |
| Inject context | `hookSpecificOutput.additionalContext` | `hookSpecificOutput.additionalContext` | JSON stdout |
| Block | exit 2 + stderr | exit 2 + stderr | `{continue: false}` |
| Portable? | — | **near-identical to Claude Code** (same field names, same shape, different filename) | same *shape*, different event names + block semantics → **needs a thin adapter** |

Codex's surface is explicitly modeled on Claude Code's. One script covers two hosts; a ~50-line
name/verb adapter covers the third. That is a supported-host matrix, not a vendor lock-in.

Three hooks do the work:

**(a) `Stop` — the enforcement point.** Fires when the agent is about to conclude. It supports
`additionalContext` *and* exit-2-blocks-the-stop. So:

> "You are about to conclude. Three findings landed in the war room since your last tool call, one of
> which quarantines the hypothesis you built on. Read them before you finish."

The agent is *structurally unable* to end its turn holding stale context. This is the single highest-
value hook in the design, and it closes M1's only gap precisely.

**(b) `FileChanged` — the external-signal bridge (Claude Code only).** There are **no timer-based
hook events** in any host. But `FileChanged` fires on watched-file changes and can inject
`additionalContext` without blocking. So the bridge writes incoming room events to a spool file, and
the hook turns a *network* event into a *context injection* with no polling and no user action. This
is the closest thing to true server→idle-session push that exists today.

**(c) `PreToolUse` — the guard rail.** Injects at tool boundaries, and can *deny*. It is also the
detector for §6.

**Honest limits, stated up front:**

- Per-hook output is capped at ~10k characters. Push a *digest plus a pointer*, never a timeline.
- *"Can't interrupt Claude mid-response; context arrives on next model request."* Sub-turn latency is
  not achievable on any host. The floor is "next model request", which for incident response is fine.
- Hooks require **installed configuration** — which is G1, not G3. See §7.

---

## 6. The reverse direction — a local investigation opening its own war room

This is the harder half, and it is where the trade-off is real.

**Mechanism.** A `PreToolUse` hook (Claude Code / Codex) or `beforeShellExecution` (Cursor) matching
production-touching commands — `kubectl` against a prod context, `aws` with a prod profile, `psql`
against a prod host — plus `UserPromptSubmit` intent ("why is checkout returning 5xx"). The hook
posts a *declared intent* to a new endpoint. The harness runs it, so the SRE cannot forget to.

**Server-side, reuse what already exists — this needs almost no new machinery:**

1. `findSimilarIncidents()` (`libs/triggers/src/similarity.ts`) already ranks by entity + signal +
   title overlap, deterministically. Run it against **OPEN** incidents in a window.
2. **Default to joining, not creating.** In a real outage a room almost always already exists — the
   alert beat the human to it. The common case for this feature is *auto-attach*, and that is also
   the case with no false-positive cost. Creation is the exception.
3. On genuine miss, open the room through `TriggersService.ingest()` (`triggers.service.ts:110`) with
   a new `edge-investigation` source. Everything downstream — `incident.triggered`, severity
   proposal, audit, workspace URL — is already built and needs no change.
4. **Make creation cheap and self-cleaning.** Open it *provisional*, and auto-archive via the generic
   `status.changed` event if no second signal accumulates — the exact pattern feature 036 already
   uses for the demo incident. **Zero schema change**, consistent with the event-sourced projection.

**The brakes are mandatory, not optional.** This repo already knows this: feature 040 shipped four
independent brakes against a self-triggering loop, and feature 038 returns `insufficient-data` rather
than file a noisy issue. An auto-open path with no brakes turns every `kubectl get pods` into an
incident and the feature is switched off within a week. Minimum: an explicit allow-list of
prod-identifying patterns (not a heuristic), a per-user rate limit, provisional-with-auto-archive,
and default-OFF per org.

**The concern I want on the record.** A `PreToolUse` hook that reports "this engineer ran this command
against production" to a SaaS backend is **workplace monitoring**, whatever else it is. It sits
directly against this repo's own stated non-goal — *"Retain human control over what local data leaves
the machine"* — and against Principle V (human-in-the-loop). "Don't trust good will" is a reasonable
reliability goal; implemented as silent command surveillance it is a different product with a
different risk profile, and one that engineers route around by not installing it, which returns you
to G1 with less trust than you started with.

This is a design constraint, not a blocker. It is dischargeable:

- Report a **classified intent** ("touched prod database"), never the raw command line.
- **Local, visible, per-org policy** in the repo/dotfiles — the engineer can read exactly what leaves.
- **On by default only during a declared incident**, off otherwise. This is the big one: during an
  active incident nobody objects to their investigation being visible; that is the job. Continuous
  ambient monitoring is what people object to.
- `PreToolUse` can *prompt* rather than report silently: "opening a war room for this — ok?" That is
  one keystroke, not good will, and it keeps the human in the loop.

I recommend the last two as defaults.

---

## 7. G1/G2 — the part no protocol can fix

Neither M1 nor M2 runs if nothing is installed. There is no clever mechanism here; there is
provisioning and there is incentive design.

**Provisioning (G1).** Ship `landfall hooks install` writing the host-appropriate config, and make it
deployable by fleet management (MDM / dotfile repo / devcontainer). Hook config is a file in a known
location on all three hosts, so this is ordinary config management, not an integration.

**Incentive (G2) — the strategic lever, and it is already being built.** Feature 046 makes per-tenant
AWS/Datadog credentials resolve through the platform, and hands widgets a **capability token, never a
credential**. Combine that with the credential-proxied telemetry the edge bridge already offers, and
the room stops being a place you are asked to report to and becomes **the only place the good tooling
is**. An SRE joins because investigating outside the room is *harder*, not because policy says to.

That is worth more than every enforcement mechanism in this document combined. Enforcement is what
you build for the last 10%; §4 and §5 are that 10%.

---

## 8. Recommendation

Four independently shippable slices, in dependency order. Each is useful alone.

| Slice | What | Cost | Removes |
|---|---|---|---|
| **1** | **M1 tool-result piggyback.** Queue in `live.mjs`, flush in `narrated()`. | ~30 lines, 1 file. No server, schema, or dependency change. | **G3, for every MCP host.** |
| **2** | **`Stop` hook + `landfall hooks install`** (Claude Code + Codex; Cursor adapter). Blocks conclusion on unconsumed room context. | Small CLI addition + hook script. | **G3's residue** — the agent that stopped calling tools. |
| **3** | **`FileChanged` spool** (Claude Code). True idle-session injection. | Small; depends on slice 2's installer. | Latency between push and consumption. |
| **4** | **Auto-open / auto-attach**, default-OFF, join-before-create, provisional + auto-archive, classified intents only. | New endpoint + hook matcher; reuses `findSimilarIncidents` + `TriggersService`. | **G4** — with §6's constraints. |

**Slice 1 is the whole thesis in thirty lines and should be built first.** It is the highest
value-to-risk ratio in the backlog: no protocol bet, no vendor bet, no schema change, no new trust
boundary, and it works on hosts that will never have hooks.

Slice 4 should not start until slices 1–3 have soaked, because slice 4 is the one that can generate
junk incidents and burn the feature's credibility. It is also the one that needs a human decision
about monitoring posture, which is not an agent's call to make.

## 9. What this changes in the existing docs

- `EDGE_AGENT_INTEGRATION.md` §3, last non-goal ("depend on ... lifecycle hooks") — **obsolete**;
  hooks converged across vendors. Should be rewritten as "hooks are an *enhancement tier*; the core
  path (M1) must work without them."
- `EDGE_AGENT_INTEGRATION.md` §5.1, "MCP does not guarantee ... injection" — **still true, and now
  permanently true** (SEP-2260). Worth strengthening from a caveat to a design constraint.
- `libs/edge-bridge/src/live.mjs:9-11` — the "pull stays authoritative" comment is the decision this
  research reverses. Push becomes authoritative; pull becomes the reconnect/replay path it is good at.

---

# Part II — beyond MCP: owning the session, and the vetting loop

> Added 2026-08-03. Two follow-up questions: (a) are there **non-MCP** channels — an "edge plugin"
> holding a live stream — that can push context into an *ongoing* agent session? (b) what is the
> status of the voting/confidence mechanism, and can a live stream tell investigators **in real time
> that their vote is needed before something enters the main context**?

## 10. Non-MCP delivery channels, ranked

The instinct behind the question is right: MCP is a *tool* protocol, and §3 showed it is being
deliberately narrowed away from push. But "not MCP" spans four very different architectures, and
they differ mainly in **who owns the session loop**.

### 10.1 The "edge plugin" literally exists — Claude Code plugins (distribution, not transport)

Since October 2025, Claude Code has a first-class **plugin** system: one installable, versioned unit
bundling **hooks + MCP server config + skills + agents + slash commands**, distributed through
marketplaces — including **private marketplace repos** for internal tooling. Codex and Cursor have
equivalent config-file surfaces reachable by the same installer.

So the right reading of "install an edge plugin which is not MCP" is: **a `landfall` plugin is the
delivery vehicle; it is not itself the transport.** One `landfall plugin install` (or a fleet-managed
marketplace entry) ships, atomically and updatably:

- the bridge daemon (which holds the Socket.IO live stream — the stream already exists, §2),
- the hooks from §5 (`Stop`, `FileChanged` spool, `PreToolUse`),
- the MCP server registration for the §4 tool surface.

This dissolves **G1** (install) from "ask each SRE nicely" into ordinary config management, and it
version-locks the hooks to the bridge so the two cannot drift. **This should be how slices 1–3 ship,
regardless of everything below.** Within a stock interactive session, however, the injection
primitives remain the ones already analyzed (tool results + hooks) — a plugin adds no new physics.

### 10.2 Own the harness — an Agent SDK wrapper with streaming input (true push, Claude-only)

The Claude **Agent SDK's streaming-input mode** is the real answer to "open a live stream and push
it with context." In this mode the agent is a **long-lived process consuming an async iterable of
user messages**: the embedding program can yield a new user message at any moment, and can
`interrupt()` a turn in flight. Nothing waits for a tool call, a hook edge, or a human keystroke —
this is genuine server→session push, with none of §3's protocol prohibitions, because the session
loop is *ours*.

Concretely: **`landfall investigate <incident>`** — a thin TUI over the SDK. The bridge daemon holds
the room socket; every meaningful room event is yielded straight into the live session as a user-role
message ("Dana quarantined the DNS hypothesis — re-check anything you built on it"). The session is
room-connected *by construction*, presence-narrated by construction, and push-fed by construction.

Honest costs, stated plainly:

- **It is a different front door.** The engineer runs `landfall investigate`, not `claude`. That is
  an adoption ask — but a much smaller one than it first appears, because it is scoped to *incident
  time*: nobody is asked to change their daily driver, only to open the incident in the incident
  tool. That framing matches how people already treat `kubectl`/runbooks.
- **Claude-only.** The SDK embeds Claude Code. Codex/Cursor sessions cannot be wrapped this way.
- **You own the UX surface** (permissions, rendering, interrupts). The SDK carries most of it, but
  it is a real product surface to maintain, not thirty lines.

### 10.3 Invert the topology — Landfall as an **ACP client** (true push, vendor-neutral)

The **Agent Client Protocol** (Zed's LSP-for-agents, JSON-RPC 2.0) inverts the relationship that
makes push hard: the **client owns the session** and the agent runs as its subprocess. The client
creates sessions and sends prompts; the agent streams `session/update`s back. Adoption is no longer
speculative: ACP was the headline of Zed 1.0 (April 2026), **JetBrains adopted it across its entire
IDE suite**, a joint agent registry launched January 2026, and **60+ agents speak it — Claude Code,
Gemini CLI, Codex CLI, OpenCode, Copilot, Cline, Goose, OpenHands**.

For Landfall this is the strategically interesting move: **the war room becomes the client.** The
bridge daemon (or the web war room itself, via the daemon) spawns the engineer's *preferred* agent as
an ACP subprocess. Then:

- Pushing room context into the live session is just `session/prompt` — a first-class,
  client-initiated verb. No hooks, no piggybacking, no protocol bet.
- It is **one integration for every ACP agent**, where §5's hook matrix is per-vendor.
- The agent's streamed `session/update`s give Landfall the investigation narration *for free* —
  richer than the `narrated()` heartbeats, with no reliance on the model calling tools.
- The room can render the engineer's session in the war-room UI (the same trick Zed/JetBrains do),
  which collapses "join the room" and "start investigating" into one action — the strongest G2
  answer found in either part of this research.

Cost: Landfall must *be* a good ACP client (session lifecycle, permission brokering, rendering), and
engineers must launch the agent through it — the same front-door ask as 10.2, but vendor-neutral.

### 10.4 PTY/keystroke injection — rejected

Wrapping the stock CLI in a pseudo-terminal and injecting keystrokes works with zero cooperation
from anyone, which is why orchestration hacks do it. It is also unstructured, unacknowledged, breaks
on every TUI redraw, and can corrupt a half-typed human prompt. Fine for a demo; not a product
mechanism. Recorded so nobody re-proposes it.

### 10.5 Revised tiering

The four tiers compose rather than compete; each is a strict upgrade where available.

| Tier | Mechanism | Hosts | Push latency | Adoption ask |
|---|---|---|---|---|
| 0 | M1 tool-result piggyback (§4) | every MCP host | next tool call | none beyond bridge |
| 1 | Hooks via **plugin** (§5, §10.1) | Claude Code, Codex, (Cursor) | next model request | plugin install |
| 2 | **ACP client** (§10.3) | 60+ ACP agents | immediate (`session/prompt`) | launch via Landfall |
| 3 | **SDK streaming wrapper** (§10.2) | Claude Code only | immediate + `interrupt()` | `landfall investigate` |

Tier 0 stays mandatory (it is the floor that works everywhere). Tier 2 is the recommended strategic
investment over tier 3 unless a Claude-only richest-experience lane is wanted as well — and tier 3
can be built *as* an ACP client later, since Claude Code speaks ACP.

## 11. The vetting & confidence mechanism — status and review

### 11.1 What exists (and it is better than the question assumes)

Two complementary layers, both event-sourced, both already merged:

- **Feature 029 — quarantine (the way OUT).** Any participant flags a chat message or finding;
  humans + agents vote; a corroborated down-vote appends `context.quarantined`. Always on.
- **Feature 034 — admission (the way IN).** Exactly the mechanism asked about: an assertion enters
  **staging, not the shared context** (`claim.staged`); distinct participants corroborate or contest;
  the platform can re-verify data-backed claims itself (`claim.verified`, and the verification
  service is the actor — an agent's say-so never stands in for re-resolution); only when the bar
  crosses does `claim.admitted` let it into agent context.

The safety engineering is genuinely good: one shared quorum primitive (`libs/vetting/src/quorum.ts`)
so the two gates cannot drift; distinctness by actor (a flooder is one voter); **a human required
among supporters, structurally** — a quorum of agents can never admit or quarantine anything alone;
self-corroboration counts for nothing; human override always wins; hide-not-delete; per-kind policy
with a non-overridable product floor clamped *inside* `decideAdmission`. Enforcement composes at one
chokepoint: `admittedOnly(excludeQuarantined(timeline))` (`context-filter.ts`).

### 11.2 Status: the gate the question wants is shipped and **switched off**

`ADMISSION_GATE_ENABLED` defaults to `false` (`config.schema.ts:139`) and is off in every
environment. With the gate off, `projectClaims` marks **every claim admitted** — the pre-admission
vote exists as dead code paths and a dormant API. (Feature 042's brief already handles this
honestly: with the gate off, nothing claim-shaped is "established.")

### 11.3 Findings — four gaps between the mechanism and the live stream

**F1 — The edge read path bypasses the filter entirely (the serious one).**
`excludeQuarantined`/`admittedOnly` are applied at exactly two boundaries: `diagnosis.service.ts:144`
and `chat-reaction.service.ts:150` — the *central* agents. But the edge bridge's `get_brief` /
`get_updates` / `read_timeline` read `GET /:id/events`, which returns the timeline **raw**
(`incidents.controller.ts:72-81` — no filter). A quarantined, voted-wrong item therefore flows
unfiltered into every edge Claude Code session, and with the gate on, staged-unadmitted claims
would too. The "exactly ONE place a row can be dropped" property in `context-filter.ts` is true
only for the agents Landfall itself runs. 029's SC-001 does not currently hold at the edge.
(Note the web UI must keep the raw view — it *renders* quarantine badges — so the fix is a filtered
agent view keyed on the edge token scope, not a blanket filter on the endpoint.)

**F2 — Edge agents cannot vote.** Quorum counts agent votes, 029 says "any participant" — but
`tools.mjs` exposes **no** flag/vote/corroborate/contest/stage tool. An edge investigator (the
participant most likely to hold disconfirming local evidence: a failing repro, a bisect result)
has no way to contest a claim or corroborate one, except by asking their human to open the web
panel. The staging API (`POST /o/:slug/incidents/:id/claims`) similarly has no edge surface, so
edge findings can never enter as claims at all.

**F3 — Nobody is told a vote is needed.** There is no notification of a pending vote anywhere:
the web `VettingPanel` **polls on a 1-second interval** (`useVetting.ts:49-56`) — despite the
realtime bus already fanning out every `context.flagged`/`claim.staged` the moment it is appended
(`incidents.service.ts:211`) — and shows pending items only if the panel is open. The bridge's
socket *receives* vetting events but the stderr formatter extracts `text/description/doing/summary`
while vetting payloads carry `reason`/`stance`/`statement`, so the nudge line arrives mostly blank.
The mobile connector's brief classes claims but has no "awaiting your corroboration" section.
Quorums therefore cross on whoever happens to be looking, which for an admission gate biased toward
speed (`incident` kind has a short freshness window — claims *decay* if not corroborated in time)
means slow discovery doesn't just delay admission, it silently expires valid claims.

**F4 — The vote itself is invisible to the *agents'* attention loop.** Even with F3 fixed for
humans, the investigating agents are the ones who most often hold the evidence a corroboration
decision needs — and nothing routes "claim #48 contradicts your finding #31, position?" into any
agent's context. This is precisely the Part I delivery problem, applied to votes.

### 11.4 Recommendations

The user's target loop — *stream → "vote needed" reaches every investigator in real time → vote →
only then does it enter main context* — needs **no new mechanism design**. Every piece exists; four
wires are missing. In order:

1. **Close F1 first (safety, small).** Serve edge-token reads a filtered projection —
   `admittedOnly(excludeQuarantined(...))` keyed on the edge scope already present in the auth
   layer — keeping the raw view for the web session. This is the same one-expression composition
   the two existing call sites use. Do this *before* pushing more context to the edge: it is
   incoherent to build a high-fidelity push channel that pushes content the room has voted wrong.
2. **Give the bridge vetting tools (F2).** `stage_claim`, `corroborate`, `contest`, `flag_context` —
   thin wrappers over the existing controllers, with the same server-side actor resolution the
   bridge's other tools use. Safety holds structurally: author-excluded, human-required-in-quorum,
   agent-alone-can-never-decide are all in `quorum.ts`, not in the callers.
3. **Route pending votes through the Part I fabric (F3+F4).** One new derived "attention" line per
   investigator — *claims awaiting your position, items you cited that got flagged* — delivered by:
   tier 0, appended to tool results ("⚠ vote requested: …"); tier 1, the `Stop` hook refusing to let
   an agent conclude while it has cited a now-quarantined seq or left a contradicting claim
   unaddressed; tiers 2/3, immediate `session/prompt` / yielded message. On the web: replace the 1 s
   poll with socket-driven invalidation (the events already arrive on the same page's socket) and a
   room-chrome "votes needed" badge so the panel doesn't have to be open.
4. **Then turn 034 on — shadow first.** Run the gate in report-only mode (log/badge what *would*
   have been excluded) for one release to measure friction against the `incident` kind's
   speed-biased bars, then enable per-org. Enabling it before steps 1–3 would punish exactly the
   people the gate depends on: voters who can't hear that they're needed, feeding decay timers that
   expire honest claims.

One deliberate non-recommendation: do **not** make votes blocking-synchronous for the room feed.
029's design — visible immediately to humans, gated only into *agent* context — is the right
trade-off during an outage; humans reading each other's raw messages in real time is the point of a
war room. The gate protects the model context window, not the humans' eyes.

---

## Sources

- [The 2026-07-28 MCP Specification Release Candidate](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/) — SEP-2260, MRTR, logging deprecation
- [The 2026-07-28 Specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) — 31 events, `additionalContext`, exit codes, `FileChanged`, output caps
- [Cursor Hooks docs](https://cursor.com/docs/hooks) · [Deep dive into the new Cursor hooks](https://blog.gitbutler.com/cursor-hooks-deep-dive)
- [Codex hooks — OpenAI Developers](https://developers.openai.com/codex/hooks) · [Codex CLI Hooks Reference](https://agenticcontrolplane.com/blog/codex-cli-hooks-reference)
- [Everything your team needs to know about MCP in 2026 — WorkOS](https://workos.com/blog/everything-your-team-needs-to-know-about-mcp-in-2026)
- [What is MCP elicitation and sampling?](https://stacktr.ee/blog/what-is-mcp-elicitation) · [MCP 2026-07-28 spec: what changed, what breaks](https://stacktr.ee/blog/mcp-2026-spec-changes)

Part II additions:

- [Claude Agent SDK — Streaming Input](https://platform.claude.com/docs/en/agent-sdk/streaming-vs-single-mode) — long-lived session, async-iterable user messages, interrupts
- [Zed — Agent Client Protocol](https://zed.dev/acp) · [ACP — Agents](https://agentclientprotocol.com/get-started/agents) · [Claude Code via ACP (Zed blog)](https://zed.dev/blog/claude-code-via-acp) · [Bring Your Own Agent to Zed](https://zed.dev/blog/bring-your-own-agent-to-zed)
- [Zed 1.0 external agent support — AgentMarketCap](https://agentmarketcap.ai/blog/2026/04/05/zed-ide-external-agent-support-claude-code-gemini-codex) · [Zed debuts ACP — tessl.io](https://tessl.io/blog/zed-debuts-agent-client-protocol-to-connect-ai-coding-agents-to-any-editor/)
- [Claude Code Plugins complete guide — hidekazu-konishi.com](https://hidekazu-konishi.com/entry/claude_code_plugins_complete_guide.html) · [Plugins: from personal setup to org standard](https://claudefa.st/blog/tools/mcp-extensions/plugins-distribution) · [Claude Code extensions explained — Towards AI](https://pub.towardsai.net/claude-code-extensions-explained-skills-mcp-hooks-subagents-agent-teams-plugins-9294907e84ff)
