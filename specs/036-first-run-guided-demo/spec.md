# Feature 036 — First-run guided demo (solve a real incident before inviting anyone)

**Status:** Clarified, spec-complete — no `plan.md` / `tasks.md` yet. See "How to take this forward".
**Branch:** `036-first-run-guided-demo`
**Traces to:** PRODUCT_PLAN §3 (core user journey), §13 (simulation/eval harness), §10 (success metrics).
**Builds on:** 022 (CTF live demo — the incident + flag chain, and the LocalStack + `aws` CLI hunt
mechanism this spec now reuses directly), 019c-2 (demo seeding on org creation), 012/021 (edge
bridge + magic-link MCP join), 004/013 (diagnosis agent + AWS/CloudWatch read adapters), 003/005
(dashboard engine + live canvas), 026 (chat-reactive agent), 007 (approval-gated remediation), 031
(human-readable incident id), 008 (postmortem), 035 (AWS Path C — the EC2 app instance this
feature's hosted LocalStack runs alongside).

---

## The problem this solves

A new user who has just created an organization has nothing to look at and nothing to do. The
product's thesis — *humans and agents investigate together in one conversation, and the dashboard
builds itself from what they find* — is impossible to convey with an empty room and a "invite your
team" button. Explaining it costs more than showing it, and asking someone to invite colleagues
before they understand the product inverts the order of persuasion.

So: the first thing a new user does is **solve a real incident, with an agent, in a war room** —
and only after that does the product mention teammates.

## The core insight: this is choreography, not capability

Nearly everything needed is already shipped:

| Piece | Where it already lives |
|---|---|
| A realistic incident with a genuine root-cause chain | **022** — CloudFront-5xx + planted flags: `deploy-correlation` → `scaled-to-zero` → `crash-loop` → `root-cause-env` (`DB_POOL_MAX=0`) |
| A real, AWS-API-compatible sandbox to investigate against | **022** — LocalStack, seeded via `pnpm nx run simulation:ctf` |
| Seeding a demo incident when an org is created | **019c-2** — `onboarding.controller.ts` → `incidents.seedDemoIncidents()`, behind `SEED_DEMO_INCIDENTS` |
| An investigator that reasons and calls tools | **004/013** — `libs/diagnosis-agent`, plus the AWS/CloudWatch read-adapter path LocalStack is API-compatible with |
| The user's own coding agent joining an incident | **012/021** — `landfall` CLI + stdio MCP, magic-link join, realtime sync |
| A canvas that materializes from findings | **003/005** |
| An agent that answers questions in chat | **026** |
| Propose-only remediation behind a human gate | **007** |
| A postmortem written for free | **008** |
| A place to host a public LocalStack instance | **035** — the existing dev EC2 app instance |

**This feature adds no new investigation or remediation mechanics, and the spec should forbid it
from doing so.** Its whole substance is sequencing, framing, and progressive disclosure over the
above. Stated as a hard constraint because the obvious failure mode is a "demo mode" that quietly
grows into a second, divergent implementation of the product — scripted, prettier, and slowly
untrue.

## The decision that shapes everything: where the demo's data comes from

**This section reverses an earlier draft's decision — recorded here rather than silently
overwritten, because the earlier reasoning was sound on its own terms and the reversal is a
deliberate product call, not a correction of an error.**

An earlier draft of this spec rejected reusing 022's LocalStack + `aws` CLI mechanism directly,
reasoning that requiring local infrastructure before a user's first insight defeats the purpose of
a first-run demo, and proposed serving the demo's telemetry from an in-process, server-side
simulated signals source instead — nothing to install, works on first login.

**That reasoning is overturned.** The value of watching an agent — and specifically *your own*
agent, via MCP — genuinely query real (LocalStack-emulated) AWS APIs and converge on a real root
cause is worth the extra setup step. An in-process simulation, however faithfully it reuses the
same read path, can't be independently poked at, re-queried, or verified by a skeptical user the
way a real CTF-style investigation can — and that verifiability is itself part of what makes the
product's pitch credible.

**Decision: host one publicly-reachable LocalStack instance**, on the same EC2 app instance
already running the platform's other containers (035), pre-seeded with the 022 scenario. The
guided demo walks a new user through two required setup steps before anything investigative
happens:

1. **Connect the AWS CLI**: the wizard shows the exact commands to point the user's own `aws` CLI
   at the hosted LocalStack endpoint (dummy `test`/`test` credentials — the same convention
   LocalStack Community already uses in this repo's local dev/CI setup), then confirms
   connectivity with a live check against the seeded scenario.
2. **Connect a coding agent**: the existing copy-pasteable `landfall` CLI command (021 magic-link
   MCP join) — a live indicator flips once the user's own agent actually joins the room as a named
   participant.

**The investigation does not start until both connections are confirmed live.** This is a hard
gate, not two independently-optional niceties — see US3 below, which is promoted to P1 for exactly
this reason. The wizard narrates each step as it happens (LocalStack reachable? CLI profile
responding against the seeded scenario? Agent joined and named in the room?) before handing off to
the investigator, and continues narrating once the investigation is live (see US2/US4).

Consequences worth stating plainly:

1. **This reverses the earlier zero-install promise.** The user now installs/configures the `aws`
   CLI and a profile before their first insight. Accepted deliberately: authenticity and "this is
   real, not scripted" out-teaches frictionlessness here.
2. **"Connect your agent" is now two required connections, not one** — the 021 magic-link MCP join
   *and* a real LocalStack/AWS-profile connection, gating investigation start together. (An
   earlier draft called conflating these "the most likely way this feature goes wrong" — this
   revision embraces exactly that merge, deliberately, not by accident: the whole point is the
   user's own agent and the user's own CLI both touching the same real incident.)
3. **Shared, not per-tenant — a real, named limitation.** One LocalStack instance, one seeded
   scenario, at a time. This does not yet support two users running the guided demo concurrently
   without observing or disturbing each other's investigation state. Acceptable for now given the
   project's current interim, single-instance-per-environment posture (matches 035's AWS Path C
   scope) — but it is a limitation to design around explicitly if/when concurrent demo usage
   becomes real, not something to discover in production. `/speckit.plan` should record the
   options considered (per-demo ephemeral LocalStack containers, a request queue, etc.) even if it
   defers building them.
4. **New exposure surface.** A publicly-reachable LocalStack instance answering to default dummy
   credentials is reachable by anyone who finds the endpoint, not only guided-demo users.
   LocalStack itself holds no real data and no real cloud access, so the blast radius is bounded to
   "someone pokes at a fake sandbox" — but unbounded API calls against a public endpoint are still
   a real cost/abuse vector, the same category of concern this project already hardened the
   magic-link/register endpoints against (rate-limiting, allowlisting). `/speckit.plan` must
   design a concrete guardrail here (at minimum: Caddy-level rate limiting on the LocalStack port,
   matching the existing per-IP pattern), not leave the endpoint bare.

## User stories

### US1 — A seeded demo incident exists the moment the org does (P1)

On first organization creation, seed exactly **one** narrative demo incident — not the three
ambient ones `buildDemoIncidents()` currently produces, which are scenery rather than a story. It
carries the 022 root-cause chain and is tagged, at the event level, as synthetic. The same
creation step (re-)seeds the shared LocalStack instance with the 022 scenario's planted flags if
they aren't already live.

### US2 — A wizard that frames the situation, then narrates connection and handoff (P1)

Progressive disclosure, in this order: *here is your environment* → *here is what appears to be
wrong* → *this is a simulated incident, safe to explore* → *connect your CLI and your agent* →
*both connected — entering the war room*. The wizard's job ends at the war-room door; it must not
narrate the investigation's findings itself, only the setup/connection steps leading to it. **US2
now includes narrating the two connection steps from US3** (LocalStack reachable, agent joined) —
they are not a separate, silent gate the user has to guess their way through. **"Invite your team"
is not shown yet.**

### US3 — Connect your CLI and your coding agent; the investigation begins only once both are live (P1 — promoted from P2: this is now a hard gate, not an optional enhancement, and is where the thesis lands)

Two guided, required steps, both confirmed live before the investigator starts:

1. **AWS CLI / LocalStack** — copy-pasteable setup commands pointing the user's own `aws` CLI at
   the hosted LocalStack endpoint; a live connectivity check confirms it before proceeding.
2. **Coding agent / MCP** — the copy-pasteable `landfall` CLI command (021 magic link); a live
   indicator flips once the user's own agent joins the room as a named participant.

Only once **both** show connected does the investigator begin. The moment the user sees their own
CLI querying real (LocalStack-emulated) infrastructure *and* their own coding agent appear as a
named participant, converging on the same incident, is the single most persuasive moment in the
product — everything else in this feature is setup for it.

### US4 — Converge, propose a fix, then reveal the team (P2)

The investigator narrows to the root cause through the ordinary read path against the seeded
LocalStack scenario, with provenance on each claim; the canvas shows the evidence; a remediation
is **proposed** through the 007 gate and dry-run only. When the user approves (or dismisses) it,
the postmortem drafts itself, the demo incident is auto-archived (FR-012) — and *then* the product
surfaces "invite your team".

US1+US2+US3 together deliver the full first-run story; US3's dual-connection gate is what makes it
real rather than scripted.

## Functional requirements

- **FR-001** Seeding is idempotent and scoped to the creating tenant; a second org creation never
  reuses or leaks the first's demo incident. (The shared LocalStack scenario itself is not
  tenant-scoped — see Decision consequence 3 above; this FR is about the *incident/timeline* data,
  which is.)
