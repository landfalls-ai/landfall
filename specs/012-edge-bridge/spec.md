# Feature Specification: Edge Bridge (warroom CLI + stdio MCP)

**Branch**: `012-edge-bridge` | **Created**: 2026-07-23 | **Status**: Implemented
**Input**: The headline edge use case — multiple team members each investigate from their own computer
with their favorite MCP-capable agent; they join a war room and their LOCAL investigation narrates
itself live into the room, seamlessly, from the member's side. (`EDGE_AGENT_INTEGRATION.md` §5.1; the
CLI/stdio-MCP transport deferred by feature 006.)

## User Story 1 — Seamless join + live narration (P1)
A teammate adds `warroom serve` to their agent's MCP config (token + org + incident in env) and starts
working. Their agent gets incident-scoped tools; every tool call posts a presence heartbeat + (for
durable artifacts) a timeline contribution, so the war room shows them present with a live "who's doing
what" line and their findings/proposals on the shared timeline — no extra steps.

**Acceptance**: connecting an MCP agent to `warroom serve` lists the incident tools; calling
`post_finding` heartbeats + posts a finding attributed to the member; `get_brief`/`read_timeline` update
presence only (reads don't spam the timeline); `propose_action` is propose-only.

## Requirements
- FR-001: `warroom` CLI with `serve` (join + stdio MCP), `join` (presence keep-alive), `note`, `leave`.
- FR-002: a minimal, dependency-free **stdio MCP server** (JSON-RPC 2.0) exposing incident tools:
  get_brief, read_timeline, search_context, post_finding, note, propose_action, record_activity.
- FR-003: every tool call **narrates** — a presence heartbeat ("doing") + a contribution for durable
  artifacts (findings/queries/proposals) via the feature-006 `edge/*` contract.
- FR-004: read-only by default; propose-only for actions; humanActorId from the session; stdio only
  (never a public listener); best-effort narration never blocks the agent.
- FR-005: node-testable (the bridge is ESM; tested under `node --test`).

## Success Criteria
- SC-001: an MCP agent connects to `warroom serve` and sees the incident tools; a `post_finding` appears
  on the shared timeline attributed to the member within one poll.
- SC-002: presence + the "who's doing what" summary reflect the member's activity live (heartbeat cadence).
- SC-003: 0 writes/executions from the bridge (propose-only); reads never post timeline noise.

## Assumptions
- Feature 006 server-side consolidation (`edge/*` + presence/summary/sub-tabs + web rendering) is the
  receiving end — the bridge is the local transport that feeds it. No @modelcontextprotocol/sdk dep
  (minimal stdio JSON-RPC implemented in-house).
