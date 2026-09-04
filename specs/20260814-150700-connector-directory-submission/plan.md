# Implementation Plan: Official connector directory submission (Claude, then ChatGPT)

**Branch**: `20260814-150700-connector-directory-submission` | **Date**: 2026-08-14 | **Spec**: `spec.md`
**Input**: Feature specification from `specs/20260814-150700-connector-directory-submission/spec.md`

**Status: documentation and planning only, per explicit operator direction 2026-08-14**
("I do not want to implement it right now. Just want to document it."). No task list has
been generated (`/speckit-tasks` deliberately not run) and no code has changed. This plan
exists so the work is tracked and resumable, not to authorize starting it.

## Summary

Landfall's manager connector (feature 042, widened by feature 086) already does exactly
what an executive-voice-access request needs: a hosted, OAuth-protected, read-only MCP
server, live on `dev`, that returns deterministic, forwardable prose any assistant's
voice mode can read aloud with zero Landfall-side voice code (`research.md` §1–4). The
remaining distance to "an official Claude/ChatGPT connector" is not engineering — it is
(a) actually exercising that server from real client apps, something explicitly deferred
since 2026-08-10, and (b) the non-engineering readiness work (hosting decision, privacy
policy, branding, an Anthropic Team/Enterprise org) a submission requires. This plan
sequences both, reusing `specs/086-global-connector-entry/directory-submission.md`'s
already-worked-out portal walkthrough rather than re-deriving it.

## Technical Context

**Language/Version**: N/A — no source code is added or modified by this plan.
**Primary Dependencies**: None new. Reuses `@modelcontextprotocol/sdk` (already adopted,
feature 042) and the MCP Inspector (`npx @modelcontextprotocol/inspector`, dev-only
tool, not a runtime dependency) for verification.
**Storage**: N/A.
**Testing**: Manual, client-driven verification (User Story 1) — there is no automatable
substitute for "does Claude's iOS app actually show the synced connector," which is
exactly the class of fact feature 030 got wrong by never checking. The existing automated
coverage (`mcp-connector.integration-spec.ts`, 25/25) already proves the protocol layer;
this plan does not re-test it.
**Target Platform**: Claude (desktop browser, iOS), ChatGPT (desktop and/or mobile) — as
clients. Server-side target is whatever `PUBLIC_BASE_URL` FR-003 resolves to.
**Project Type**: Process/documentation over an existing, unmodified web service.
**Performance Goals**: N/A.
**Constraints**: A submitted directory slug is permanent once published — the one
irreversible action in this plan, sequenced last for that reason.
**Scale/Scope**: One organization's connector, submitted to two directories
independently.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**PASS — zero violations, zero deviations, because zero code changes.** Every principle
this plan touches is inherited unchanged from features 042/086/036/092, which already
passed their own Constitution Checks:

- **Security & multi-tenant isolation**: unaffected — this plan submits an already-
  isolated, already-scoped connector to a directory; it does not alter auth, scope
  resolution, or tenant boundaries.
- **Human-in-the-loop**: unaffected — the connector's write surface (a single inert
  acknowledgement) is unchanged; nothing here widens it.
- **Monorepo & framework discipline**: not applicable — no code, no new service.
- **Buy/adopt over build**: not applicable — no new dependency.
- **Test-backed delivery**: the one small future implementation item this plan names
  (a privacy-policy docs page, FR-004) is explicitly deferred to its own, separately
  planned change — not built here, so no test obligation is incurred by *this* plan.

Re-check after Phase 1: unchanged — Phase 1 below produces no design artifacts that
touch code.

## Project Structure

### Documentation (this feature)

```text
specs/20260814-150700-connector-directory-submission/
├── plan.md              # this file
├── research.md          # grounded inventory: what's built, what's verified, two
│                         # corrections to directory-submission.md's 2026-08-10 findings
└── quickstart.md         # the actionable runbook — client verification + submission
                          # order of operations
```

No `data-model.md` (no new entities), no `contracts/` (no new API surface — the manager
connector's existing contract is reused unchanged), no `tasks.md` (not generated, per
operator direction above).

