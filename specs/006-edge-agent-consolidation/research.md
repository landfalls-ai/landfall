# Research: Edge-Agent Consolidation (006)

## D1 — Actor model: extend the event, not the schema
**Decision**: Carry `humanActorId` + `agentInstanceId` (+ `edgeAgentLabel`) in the **event payload** of
edge contributions, alongside the existing `actorType`/`actorId` on `TimelineEventDto`. Append via
`IncidentsService.appendEvent(slug, incidentId, {type, expectedSeq, payload}, actor)` with `actor` =
the member's session subject (human). **Rationale**: additive, no migration, reuses RLS + optimistic
concurrency + realtime fan-out + audit. **Rejected**: new columns/tables (migration + duplicates the
event store); a separate participants table (breaks event-sourcing, Constitution IV).

## D2 — Presence + activity summary as projections
**Decision**: New timeline event types `edge.participant.joined` / `.heartbeat` / `.left` and
`edge.finding` / `edge.query` / `edge.hypothesis` / `edge.action.proposed`. Presence = fold of
join/heartbeat/leave with a **staleness window** (default 45s; heartbeat every ~15s). Activity summary =
latest meaningful contribution per present participant. Both are **pure functions** in
`libs/edge-consolidation` over the event list. **Rationale**: reconstructable, testable without
containers, no mutable store (IV). **Rejected**: a Redis presence set (extra infra + a second source of
truth); server-held in-memory roster (not multi-node safe, lost on restart).

## D3 — Edge grant = incident-scoped session capability (no new identity)
**Decision**: A member joins with their existing authenticated session; `POST edge/join` issues a unique
`agentInstanceId` (server-generated) bound to (tenant, incident, humanActorId). Contributions must carry
a valid agentInstanceId for that member+incident; the guard is the existing `PoliciesGuard`
`member`+`organization` check; incident scoping is enforced by the route + tenant. **Rationale**:
buy/adopt (I), reuses authz; the grant is naturally read-only + approval-gated for writes.
**Rejected**: minting new per-agent JWTs/OAuth clients now (heavier; the stdio-MCP bridge can layer a
token later per `EDGE_AGENT_INTEGRATION.md` §5.2); trusting a client-supplied humanActorId (spoofable —
humanActorId comes from the verified session, never the body).

## D4 — Contract-first; CLI/stdio-MCP deferred
**Decision**: Implement the **server HTTP contract** the Edge Bridge calls; defer the `warroom serve`
binary + stdio MCP packaging. **Rationale**: lets 006 be tested end-to-end server-side now; the transport
is thin and documented (§5.1/§20). **Rejected**: building the CLI now (large, and the value is the
consolidation semantics, not the transport).

## D5 — Injection & scope safety (unchanged guardrails)
**Decision**: Edge-posted content is untrusted data; it is stored + displayed but never interpreted as
instructions; reads stay incident-scoped + credential-proxied (reuse 002/005); writes/executions are
absent (propose-only). A security regression asserts: cross-incident post rejected, agentInstanceId
collision rejected, proposed action never carries an execution effect. **Rationale**: Constitution II/V.
