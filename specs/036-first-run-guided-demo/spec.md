# Feature 036 — First-run guided demo (solve a real incident before inviting anyone)

**Status:** Spec only — deliberately no `plan.md` / `tasks.md` yet. See "How to take this forward".
**Branch:** `036-first-run-guided-demo`
**Traces to:** PRODUCT_PLAN §3 (core user journey), §13 (simulation/eval harness), §10 (success metrics).
**Builds on:** 022 (CTF live demo — the incident + flag chain), 019c-2 (demo seeding on org
creation), 012/021 (edge bridge + magic-link MCP join), 004/013 (diagnosis agent), 003/005
(dashboard engine + live canvas), 026 (chat-reactive agent), 007 (approval-gated remediation),
031 (human-readable incident id), 008 (postmortem).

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
| Seeding a demo incident when an org is created | **019c-2** — `onboarding.controller.ts` → `incidents.seedDemoIncidents()`, behind `SEED_DEMO_INCIDENTS` |
| An investigator that reasons and calls tools | **004/013** — `libs/diagnosis-agent` |
| The user's own coding agent joining an incident | **012/021** — `landfall` CLI + stdio MCP, magic-link join, realtime sync |
| A canvas that materializes from findings | **003/005** |
| An agent that answers questions in chat | **026** |
| Propose-only remediation behind a human gate | **007** |
| A postmortem written for free | **008** |

**This feature adds no new investigation or remediation mechanics, and the spec should forbid it
from doing so.** Its whole substance is sequencing, framing, and progressive disclosure over the
above. Stated as a hard constraint because the obvious failure mode is a "demo mode" that quietly
grows into a second, divergent implementation of the product — scripted, prettier, and slowly
untrue.

## The decision that shapes everything: where the demo's data comes from

022's game requires **LocalStack** — `pnpm nx run simulation:ctf` plants flags there, and
participants hunt with a dedicated `aws` profile against it. That is right for a dev machine and
wrong here: this feature triggers when *any* user creates their first organization, including on a
hosted deployment where they have no LocalStack, no Docker, and no AWS profile. Requiring someone
to install infrastructure before their first insight defeats the entire purpose.

**Decision: the demo's telemetry is served by a server-side simulated signals source.**
`libs/simulation` already generates the canonical series (`TelemetrySimulator`, `ScenarioRunner`,
`scenarios`). Register it as an ordinary `PluginRegistry` source so the diagnosis agent queries it
through the **same** read path as Datadog or CloudWatch (002/013), with no special-casing in the
agent.

Two consequences worth stating plainly:

1. **Nothing is installed on the user's machine to see the demo.** The war room, the agent, and the
   canvas all work on first login.
2. **"Connect your agent" becomes the 021 magic-link MCP join, not 022's AWS-profile hunt.** These
   are different mechanisms and conflating them is the most likely way this feature goes wrong. The
   edge bridge shares *incident context*; it never hands out cloud credentials.

## User stories

### US1 — A seeded demo incident exists the moment the org does (P1)

On first organization creation, seed exactly **one** narrative demo incident — not the three
ambient ones `buildDemoIncidents()` currently produces, which are scenery rather than a story. It
carries the 022 root-cause chain and is tagged, at the event level, as synthetic.

### US2 — A wizard that frames the situation, then gets out of the way (P1)

Progressive disclosure, in this order: *here is your environment* → *here is what appears to be
wrong* → *this is a simulated incident, safe to explore* → *enter the war room*. The wizard's job
ends at the war-room door; it must not narrate the investigation itself. **"Invite your team" is
not shown yet.**

### US3 — Connect your own coding agent and watch it join (P2 — but this is where the thesis lands)

A copy-pasteable `landfall` CLI command (021 magic link) and a live indicator when the user's agent
actually joins. The moment the user sees *their own* Claude Code appear as a named participant
alongside the investigator is the single most persuasive second in the product. Everything else in
this feature is setup for it.

### US4 — Converge, propose a fix, then reveal the team (P2)

The investigator narrows to the root cause with provenance on each claim; the canvas shows the
evidence; a remediation is **proposed** through the 007 gate and dry-run only. When the user
approves (or dismisses) it, the postmortem drafts itself — and *then* the product surfaces
"invite your team".

US1+US2 alone deliver a coherent first-run story. US3 is the one that teaches the concept.

