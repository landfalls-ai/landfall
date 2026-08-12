# Cross-repo follow-up — `landfalls-ai/landfall-cli`

Every task below requires `external/landfall-cli` (a git submodule onto the separately-versioned public `landfalls-ai/landfall-cli` repo) and could not be attempted in this worktree, which has that submodule uninitialized. This is the PR checklist for that repo, sequenced after its named monorepo-side dependency lands in `dev` — the same two-PR rhythm features 103 and 104 already used.

| Task | Description | Depends on (monorepo-side, must be in `dev` first) |
|---|---|---|
| T030 | `landfall remediation approve <remediation-id> [--override "<reason>"]` — human-typed CLI subcommand calling the approval REST endpoint with the CLI's own authenticated session. Explicitly NOT an MCP tool (Constitution Principle V) — see contracts §2, research.md D6. | T026/T027 (the gate + override endpoint) — merged, `POST .../approve` now accepts `{version, override?: {reason}}` and returns `400 remediation_not_admitted` / `403 override_requires_human_session` as documented. |
| T043 | `external/landfall-cli/src/attention.mjs` — consult the server-side divergence read and prepend a tier-0 piggyback line to the next tool result when divergence is sustained. MUST NOT touch `stopBlockers()`/tier-1 logic. | **Not yet available** — T039-T042 (the server-side divergence projection + its exposed read) were not implemented in this pass; see "Not done this pass" below. |
| T044 | Unit tests in `external/landfall-cli` for the divergence nudge's once-per-pair, silent-when-no-admitted-claim, never-blocks behavior. | Same as T043. |
| T046 | `join_war_room`'s handler (`external/landfall-cli/src/tools.mjs:454-467`) returns the brief inline instead of a pointer. | None — independent, could ship today. |
| T047 | One new read-only verb on the hook-socket (`external/landfall-cli/src/hooks/socket.mjs`) returning `{incidentId, newEventCount, votesAwaited}` (no `divergence` field yet). | None — independent, could ship today. |
| T048 | `landfall status` command (`external/landfall-cli/src/status.mjs`) formatting T047's response; registered as Claude Code's `statusLine` command via `external/landfall-cli/src/hooks/hosts/claude-code.mjs`. | T047 (same repo). |
| T049 | Extend T047's socket verb with the `divergence` field. | T039-T042 (not yet available — same gap as T043). |
| T050 | Extend T048's `landfall status` output to render the divergence segment. | T049. |
| T050a | Consume the `synthesized`/`disclosedAsTemplated` flags (now real — see `chat-reaction.service.ts`, this pass) in the CLI's own digest/narration rendering, tagging templated content distinctly (FR-029). | **Available now** — `synthesized`/`disclosedAsTemplated` are real, shipped, additive fields on `agent.message` events as of this pass. Does not depend on Phase 6. |
| T050b | Update every user-facing tool description / CLI help string that could read as promising proactive mid-turn delivery, to state the actual next-prompt-boundary ceiling plainly (FR-030/SC-014). | None — independent, could ship today. |
| T051 | Unit tests: socket-timeout falls back to last-known value; `landfall serve` not running → empty stdout, exit 0. | T047/T048 (same repo). |

## Recommended PR grouping

Given the dependency shape above, three independently-shippable CLI PRs, not one:

1. **Seamless-join + status scaffold** (T046, T047, T048, T050b, T051) — zero dependency on anything not already merged; could open today.
2. **Override subcommand** (T030) — depends on the already-merged gate/override endpoint; could also open today.
3. **Templated-content terminal disclosure** (T050a) — depends on the already-merged `synthesized`/`disclosedAsTemplated` fields; could also open today.
4. **Divergence nudge** (T043, T044, T049, T050) — blocked until a future pass implements T039-T042 (the server-side divergence projection). Not orderable yet.

## Not done this pass: Phase 6 (US4, T039-T042/T045)

The monorepo-side divergence detector (`apps/core-api/src/vetting/divergence.ts`: subject extraction, the established-direction computation from admitted causal claims, the exposed internal read) was **not implemented** in this pass — a deliberate scope decision, not an oversight. It is a genuinely separate, novel subsystem (new extraction logic, a new server-side projection, a new API surface) that deserves the same depth of real-file investigation and live verification Phases 4-5 received here, rather than a rushed implementation late in an already-long session. `libs/incident-sim`'s A8 assertion remains T013's documented stub (`shortfall: "no divergence detector yet — see US4"`) — correctly, honestly, still passing as a placeholder, not a false claim of real behavior.

Recommended: a dedicated follow-up pass scoped to Phase 6 alone, starting from research.md's D7/D8 decisions (subject extraction reusing `apps/core-api/src/edge/intent-match.ts`'s pattern; server-side computation piggybacked on `attention.mjs`'s existing tier-0 mechanism) — those decisions were validated during specification and remain the right starting point; they were not re-litigated or found wanting during this implementation pass, simply not reached.
