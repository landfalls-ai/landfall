# 033 — Buzz integration (BRIEF, pre-spec seed)

Status: **BLOCKED — spec not yet written.** See "Blocking unknown".

Goal: Landfall agents post into [Buzz](https://buzz.xyz), Buzz dispatches into Landfall over
**ACP**, and incident dashboards surface on the Buzz canvas.

## What Buzz is (researched 2026-07-27)

Block's (Jack Dorsey) open-source Slack/GitHub rival, launched ~2026-07-21, Apache-2.0 at
`github.com/block/buzz`. Built on **Nostr**: every action — message, reaction, workflow step,
canvas update, huddle — is a cryptographically signed Nostr event identified by a **kind
integer**. Agents are first-class with their own secp256k1 keypairs, explicitly *not* vendor
API keys ("agent identity isn't tied to a platform account or an API key managed by a vendor").

**API surface.** NIP-29 over WebSocket is primary. HTTP is narrow: `POST /events`,
`POST /query`, `POST /count`, `POST /hooks/{id}` (workflow webhooks), Blossom media
(`PUT /media/upload`, 50 MB), git smart-HTTP, `/.well-known/nostr.json` (NIP-05).

**Auth.** NIP-42 challenge/response on WS (±60 s tolerance); NIP-98 signed `kind:27235` for
HTTP. Channel membership is the only permission gate, enforced at every relay operation.
Roles: Owner, Admin, Member, Guest, Bot. 14 scopes.

## Why this is cheap: two things already exist

**1. `buzz-acp` is exactly the bridge we'd otherwise build.**

    Buzz Relay --WS--> buzz-acp --stdio (ACP/JSON-RPC)--> Agent

It authenticates via NIP-42, discovers channels over REST, queues @mention events per channel
(at most one prompt in-flight per channel), and batches into `session/prompt`. ACP here is the
**Agent Client Protocol** (Zed/JetBrains; JSON-RPC 2.0 over stdio) — not to be confused with
IBM/BeeAI's Agent Communication Protocol.

Consequence: Landfall does not build a bridge. It ships an **ACP agent binary** that `buzz-acp`
spawns. ACP is stdio/subprocess, so `landfall-acp` runs where `buzz-acp` runs and calls Landfall
over HTTP — structurally the same shape as the feature-012 edge bridge (a stdio MCP server).
Reuse that skeleton.

**2. Buzz's event kinds map onto our model almost 1:1.**

| Buzz kind | Landfall equivalent |
|---|---|
| `KIND_WORKFLOW_APPROVAL_REQUESTED` (46010) / `GRANTED` (46011) / `DENIED` (46012) | the 007/009 approval gate |
| `KIND_APPROVAL_GRANT` (46030) / `DENY` (46031) | approval commands |
| `KIND_JOB_REQUEST` (43001) → `ACCEPTED` (43002) → `PROGRESS` (43003) → `RESULT` (43004) / `ERROR` (43006) | investigation lifecycle |
| `KIND_AUDIT_ENTRY` (48001) | hash-chained audit |
| `KIND_AGENT_PROFILE` (10100), `KIND_MANAGED_AGENT` (30177), `KIND_PERSONA` (30175) | feature-024 named identity, `agentInstanceId` |
| `KIND_STREAM_MESSAGE_V2` (40002) | `agent.message` timeline events |

The approval-gate alignment is the strongest argument for the whole integration: a Landfall
remediation proposal can surface as a **native Buzz approval request**, and a human approves in
Buzz without weakening Principle V (agents propose, never write unattended).

## The expectation gap: canvas is NOT a widget system

`KIND_CANVAS (40100)` is documented in `buzz-core/src/kind.rs` as *"Shared document for a
channel"*; VISION.md calls it *"a shared document per channel. Read and write via the desktop or
MCP tools."* **One document per channel. No widget primitive, no layout model, no data
descriptors.**

That is structurally different from Landfall's dashboard — a portable `widgets + layout + data
descriptors` spec rendered by a typed renderer with data resolved per-viewer through a
guardrailed proxy. Landfall widgets cannot be posted natively; nothing on the Buzz side renders
them. Options, best-first:

1. **Render to markdown** (tables + mermaid) into the canvas doc — works today, degrades
   gracefully, loses interactivity. *Recommended for v1.*
2. **Render to a static image** via Blossom and embed — best fidelity, fully dead.
3. **Deep-link back to the live Landfall canvas** — preserves interactivity *and* the per-viewer
   data guardrail. *Recommended for v1, paired with 1.*
4. **Define a `landfall.widget` kind** — matches Buzz's own extensibility story ("New message
   type? New kind integer"), but useless until a Buzz client renders it. That's an upstream PR
   to Buzz, not a Landfall feature.

## Proposed slices

- **US1 outbound** — Landfall agents post incident lifecycle + findings to a Buzz channel. New
  pure `libs/buzz-bridge` + core-api module. Real egress **default-OFF, credential-gated**, with
  a dry-run adapter otherwise — the same pattern as 028 (Slack/PagerDuty).
- **US2 inbound** — `landfall-acp` binary so Buzz dispatches into Landfall. **Read-only first,
  default-deny**, mirroring 030's mobile MCP gateway.
- **US3 canvas** — publish the incident dashboard as markdown + deep link (options 1 + 3).

## Blocking unknown (why this is parked)

1. **ACP is local-only, not HTTP-invokable.** ACP (Agent Client Protocol) is stdio/subprocess by
   design — `buzz-acp` spawns the agent binary as a child process and speaks JSON-RPC over its
   stdin/stdout. There is no network transport a hosted, multi-tenant Landfall service can call
   into; `buzz-acp` must run colocated with (or spawn) the agent, not the other way around. That
   breaks the assumption in "Why this is cheap" above (`landfall-acp runs where buzz-acp runs`) for
   Landfall's actual deployment shape — a stateless, horizontally-scaled service, not a
   long-lived local process per Buzz channel. Until Buzz (or ACP itself) exposes a remote/HTTP
   invocation path, US2 (inbound) cannot be built without standing up out-of-band host
   infrastructure per tenant, which is out of scope. **This blocks the whole integration**, not
   just US3.

2. **The canvas content schema is not published.** `ARCHITECTURE.md` names the kind but gives no
   JSON schema or tag structure, and GitHub code search requires auth. Before US3 is specified we
   must read the Rust source or probe a running instance. Do not guess a payload format.

## Hard dependency

Every Landfall agent needs a Buzz secp256k1 keypair, and key custody is a secrets problem. That
lands on `specs/NEXT-SPEC.md` open item #1 — the durable **Vault-backed `ConfigStore`**. The
shipped `InMemoryConfigStore` loses keys on restart, so **US1 cannot ship production-ready until
that exists**. Sequence deliberately.

## Sources

- https://block.xyz/inside/introducing-buzz-where-humans-and-agents-work-together
- https://github.com/block/buzz — `ARCHITECTURE.md`, `VISION.md`, `crates/buzz-core/src/kind.rs`
- https://agentclientprotocol.com/get-started/introduction
- https://techcrunch.com/2026/07/21/jack-dorsey-is-taking-on-slack-with-buzz-a-group-chat-platform-for-teams-and-their-ai-agents/
