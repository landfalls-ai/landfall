# Quickstart: Edge-Agent Consolidation (006)

## Unit (no containers — the gate)
Projection logic (presence / activity summary / member trail + the scope/collision regression):
```
pnpm nx run edge-consolidation:test
```

## In the app
```
pnpm nx serve core-api && pnpm nx serve web
```
Two members (two browser sessions) open the same war room. Each "joins" with their edge agent
(`POST edge/join`), posts findings (`POST edge/contributions`), and heartbeats. Verify:
- **SC-001**: both members' contributions appear on the one shared timeline, attributed (member + agent).
- **SC-002/003**: the presence roster shows both + which agent; the activity summary names what each is
  doing; a silent member goes `away` after the staleness window.
- **SC-004**: each member's sub-tab shows only their own trail; the shared timeline shows the union.
- **SC-006/007**: a post to another incident is rejected; a colliding agentInstanceId is rejected; an
  `action` contribution is stored propose-only (needs approval), never executed.

## Edge Bridge (follow-up)
The `warroom serve` local MCP (stdio) binary calls exactly the `edge/*` contract above; not shipped in
this feature (contract-first, `EDGE_AGENT_INTEGRATION.md` §5.1).
