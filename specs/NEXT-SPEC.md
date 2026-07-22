# Next spec (staged for `/speckit-specify` after feature 004 ships)

**How to use**: after feature 004 (Diagnosis Agent) is implemented and merged, run
`/speckit-specify` and paste the **Feature description** block below as its argument. Spec Kit will
auto-assign the next number (expected `005-`) and create the branch + spec.

> This file is a *seed*, not a spec. It lives outside the `NNN-` numbering so it does not affect
> auto-numbering. Edit the description before running specify if you want to change scope, or swap in
> one of the **Alternatives** at the bottom.

---

## Recommended next feature — Feature 005: Remediation Agent (guardrailed action)

**Why this is next**: feature 004's Diagnosis Agent stops at *propose* — it investigates, builds the
dashboard, ranks a root cause, and recommends a fix behind an approval gate, but never acts. Feature
005 is the direct continuation and the roadmap's **Phase 2** headline: the agent that, **once a human
approves**, safely *executes* the remediation and verifies recovery — closing the
trigger → investigate → fix → verify → resolve loop. It reuses 004's proposal surface and the
approval gate, and 002/003's read-only data + canvas to watch recovery.

### Feature description (paste into `/speckit-specify`)

```text
The Remediation Agent — guardrailed action that closes the incident loop (roadmap Phase 2). Feature
004's Diagnosis Agent proposes a remediation but never executes; the Remediation Agent takes an
APPROVED proposal and safely carries it out, then verifies recovery. Built on the Strands Agents SDK
(TypeScript; Claude via Bedrock), like feature 004, with the same capability-scoped tool layer. When a
human approves a remediation proposal: (1) the agent produces a concrete, previewable action plan
(e.g. roll back web-edge to the previous task definition) as a DRY-RUN first, showing exactly what
would change and its guardrail checks; (2) only after explicit human approval of the dry-run does it
execute the action through a WRITE-capable, per-action, least-privilege, credential-proxied
integration adapter (distinct from feature-002's read-only plugins) — every write is scoped,
audited, and reversible-by-design where possible; (3) it then VERIFIES sustained recovery by watching
the same signals via feature-002's read-only plugins (e.g. 5xx returns to baseline, origin health
6/6) and updates the incident/dashboard live; (4) if recovery does not hold, it flags a rollback of
the remediation and re-proposes. Every action is a timeline event with actor + provenance
(constitution IV); nothing executes without an explicit human approval gate and a dry-run preview
(constitution V — approval-gate-always). Security is first-class: the write adapters are
least-privilege, per-action, credential-proxied (the agent never holds prod credentials), scoped to
the incident's tenant + entity, and fully audited; a hijacked/injected agent still cannot execute
anything a human has not approved. Exercised deterministically by feature-002's CloudFront-5xx
scenario extended with a RECOVERY phase (the sim already models recovery after the rollback), run as
a cassette-replay eval asserting: correct action proposed, executed only after approval, recovery
verified, and — on a failed-recovery variant — a clean re-propose. EXCLUDES (later features): the
Comms and Scribe agents and the multi-agent Orchestrator (PRODUCT_PLAN §4.3); tiered/auto-execute for
trusted low-risk runbooks (roadmap Phase 3); bring-your-own-agent / the warroom CLI + MCP (§4.5).
This is the single Remediation Agent that turns an approved diagnosis into a verified fix.
```

### Scope notes
- **Builds on**: 004 (the approved proposal + Strands agent pattern + tool layer), 002 (read-only
  plugins for verification + the CloudFront-5xx recovery phase), 003 (canvas to watch recovery),
  001 (timeline/approval/audit/realtime).
- **The new, careful part**: a **write-capable integration adapter layer** — the first place Landfall
  writes to an external system. It must be per-action, least-privilege, credential-proxied,
  tenant/entity-scoped, dry-run-first, approval-gated, audited, and reversible-by-design. This is the
  security core of the feature (mirrors how 002's read proxy and 003's credential wall isolate the
  untrusted component).
- **Constitution V (human-in-the-loop) stays absolute**: no execution without explicit human approval
  of a dry-run. Auto-execute is explicitly Phase 3, out of scope.

---

## Alternatives (swap in if you'd rather 005 be one of these)
- **Scribe Agent + auto-postmortem** — the agent that maintains the trail and, at resolution, drafts
  the postmortem from the timeline (completes the Phase 0/1 "postmortem-for-free" promise; read-only,
  lower risk than execution).
- **The rest of the crew (Orchestrator + Comms + Scribe)** — multi-agent orchestration + status-page/
  stakeholder comms drafts (§4.3); larger, more nondeterministic.
- **Bring-your-own-agent / `warroom` CLI + MCP** (§4.5) — let external coding agents (Claude Code,
  etc.) join a live incident as scoped participants; expands the audience but doesn't deepen the
  core loop.
- **Phase-1 MVP breadth** — multi-source triggers, on-call paging + join links, Slack mirror,
  similar-incident retrieval (roadmap Phase 1); breadth over depth.