- **FR-002** The demo incident is marked synthetic in its **timeline events**, not only in UI
  chrome, so every downstream projection (feed, canvas, postmortem, agent context) can distinguish
  it without inspecting presentation state.
- **FR-003** The investigator reaches the root cause through the ordinary AWS/CloudWatch read-
  adapter path (002/013) pointed at the hosted LocalStack endpoint — no scripted answers, no
  hardcoded conclusion in the agent, no special-casing for "demo mode" inside the agent itself.
- **FR-004** Remediation is propose-only, via the dry-run `SimulationWriteAdapter`. Nothing in the
  demo executes a state-changing action against LocalStack or anything else.
- **FR-005** The wizard is skippable and re-runnable, and skipping it never leaves the org in a
  half-seeded state.
- **FR-006** "Invite teammates" is not surfaced until US4 completes or the user explicitly skips.
- **FR-007** The incident is referenced by its 031 `{org} {number}` id. No raw UUID is ever shown.
- **FR-008** Disabled by default in production via config, matching today's `SEED_DEMO_INCIDENTS`
  posture.
- **FR-009** *(new)* Investigation MUST NOT start until both the LocalStack/CLI connection and the
  MCP agent-join connection are confirmed live; the wizard blocks and narrates whichever
  connection is still pending.
- **FR-010** *(new)* The wizard MUST provide copy-pasteable, exact commands for both connection
  steps (CLI profile/endpoint configuration; `landfall` CLI join command), verified against the
  actual hosted LocalStack endpoint and the actual magic-link URL for this incident — no
  placeholder values the user has to fill in themselves.
