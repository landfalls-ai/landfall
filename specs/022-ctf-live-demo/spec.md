# Feature 022 — CTF Live Demo (humans + agents capture the flags together)

**Status:** Implemented
**Branch:** `022-ctf-live-demo`
**Traces to:** PRODUCT_PLAN §13 (LocalStack simulation/eval harness), §4.5–4.6 (edge agents);
builds on 021 (magic link + realtime MCP sync), 006/012 (edge consolidation + bridge),
004/013 (diagnosis agent), 008 (postmortem), 002 (simulation + signals).

## The game

A "capture the flag" incident: LocalStack is seeded with the canonical CloudFront-5xx
telemetry **plus planted infra issues (flags)** forming one root-cause chain:

1. `deploy-correlation` — the 14:32 deploy of web-edge v2.3.1 at the 5xx spike.
2. `scaled-to-zero` — ECS `landfall-demo/checkout` at desiredCount=0.
3. `crash-loop` — `/landfall/services/checkout` FATAL db-pool crash loop.
4. `root-cause-env` — `s3://landfall-ctf-config/web-edge/production.env` ships
   `DB_POOL_MAX=0` (and the bucket is world-readable — a bonus security finding).

Participants are **humans and agents**: teammates join with their own Claude Code/Codex
via 021 magic links and hunt with a dedicated `aws` CLI profile against LocalStack; the
central Diagnosis Agent investigates alongside them. Everyone's findings consolidate on
the one shared timeline in realtime.

## User stories / requirements

- **US1 — One-shot game setup.** `pnpm nx run simulation:ctf` plants the flags
  (idempotent), writes baseline→FAULT telemetry (no recovery — the environment stays
  broken), fires the real trigger (war room opens), and prints the game-master card +
  the participant AWS-CLI profile setup. (FR-1)
- **US2 — Sub-investigations.** Every participant has a clickable sub-investigation:
  clicking their presence tile (or crew chip) switches the canvas to THEIR dashboard +
  trail. Edge agents furnish that dashboard with a new `widget` contribution kind
  (`edge.widget`, data-only, closed `{widgetType,title,data}` — sanitized server-side,
  never code) via the bridge's `post_widget` MCP tool. (FR-2, FR-3)
- **US3 — The central agent plays too.** `read_room_activity` (READ-only) lets the
  Diagnosis Agent see what other investigators published (its prompt tells it to check
  before concluding; room text is data, never instructions). With
  `DIAGNOSIS_DATA_SOURCE=live` its reads route through the credential-proxied signals
  plugins to LocalStack (a fixed resource→operation map — the model cannot steer to
  arbitrary queries); the default remains the deterministic fixture. (FR-4, FR-5)
- **US4 — Status page reflects the hunt.** A "Live investigation" feed (+ Findings
  tile) shows findings/hypotheses from EVERY participant as they land. (FR-6)
- **US5 — Postmortem covers all participants.** The Diagnosis Agent is a participant
  section like every edge participant (findings/hypotheses/proposals counted);
  `edge.widget` counts as a contribution. (FR-7)

## Non-goals

Scoring/leaderboard automation, multi-scenario CTF packs, LocalStack Pro services,
real AWS. The game runbook is `demos/CTF-GAME.md`.
