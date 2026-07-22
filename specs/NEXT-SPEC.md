# Next spec (seed for /speckit-specify) — 006 edge-agent-consolidation

**The headline feature.** Multiple team members each join the SAME incident with their own favorite
local coding/investigation agent via the **Edge Bridge** (per-participant local MCP over stdio —
`warroom serve` — bridging to the central Landfall incident stream; see `EDGE_AGENT_INTEGRATION.md`).
Each participant + their edge agent gets incident-scoped context and **consolidates** their findings,
evidence, hypotheses, and actions into ONE shared war room + timeline. Built on 005's per-viewer live
canvas.

Must include (per product owner):
- **Actor model**: every timeline entry carries both a `humanActorId` and (when applicable) an
  `agentInstanceId`, so the room knows *who* + *which agent* produced each finding/query/action.
- **Presence + per-member sub-investigations**: who is in the room right now, which edge agent each is
  running, and each member's own sub-investigation trail consolidated back onto the shared timeline.
- **Main-agent awareness + live "who's doing what" summary**: the central Diagnosis Agent is aware of
  every edge agent + person currently in the session and produces a **live per-member activity summary**
  in the stream (a rolling "who is doing what, right now").
- **Per-member sub-tab**: each participant, on joining, gets a sub-tab in the room showing what *they*
  have been doing with their own edge agent (their trail), distinct from the shared canvas.
- **`propose_action`** capability so an edge agent can **initiate a remediation from the member's own
  computer** — propose-only + approval-gated here (execution lands in 007). Read-only-by-default,
  credential-proxied, findings-first (per `EDGE_AGENT_INTEGRATION.md` §5.1/§20).

Guardrails (unchanged): read-only by default + credential proxy + WASM sandbox + approval gate + tenant
isolation; the edge MCP tool set is capability-scoped (no write tool without an approval gate); all data
untrusted. Constitution I/II/IV/V/VI/VII apply.

EXCLUDES: remediation EXECUTION (007), scribe/postmortem (008), comms mirror (009).

Dependency satisfied: 005 delivered the per-viewer live `GET widgets/:id/data` endpoint, so multi-viewer
display enforces scope per viewer. **Before/with 006, close the 005 integration-test gap (T011/T019).**
