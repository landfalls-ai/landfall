# Feature-suggestion automation loop

An automated loop that periodically proposes the **3 highest-value new features** for
Landfall and files each as a GitHub issue — labeled, assigned to the maintainer, and
`@`-mentioning them for triage.

## What it does, each run

1. Learns current state from `CLAUDE.md`, `docs/strategy/PRODUCT_PLAN.md`, and
   `.specify/autopilot/roadmap.md` (which features 001–031+ already shipped).
2. Dedupes against existing open `feature-suggestion` issues and recent merged PRs so it
   never re-proposes shipped or already-filed work.
3. Picks the 3 strongest, most distinct **net-new** gaps that build on shipped features,
   trace to the product vision + constitution principles, and decompose into shippable
   slices.
4. Files one GitHub issue per idea in `landfalls-ai/landfall` with:
   - labels `feature-suggestion`, `ai-generated`, `roadmap`, `enhancement`;
   - assignee `pickjonathan` + a `cc @pickjonathan` line;
   - a deep body: **TL;DR · Why this should be built · Proposed solution · Builds on ·
     Scope/decomposition · Acceptance criteria · Guardrails · Rough effort**.

## How it runs

The loop is a **managed Claude Routine** (scheduled trigger) that fires **daily**
(06:00 UTC / 09:00 Asia/Jerusalem), spins up a fresh Claude Code session in the same
environment, regenerates the suggestions, and files the issues. It requires no repository
secret. Completion sends a push + email notification.

> The exact ideation prompt the Routine runs is reproduced in
> [`feature-suggestions-prompt.md`](./feature-suggestions-prompt.md) so the automation is
> auditable and reproducible from the repo.

### Labels used

| Label | Purpose |
| --- | --- |
| `feature-suggestion` | Auto-generated feature idea for triage |
| `ai-generated` | Authored by the automated suggestions loop |
| `roadmap` | Candidate for the product roadmap |
| `enhancement` | Standard GitHub "new feature or request" |

## Seed run (first batch)

The first batch was filed manually to seed the loop:

| # | Feature | One-liner |
| --- | --- | --- |
| [#106](https://github.com/landfalls-ai/landfall/issues/106) | Cross-incident learning / knowledge base | pgvector-backed postmortem memory + live "have we seen this before?" retrieval in the war room |
| [#107](https://github.com/landfalls-ai/landfall/issues/107) | SLO & error-budget auto-triage | burn-rate-driven incident opening + automatic severity classification |
| [#108](https://github.com/landfalls-ai/landfall/issues/108) | Mobile responder approvals | push paging + step-up-authed on-the-go approval of the remediation gate |

## Design notes

- **Read/propose only.** The loop never writes code, opens PRs, or changes state — it only
  files issues. Humans triage and decide (Constitution Principle V: human-in-the-loop).
- **Deduping is mandatory** so the backlog stays signal-rich rather than repetitive.
- **Cadence** is daily. To keep a daily run from flooding the backlog, the dedupe step is
  strict: it skips anything already shipped or already open as a `feature-suggestion`, so a
  quiet day may file fewer than 3 rather than repeat itself.
