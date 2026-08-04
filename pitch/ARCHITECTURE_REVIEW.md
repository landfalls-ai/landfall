# Landfall — Code & Architecture Review (2026-08-03)

Companion to `landfall-investor-pitch.pptx`. This review grounds every claim in the deck
against the actual code, and lists what to say — and not say — in diligence.

## Scale snapshot

| Metric | Value |
|---|---|
| TypeScript | ~95K lines across 870 files |
| Apps / libs | 7 apps, 31 libs (pnpm + Nx, NestJS + React) |
| Spec-driven features | 47 (`specs/NNN-*`, each with spec/plan/tasks artifacts) |
| Tests | ~130 unit + ~61 integration spec files (Testcontainers-backed CI) |
| DB migrations | 23 (Prisma/Postgres) |
| Deployment | `dev` live on AWS (`dev.landfalls.ai`), Terraform-only path alongside Vercel/Fly and K8s/Helm |

Weight is concentrated in `apps/core-api` (~41K LOC, 39 NestJS modules) — a deliberate
modular monolith. `apps/gateway`, `apps/billing`, `apps/landing` are stubs.

## What is genuinely strong

**1. The event-sourced core.** `TimelineEvent` is an append-only store with
`@@unique([incidentId, seq])` as the concurrency control; incident state is an explicit
projection (`apps/core-api/src/incidents/incidents.service.ts`). Replay, audit, reconnect
resync, and postmortem generation all fall out of one design decision. The realtime layer
(Socket.IO + Redis adapter) uses the event store as its reconnect log — the right design.

**2. Tenant isolation is DB-enforced, not app-convention.** 18 tables carry
`FORCE ROW LEVEL SECURITY` with per-tenant policies; every tenant read/write goes through
`withTenant` (`libs/persistence/src/tenant/with-tenant.ts`), UUID-validated and
parameter-bound. Verified by dedicated RLS integration tests and a 12-case adversarial
battery (feature 043) that asserts byte-identical refusals.

**3. Human control is structural, not procedural.** The remediation approval gate
(`libs/remediation/src/guard.ts`) is 17 lines of pure code: no human approval → no
execution; editing a proposal invalidates its approval (version binding); state is
re-derived from the timeline so a client can't forge it. Likewise the vetting layer
(`libs/vetting`): `meetsCorroborationQuorum` hard-codes `humanSupporters >= 1` — a quorum
of agents *structurally cannot* quarantine a human's finding. These are the safety claims
in the pitch, and they are enforced in one place each, with tests that assert the
structure, not just the behavior.

**4. The context-vetting differentiator is the most mature feature.** Flag → vote →
quarantine (hide-not-delete) is fully wired: enforced at both agent-context boundaries
(diagnosis + chat-reaction), in the room feed, in the web UI, and in the MCP read path.
11 test files. Always on, no flag.

**5. The edge (BYOA) bridge is real.** OAuth 2.1 + PKCE CLI, magic-link tickets that are
single-use via event-sourced redemption (no new tables), 11 MCP tools including artifact
upload to S3 with server-side policy. The pasted onboarding snippet is a fixed template —
a room name cannot become prompt injection.

**6. The manager brief is deterministic by construction.** `libs/mcp-gateway/src/brief.ts`
runs no model: an allow-list of named projections with fixed templates, every element
classed established / working-theory, quarantined content filtered *before*
classification. Full OAuth 2.1 authorization-server handshake exercised against the real
MCP SDK client in integration tests.

**7. Engineering discipline as an asset.** Spec-first workflow with recorded deviations,
schema comments that explain invariants, honest default-off flags on internet-facing
surfaces, structural tests ("this file constructs no registry and reads no credential").
This is diligence-friendly code.

## Honest gaps (know these before a partner meeting)

**Maturity of pitched features:**
- **Voice is simulated end-to-end.** The consent gate, transcript correlation, and
  timeline folding are real; there is no SFU and no STT — `SimulatedMediaServerAdapter`
  is hard-coded. Roadmap item, not shipped capability. Do not demo voice.
- **"11 integrations" needs the footnote:** 11 providers are connectable and
  credential-verified; **2** (CloudWatch, Datadog) are deep-queryable by the agent and
  canvas today.
- **The diagnosis agent is thin** (~560 LOC on Strands SDK) and its default data source
  is a recorded scenario fixture; live mode + Bedrock is the deploy config, not the code
  default. The dashboard/WASM machinery around it is much deeper than the agent itself.
- **The MCP manager connector has never been exercised by a real assistant** — the live
  three-client matrix (Claude mobile/desktop, ChatGPT) is explicitly-unchecked operator
  work (spec 042, T059–T067).

**Operational robustness (single-node truths):**
- Outbox `seq` allocation is racy (`MAX(seq)+1`, no unique constraint) and the relay
  worker has no locking/leader election — N replicas publish N×. At-least-once is the
  stated contract, but this needs fixing before real horizontal scale.
- Projection refresh refolds the full timeline on every append (O(n²) over an incident's
  life) inside the write tx; the `IncidentMetrics.lastSeq` column exists precisely to make
  this incremental.
- The audit hash chain can fork under concurrent writes (documented in-code), producing
  false tamper positives.
- No leader election anywhere; 4 `@Cron` jobs assume a single node.

**Coverage:**
- `apps/web` (~13K LOC) has ~10 test files and one Playwright smoke test.
- `libs/events` (the outbox — the most critical least-tested code) and
  `libs/observability` (includes the audit chain) have no unit specs.

None of these are architectural flaws — the designs anticipate the fixes (the columns and
constraints they need already exist or are named in comments). They are the correct
contents of a seed round's "hardening" workstream, and the deck's roadmap treats them
that way.

## Pitch guidance derived from this review

Claim confidently: consolidated room, BYOA via MCP, vetted/merged shared context with
human supremacy, approval-gate-always, event-sourced replayability, DB-enforced
multi-tenancy, live on AWS, deterministic manager brief.

Qualify: voice ("architected, GA in 6 months"), integrations ("11 connectable, deep
telemetry on CloudWatch + Datadog, expanding"), diagnosis depth ("evaluated on
deterministic scenario cassettes; live telemetry is the default in deployment config").

Never claim: production customers, autonomous remediation, real-time voice today.