### Source Code (repository root)

**None planned by this spec.** The one code-shaped item this plan surfaces — a publicly
hosted Privacy Policy page (FR-004) — is named as a future, ordinary, separately-scoped
docs-site change (the `apps/docs` pattern every other integration guide already follows),
not designed or built here.

**Structure Decision**: Documentation-only feature directory; no source tree changes.

## Order of operations

Reuses and updates `specs/086-global-connector-entry/directory-submission.md`'s
"Recommended order of operations," folding in feature 042's still-open live-verification
tasks at the point they actually belong (before, not after, the production-URL decision
locks in what gets tested).

1. **Prove the connector on real clients against `dev`** (User Story 1 / FR-001–002) —
   zero cost, zero dependencies, tells you immediately whether anything is actually
   broken before spending time on branding/legal work. Runbook: `quickstart.md` §1–3.
2. **Decide the submission URL** (User Story 2 / FR-003) — a genuine `envs/prod` apply,
   or an explicit decision to submit against `api.landfalls.ai` as-is. Write the decision
   and its date directly into this file's changelog below when made; don't leave it
   implicit.
3. **Privacy Policy** (FR-004) — content decision, then a small `apps/docs` page.
4. **Branding** (FR-005) — icon, tagline, description, categories, permanent slug. A
   starting draft, reusing the voice already written into `apps/docs/src/pages/
   integrations/ManagerConnector.tsx` rather than inventing new copy:

   > **Tagline** (≤55 chars): "Ask what's happening in your incidents, right now."
   >
   > **Description** (≤2000 chars): "Landfall is an agentic incident-response platform
   > — when something breaks, an AI crew investigates inside a live 'war room' alongside
   > your engineers. This connector is a read-only lens on that investigation: point
   > Claude at your organization and ask, in plain language, what an engineer would
   > otherwise have to summarize for you — what's burning right now, what happened last
   > month, whether you've seen this before, and what's waiting on a decision. Every
   > answer distinguishes established fact from working theory, and includes a paragraph
   > written to be forwarded to stakeholders as-is. Nothing it does can approve, execute,
   > page, or change anything — it can only note that leadership has seen an incident."
   >
   > **Categories**: picked from the portal's own live list at submission time — not
   > guessed here. The shape to look for: incident response, engineering/DevOps,
   > monitoring/observability.
   >
   > **Slug**: `landfall` if available; have a second choice ready, since it becomes
   > permanent on publish and availability is only knowable at the portal.

5. **Confirm Claude.ai Team/Enterprise org access** (FR-006) — external prerequisite,
   cannot be created by this plan.
6. **Re-run the User-Story-1 round trip against the final URL from step 2** — the
   portal's "Test & launch" step requires every tool to have been personally run against
   the URL actually submitted. Since FR-003 records `api.landfalls.ai` as that URL, and
   that is the environment step 1 already exercises, step 1's round trip satisfies this
   as it stands; re-run it only if the URL changes before filing.
7. **Review the 7 compliance acknowledgments** (FR-007) against current behavior and
   current policy text — see `directory-submission.md` for the working notes, re-verify
   rather than trust them if this plan is more than a few months old.
8. **Submit** through the portal, using a guided-demo-seeded organization (FR-008) as the
   reviewer's test account.
9. **Separately, on its own timeline**: repeat steps 3–4 (policy page reusable, assets
   need adapting) and submit to OpenAI's ChatGPT app directory (User Story 4 / FR-009),
   flipping `MCP_CHATGPT_COMPAT` first if step 1's ChatGPT round trip showed it was
   needed.

Steps 1 and 6 are ordinary, low-risk verification work available to pick up immediately.
Steps 2–5, 7–9 need the operator directly — a business/legal/account decision at each one,
consistent with how `directory-submission.md` already scoped them.

## Complexity Tracking

*No entries — Constitution Check reported zero violations.*

## Changelog

- 2026-08-14 — plan created. No decisions from the "Order of operations" list above have
  been made yet; this section will record each one, dated, as it happens.