## Functional requirements

- **FR-001** Seeding is idempotent and scoped to the creating tenant; a second org creation never
  reuses or leaks the first's demo.
- **FR-002** The demo incident is marked synthetic in its **timeline events**, not only in UI
  chrome, so every downstream projection (feed, canvas, postmortem, agent context) can distinguish
  it without inspecting presentation state.
- **FR-003** The investigator reaches the root cause through the ordinary read path against the
  simulated source — no scripted answers, no hardcoded conclusion in the agent.
- **FR-004** Remediation is propose-only, via the dry-run `SimulationWriteAdapter`. Nothing in the
  demo executes a state-changing action.
- **FR-005** The wizard is skippable and re-runnable, and skipping it never leaves the org in a
  half-seeded state.
- **FR-006** "Invite teammates" is not surfaced until US4 completes or the user explicitly skips.
- **FR-007** The incident is referenced by its 031 `{org} {number}` id. No raw UUID is ever shown.
- **FR-008** Disabled by default in production via config, matching today's `SEED_DEMO_INCIDENTS`
  posture.

## Success criteria

- **SC-001** From "organization created" to "agent has posted its first evidenced finding" in under
  60 seconds, with no user-installed dependencies.
- **SC-002** A user who completes US3 has their own agent visible as a named participant (024
  identity: display name + kind, never a UUID).
- **SC-003** The demo incident is distinguishable from a real one by an automated check over the
  event stream alone.
- **SC-004** Zero state-changing actions executed during the demo, provable from the audit trail.
- **SC-005** Skipping at any step leaves a consistent org: no orphaned incident, no stuck wizard.

## Guardrails

- **Synthetic context must never be mistakable for real.** This is the same hazard 034 is about
  from the other direction: unearned context that reads as trustworthy. Tag it in the event stream,
  and keep it out of any org-level metric (019b MTTR/MTTA) unless explicitly included.
- **The approval gate is not relaxed for the demo.** A demo that "just fixes it" teaches precisely
  the wrong mental model of a product whose central promise is that agents propose and humans
  decide (Principle V).
- **Tenant isolation applies unchanged** — the demo is ordinary tenant data under RLS, not a
  special path.
- **No new credentialed egress.** The simulated source is in-process; the demo introduces no
  outbound calls.

## Non-goals

- Not a replacement for 022. The CTF game stays as-is for dev machines and live demos where
  LocalStack is available and the AWS-profile hunt is part of the fun.
- Not a product tour or tooltip layer. If the room needs annotating to be legible, the room is the
  problem.
- Not multiplayer. Inviting teammates is deliberately *after* this feature.
- No new agent capability, no new remediation adapter, no new canvas widget type.

## Open questions (for `/speckit.clarify`)

1. **Scripted or genuinely agentic?** A real run is honest but variable, and a first-run user
   watching an agent flounder is worse than a scripted one. Leaning genuinely agentic with a
   bounded fallback if it fails to converge — but this is a product call, not a technical one.
2. **Is connecting an agent (US3) required to finish, or optional?** Requiring it is the strongest
   teaching moment and the highest drop-off risk.
3. **What happens to the demo incident afterwards** — archived, deletable, or does it sit in the
   real incident list permanently?
4. **Does it count in org metrics?** Excluding it is more honest; including it makes the dashboard
   non-empty on day one, which has its own value.
5. **One canonical scenario, or a choice?** A security-flavoured variant (022 already plants a
   world-readable bucket) would land very differently for a security-led buyer.

## How to take this forward

This is intentionally **spec-only**: no `plan.md`, no `tasks.md`. Note that the autopilot's
spec-scan claims a spec only when it has unchecked tasks or is BRIEF-only, so this directory will
**not** be picked up by a worker as-is — which is the intent while the five questions above are
open.

Suggested order: `/speckit.clarify` on questions 1–3 first (they change the architecture), then
`/speckit.plan`, and ship US1+US2 as the first slice.

## Numbering note

`035` is double-claimed: `035-durable-config-store` is committed on the autopilot's PR #128 branch,
while `CLAUDE.md` names `035-secured-aws-infra` as the active plan though it is committed nowhere.
This feature took `036` to avoid a third collision. The underlying cause is that the autopilot
allocates numbers from `main`, which cannot see in-flight or uncommitted work — worth fixing
separately.
