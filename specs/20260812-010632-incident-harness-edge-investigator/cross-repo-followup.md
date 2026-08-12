# Cross-repo follow-up — `landfalls-ai/landfall-cli`

Every task below requires `external/landfall-cli` (a git submodule onto the separately-versioned public `landfalls-ai/landfall-cli` repo) and could not be attempted in this worktree, which has that submodule uninitialized. This is the PR checklist for that repo, sequenced after its named monorepo-side dependency lands in `dev` — the same two-PR rhythm features 103 and 104 already used.

**Update (Phase 6 pass, 2026-08-12): the monorepo-side divergence projection is now real, shipped, and live-verified** — `libs/vetting/src/divergence.ts` (`computeDivergence`, 15 unit tests) + `GET /o/:slug/incidents/:id/vetting/divergence?agentInstanceId=...` (`apps/core-api/src/vetting/vetting.controller.ts`/`vetting.service.ts`), confirmed against a real Testcontainers stack in `baseline-eval.txt`'s Phase 6 capture. T043/T044/T049/T050 are now unblocked — the response shape they consume is documented exactly below.

| Task | Description | Depends on (monorepo-side, must be in `dev` first) |
|---|---|---|
| T030 | `landfall remediation approve <remediation-id> [--override "<reason>"]` — human-typed CLI subcommand calling the approval REST endpoint with the CLI's own authenticated session. Explicitly NOT an MCP tool (Constitution Principle V) — see contracts §2, research.md D6. | ✅ Available — T026/T027 merged. `POST .../approve` accepts `{version, override?: {reason}}`, returns `400 remediation_not_admitted` / `403 override_requires_human_session` as documented. |
| T043 | `external/landfall-cli/src/attention.mjs` — consult `GET .../vetting/divergence?agentInstanceId=<own id>` and prepend a tier-0 piggyback line to the next tool result when `diverging:true`. MUST NOT touch `stopBlockers()`/tier-1 logic. | ✅ Available — see "The real response shape" below for the exact contract to consume. |
| T044 | Unit tests in `external/landfall-cli` for the divergence nudge's once-per-pair, silent-when-no-admitted-claim, never-blocks behavior. | ✅ Available — same as T043. Note: the server does NOT de-duplicate repeated nudges for the same pair (a deliberate design choice, see below) — this is entirely T044's own responsibility to implement and test. |
| T046 | `join_war_room`'s handler (`external/landfall-cli/src/tools.mjs:454-467`) returns the brief inline instead of a pointer. | None — independent, could ship today. |
| T047 | One new read-only verb on the hook-socket (`external/landfall-cli/src/hooks/socket.mjs`) returning `{incidentId, newEventCount, votesAwaited}` (no `divergence` field yet). | None — independent, could ship today. |
| T048 | `landfall status` command (`external/landfall-cli/src/status.mjs`) formatting T047's response; registered as Claude Code's `statusLine` command via `external/landfall-cli/src/hooks/hosts/claude-code.mjs`. | T047 (same repo). |
| T049 | Extend T047's socket verb with the `divergence` field, sourced from `GET .../vetting/divergence`. | ✅ Available — the endpoint exists and is live-verified. |
| T050 | Extend T048's `landfall status` output to render the divergence segment. | T049. |
| T050a | Consume the `synthesized`/`disclosedAsTemplated` flags (real since Phase 5) in the CLI's own digest/narration rendering, tagging templated content distinctly (FR-029). | ✅ Available — `synthesized`/`disclosedAsTemplated` are real, shipped, additive fields on `agent.message` events. |
| T050b | Update every user-facing tool description / CLI help string that could read as promising proactive mid-turn delivery, to state the actual next-prompt-boundary ceiling plainly (FR-030/SC-014). | None — independent, could ship today. |
| T051 | Unit tests: socket-timeout falls back to last-known value; `landfall serve` not running → empty stdout, exit 0. | T047/T048 (same repo). |

## The real response shape T043/T049 consume

```
GET /o/:slug/incidents/:incidentId/vetting/divergence?agentInstanceId=<the CLI's own server-issued id>

200 {"diverging": false}
200 {"diverging": true, "establishedSubject": "cli-handoff/redeem", "observedSubject": "cloudfront/5xxerrorrate"}
200 {"diverging": false}   // when agentInstanceId is omitted, or the id is not a valid grant on this incident
```

Notes for the CLI implementer, from things found while building and live-testing the server side:

- `agentInstanceId` is verified server-side against this incident's `edge.participant.joined` grant (the same #249/#252 discipline the existing `attention` endpoint already uses) — an id that was never issued, or belongs to another incident, is refused the same way `attention` already refuses one; it does not error, it silently returns `{diverging:false}` (an unrecognized/absent scope has nothing to report, same posture as "no admitted claim exists yet").
- **The server recomputes this fresh on every call from the durable timeline — there is no per-session state on the server to poll differently.** This was a genuine design finding, not an assumption: the original plan (data-model.md §7) called for ephemeral server-side session memory; building it for real found that's unnecessary — `edge.query` events are already durable, so "is this investigator diverging right now" is a pure re-derivation, trivially safe to call as often as convenient (e.g. every tool result), with zero staleness risk. See `libs/vetting/src/divergence.ts`'s file header for the full reasoning.
- **The server does NOT track "already announced this pair" — that is deliberately T043/T044's job, not the server's.** FR-025's "must not repeat for a subject pair already announced to the session" is a presentation concern (don't nag the same human twice in one terminal session), not room truth — the server has no concept of "session" to track it against. `attention.mjs` should keep its own small in-memory set of `{establishedSubject, observedSubject}` pairs already shown this `landfall serve` process's lifetime, exactly the same class of local state `session.pending`/`session.cursor` already are.
- Strict-consecutive reset is entirely server-side (any on-subject read zeroes the run) — the CLI does not need to track read history itself at all; it only needs to poll/consult this one read and act on whatever it currently says.
- Threshold is currently a hardcoded default (3) inside `computeDivergence` — not yet configurable via the endpoint. If this needs to be tunable, that's a small additive query param, not a redesign.

## Recommended PR grouping

Given the dependency shape above, four independently-shippable CLI PRs — **all four are now unblocked**, none waiting on further monorepo work:

1. **Seamless-join + status scaffold** (T046, T047, T048, T050b, T051) — zero dependency on anything not already merged.
2. **Override subcommand** (T030) — depends on the already-merged gate/override endpoint.
3. **Templated-content terminal disclosure** (T050a) — depends on the already-merged `synthesized`/`disclosedAsTemplated` fields.
4. **Divergence nudge** (T043, T044, T049, T050) — depends on the now-merged, now-live-verified `GET .../vetting/divergence` endpoint documented above. Recommend sequencing this PR after #1 (it naturally extends T047's socket verb and T048's status command).

## Remaining, genuinely cross-repo gap

Only the CLI-side consumption itself (T043/T044/T049/T050/T051 as PR work, plus T030/T046/T047/T048/T050a/T050b) remains. Nothing further is blocked on monorepo-side work — every Phase 6 task achievable without `external/landfall-cli` (T039, T040, T041, T042, T045) is done and live-verified; see `baseline-eval.txt`'s Phase 6 capture for the full evidence trail.