- **FR-011** *(new)* The publicly-reachable LocalStack endpoint MUST be rate-limited (at minimum,
  matching the existing Caddy per-IP pattern already applied to the magic-link/auth endpoints) —
  it is a real, unauthenticated, internet-reachable service and must not become an open cost/abuse
  vector.
- **FR-012** *(new — resolves open question 3)* The demo incident is auto-archived once US4
  completes, or immediately if the wizard is skipped at any point (FR-005) — never left active
  indefinitely, and never requiring a manual user action to clean up. Archived means removed from
  the active incident list but retained (postmortem, audit trail, timeline) exactly like any other
  archived incident — no special deletion path.
- **FR-013** *(new — resolves open question 4)* The demo incident is excluded from all org-level
  metrics (019b MTTR/MTTA and any other aggregate) by its synthetic event tag (FR-002) — with no
  "unless explicitly included" exception; org metrics are real-data-only, full stop.

## Success criteria

- **SC-001** *(revised — the "no user-installed dependencies" claim no longer holds; see Decision)*
  From "organization created" to "both connections confirmed and the agent has posted its first
  evidenced finding" within a bounded, tested setup time — exact budget to be set in `/speckit.plan`
  once the real CLI-configuration UX is prototyped (the earlier 60-second budget assumed zero
  install steps, which is no longer true).
- **SC-002** A user who completes US3 has their own agent visible as a named participant (024
  identity: display name + kind, never a UUID) **and** their own CLI's connectivity to LocalStack
  independently verifiable (e.g. they can run their own `aws` command against it and see the
  seeded scenario).
- **SC-003** The demo incident is distinguishable from a real one by an automated check over the
  event stream alone.
- **SC-004** Zero state-changing actions executed during the demo, provable from the audit trail.
- **SC-005** Skipping at any step leaves a consistent org: no orphaned incident, no stuck wizard,
  no dangling LocalStack scenario state attributed to nobody.

