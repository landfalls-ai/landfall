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

## Sources

- [The 2026-07-28 MCP Specification Release Candidate](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/) — SEP-2260, MRTR, logging deprecation
- [The 2026-07-28 Specification](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- [Claude Code hooks reference](https://code.claude.com/docs/en/hooks) — 31 events, `additionalContext`, exit codes, `FileChanged`, output caps
- [Cursor Hooks docs](https://cursor.com/docs/hooks) · [Deep dive into the new Cursor hooks](https://blog.gitbutler.com/cursor-hooks-deep-dive)
- [Codex hooks — OpenAI Developers](https://developers.openai.com/codex/hooks) · [Codex CLI Hooks Reference](https://agenticcontrolplane.com/blog/codex-cli-hooks-reference)
- [Everything your team needs to know about MCP in 2026 — WorkOS](https://workos.com/blog/everything-your-team-needs-to-know-about-mcp-in-2026)
- [What is MCP elicitation and sampling?](https://stacktr.ee/blog/what-is-mcp-elicitation) · [MCP 2026-07-28 spec: what changed, what breaks](https://stacktr.ee/blog/mcp-2026-spec-changes)