## Guardrails

- **Synthetic context must never be mistakable for real.** This is the same hazard 034 is about
  from the other direction: unearned context that reads as trustworthy. Tag it in the event stream,
  and keep it out of every org-level metric (019b MTTR/MTTA and any other aggregate) — no exception
  (FR-013).
- **The approval gate is not relaxed for the demo.** A demo that "just fixes it" teaches precisely
  the wrong mental model of a product whose central promise is that agents propose and humans
  decide (Principle V).
- **Tenant isolation applies unchanged to incident/timeline data** — the demo incident is ordinary
  tenant data under RLS, not a special path. (The shared LocalStack instance itself is explicitly
  *not* tenant-isolated — see Decision consequence 3 — which is why it holds no real credentials
  and no real data by construction.)
- **The public LocalStack endpoint is rate-limited and monitored** (FR-011) — it is new,
  unauthenticated, internet-reachable surface area, and must be treated with the same seriousness
  as any other public endpoint on this deployment, not waved off because "it's just a sandbox."

## Non-goals

- **Not a separate track from 022 anymore — it's 022's mechanism, hosted and guided.** The earlier
  draft framed this as fully independent of 022 ("the CTF game stays as-is for dev machines"); this
  revision reuses 022's LocalStack + CLI hunt directly, guided and hosted for a first-run
  production user instead of run locally by a developer. 022 itself is unaffected and keeps working
  the same way for dev-machine/live-demo use.
- Not a product tour or tooltip layer. If the room needs annotating to be legible, the room is the
  problem.
- Not multiplayer. Inviting teammates is deliberately *after* this feature.
- No new agent capability, no new remediation adapter, no new canvas widget type.

## Clarifications

### Session 2026-07-30

All five original open questions are now resolved — `/speckit.plan` can proceed without a further
`/speckit.clarify` pass.

1. ~~Scripted or genuinely agentic?~~ **Resolved: genuinely agentic.** The investigation runs
   against a real, LocalStack-emulated AWS API — there is no in-process simulation left to script
   against.
2. ~~Is connecting an agent (US3) required to finish, or optional?~~ **Resolved: required**, and
   so is the CLI/LocalStack connection — both gate investigation start (FR-009).
3. **What happens to the demo incident afterwards?** → **Resolved: auto-archived** once US4
   completes, or immediately on skip (FR-012) — never a manual cleanup step, never left active
   indefinitely.
4. **Does it count in org metrics?** → **Resolved: excluded**, unconditionally (FR-013) — more
   honest than a populated-looking dashboard built on synthetic data.
5. **One canonical scenario, or a choice?** → **Resolved: one canonical scenario.** Matches the
   shared-LocalStack capacity constraint (Decision consequence 3) — a per-scenario choice would
   require solving concurrent-instance capacity first, which is explicitly deferred. Revisit if/when
   that capacity work happens.

## How to take this forward

This is intentionally **spec-only**: no `plan.md`, no `tasks.md` yet. All five original open
questions are resolved (see Clarifications above) — the next step is `/speckit.plan` directly, no
further `/speckit.clarify` pass needed. Note that the autopilot's spec-scan claims a spec only
when it has unchecked tasks or is BRIEF-only, so this directory will **not** be picked up by a
worker as-is until `tasks.md` exists.

`/speckit.plan` must design the rate-limiting guardrail (FR-011) and record the concurrent-demo-
usage tradeoff (Decision consequence 3) even though the latter is explicitly deferred, not solved.
Ship US1+US2+US3 as the first slice; US4 (including the FR-012 auto-archive) can follow once the
connection gate itself is proven out.

## Numbering note

`035` was double-claimed: `035-durable-config-store` was committed on the autopilot's PR #128 branch,
while `CLAUDE.md` named `035-secured-aws-infra` as the active plan though it was committed nowhere.
This feature took `036` to avoid a third collision. The underlying cause is that the autopilot
allocates numbers from `main`, which cannot see in-flight or uncommitted work — worth fixing
separately.

**RESOLVED** when the PR #128 work was rebased onto `main`: it became
`specs/041-durable-config-store/`, and `035-secured-aws-infra` keeps `035`. The same collision hit its
migration — `0013_integration_configs` vs. 037's `0013_password_auth` — renumbered to `0017`. Both are
the same root cause and it recurred at a second layer, so the fix is worth doing: number allocation
must consider open branches, not just `main`.
