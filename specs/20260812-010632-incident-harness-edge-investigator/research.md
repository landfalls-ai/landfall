# Phase 0 Research: Incident Harness, Corroboration Gate, Divergence-Aware Edge Investigator

All decisions below build on code already read and cited during specification (spec.md's Appendix A records the independent re-verification pass). This file resolves the *design* questions the spec deliberately left to planning — how each FR gets implemented, not whether the cited code exists.

## D1 — Harness composition: reuse `McpProcess` + real service paths, do not build a second harness

**Decision**: The new `incident-lifecycle.integration-spec.ts` composes three already-existing, already-proven pieces verbatim: `McpProcess` (`apps/core-api/test/integration/mcp-bridge.ts`) as the scripted edge investigator, the real trigger-gateway POST (the same call `edge-live-investigation.integration-spec.ts` already makes), and the real `apps/core-api/src/diagnosis/diagnosis.service.ts` path (not `libs/diagnosis-agent`'s isolated `eval.mjs`/fake-ports harness).

**Rationale**: `McpProcess` spawns the actual git-pinned `landfall serve` binary over real stdio JSON-RPC — the same artifact a customer runs. A hand-rolled HTTP client or in-process mock would test a fiction of the tool surface, not the surface itself, which is exactly the gap that let incident #27's own agent behavior go unverified until a human happened to notice it live.

**Alternatives considered**:
- *Extend `libs/diagnosis-agent/eval.mjs`'s fixture-and-fake-ports harness to also drive vetting/remediation.* Rejected — that harness's entire value is being fast and dependency-free for the agent's own reasoning; bolting a real Postgres/vetting/remediation dependency onto it would slow every existing eval run for a capability that harness was never meant to have.
- *A new bespoke HTTP-only test client.* Rejected — `McpProcess` already exists, is already used for exactly this kind of scripted-edge-investigator scenario, and reusing it is a smaller, more honest diff than reimplementing tool-call plumbing a second time.

## D2 — Assertion library placement and shape: `libs/incident-sim`, pure predicates

**Decision**: A new library, `libs/incident-sim`, holds only pure, deterministic, I/O-free predicate functions over `{events, toolCallLog, dbSnapshot}`. Each assertion returns `{id, verdict: 'pass'|'fail', evidence: {seq?, dbRow?}, shortfall?: string}`.

**Rationale**: `libs/vetting`'s existing "pure, no I/O" discipline (`claims.ts:1-21`, `vetting.ts:1-13`) and `libs/diagnosis-agent/src/eval/assertions.mjs`'s outcome-based, pure convention are both already-proven patterns in this codebase for exactly this shape of problem (verdict-from-data, no side effects). A pure library is unit-testable against a synthetic fixture with zero infrastructure (satisfies SC-005) and is importable by both the Testcontainers integration spec and a future fast local `node --test` runner, mirroring the UX operators already have via `libs/diagnosis-agent/eval.mjs`.

**Alternatives considered**:
- *Put the assertions inside `libs/diagnosis-agent`.* Rejected — wrong layer; that library is the agent's own isolated brain-eval and has no concept of vetting/remediation/artifact state.
- *Put the assertions inside `libs/simulation`.* Rejected — that library knows AWS/telemetry shapes, not vetting/remediation semantics; folding cross-cutting incident-lifecycle assertions in would blur its boundary.
- *Inline the assertions directly in the integration spec file.* Rejected — would not be unit-testable in isolation (violates FR-004/SC-005) and would tie pass/fail logic to Jest/Testcontainers specifically.

## D3 — CI placement: existing `workflow_dispatch`-only integration job, no new job

**Decision**: `incident-lifecycle.integration-spec.ts` is added as another spec inside the existing `apps/core-api/test/integration/` suite, which already runs exclusively via the Tier-3 `workflow_dispatch`-triggered `integration` job (`ci.yml:388-391`).

**Rationale**: FR-006 is a hard constraint, not a preference — this repo pulled integration tests off every PR/push specifically because of a documented ~360-CI-minutes/day overrun (`ci.yml:19-20,118-120`). Reusing the existing job's already-provisioned Postgres/Redis/NATS/OpenFGA/LocalStack containers costs zero additional CI-minutes-per-month baseline; it only adds wall-clock to an already-manual, already-budgeted run.

**Alternatives considered**: A dedicated new workflow file for the harness — rejected outright; it would either need its own trigger (violating FR-006) or duplicate the existing job's container provisioning for no benefit.

## D4 — Corroboration gate implementation: extend `approve()`, reuse `decideAdmission`/`isAdmitted` directly

**Decision**: `RemediationService.approve()` (`apps/core-api/src/remediation/remediation.service.ts:123-146`) gains, before its existing id/version check succeeds: resolve the proposal's `ProvenanceRef.sourceSeq` to a claim seq, call `projectClaims()` → `isAdmitted(projection, seq)` (`libs/vetting/src/claims.ts:138,455`), and reject with a typed, shortfall-naming error unless admitted (or an override is present — see D6).

**Rationale**: FR-020 mandates reuse of the existing admission machinery — `isAdmitted` is already the correct, tested entry point (found and confirmed not previously cited by either prior draft, per spec.md Appendix A item 1). No new voting model, no new threshold constant.

**Alternatives considered**: A separate "remediation-specific" corroboration check duplicating `libs/vetting`'s bar logic — rejected; this is precisely the "second voting model" FR-020 forbids, and would let the two diverge over time.

## D5 — Structural claim staging: server-side, not prompt-reliant

**Decision**: The point where a causal hypothesis becomes eligible to back a `production-mitigation` proposal (`apps/core-api/src/diagnosis/remediation-widget.ts`'s `deriveTrackInputs()`) is changed to *call* claim-staging directly — the same code path `stage_claim` already runs — rather than relying on the diagnosis agent's system prompt to remember to call a tool. For the edge-investigator path, `propose_action`'s server-side handler performs the equivalent structural staging call when the proposal cites a causal-class claim.

**Rationale**: FR-017 is explicit: "structurally, not by prompt instruction alone." An LLM system prompt is not a reliability mechanism — incident #27 already demonstrated a diagnosis agent that had every opportunity to stage a claim and never did across 183 events. Making staging a code-level side effect of proposal construction removes the "agent forgot" failure mode entirely.

**Alternatives considered**: Prompt-only instruction change (add "you must call stage_claim" to `system-prompt.mjs`/`EDGE_AGENT_INSTRUCTIONS`) — rejected as the sole mechanism; it may still be added as defense-in-depth narration, but FR-017 requires the structural guarantee, and a prompt alone cannot provide one.

## D6 — Override implementation: human-invoked only, CLI subcommand + REST endpoint, never an MCP tool

**Decision**: The FR-018/FR-018a override is implemented as (a) a new, explicitly-typed parameter on the **existing** approval REST endpoint the web UI already calls (`{override: {reason: string}}`), audited via an additive `override` field on the `remediation.approved` event (see D9), and (b) a new **human-typed** CLI subcommand (`landfall remediation approve <id> --override "<reason>"`) that calls that same REST endpoint with the caller's own authenticated session — **not** a new MCP tool.

**Rationale**: This is the one place this plan deliberately narrows the accepted user-facing clarification ("Both API/CLI") to preserve Constitution Principle V. An MCP tool is, by construction, something an LLM agent can call on its own initiative mid-conversation; exposing the override there would let an agent talk itself past the exact gate this feature exists to add, collapsing "propose, human approves" back into "propose, agent can also just approve." A CLI *subcommand* is different in kind: it is a human typing an explicit command with an explicit reason string, functionally identical to clicking an "override and approve" button in the browser — both are the same authenticated-human action, just through a different terminal.

**Alternatives considered**:
- *Expose an `override_remediation` MCP tool, gated by a "requires explicit human confirmation" flag in the tool schema.* Rejected — MCP has no host-enforced mechanism to guarantee a human, not an agent, decided to invoke a given tool call; relying on convention here is exactly the kind of unattended-write risk Principle V exists to close off.
- *Web UI only (drop the CLI half of the clarified answer).* Rejected by the explicit clarification — a CLI-only investigator must not be forced to a browser mid-incident.

## D7 — Divergence subject extraction: reuse existing entity-hint primitives

**Decision**: A new, small pure function in `apps/core-api/src/vetting/divergence.ts` extracts a lightweight subject from (a) an edge investigator's `search_context`/read-call arguments and (b) an admitted causal claim's statement/provenance, using the same entity/signal-hint extraction approach already implemented for a different purpose in `apps/core-api/src/edge/intent-match.ts` and `external/landfall-cli/src/hooks/policy.mjs`'s `intentFor()`.

**Rationale**: FR-021 requires reusing existing primitives rather than introducing new NLP. Both existing functions already solve "pull a comparable subject out of free text/tool args" — `intent-match.ts` for matching against open incidents, `policy.mjs` for matching against a Bash command's risk profile. Redirecting the same extraction shape at "compare against the room's established claim" is a smaller, more consistent change than a third bespoke implementation.

**Alternatives considered**: An embeddings/semantic-similarity approach — explicitly out of scope per spec.md ("Semantic or embedding-based divergence detection... v1 is keyword/entity overlap only").

## D8 — Divergence computation: server-side read, piggybacked on the next tool result

**Decision**: `apps/core-api/src/vetting/divergence.ts` exposes a server-side read (a new internal method alongside the existing vetting-attention read) that the CLI's tool-call handling layer (`external/landfall-cli/src/attention.mjs`) consults and, when divergence is sustained (FR-025's strict-consecutive rule), prepends as a tier-0 piggyback line to the *next* tool result — the same mechanism `voteRequestBlock` already uses (`attention.mjs:72`).

**Rationale**: FR-023 requires server-side computation so the CLI never re-derives room truth locally (a documented principle already stated in `attention.mjs:1-9` for vote-request state). FR-024 requires the tier-0/tier-1 split stay intact — divergence must never escalate to a Stop-hook block, which stays reserved for genuine quarantine/contradiction per `attention.mjs:11-24`'s existing design.

**Alternatives considered**: Client-side divergence computation inside the CLI (comparing against a locally-cached claim list) — rejected; would drift from server truth the moment vetting state changes mid-session, and duplicates logic `attention.mjs` already declines to duplicate for vote-request state.

## D9 — Override audit shape: additive field, not a new event type

**Decision**: The override is recorded as an additive `override?: {actorId: string, unmetBar: string, reason: string}` field on the existing `remediation.approved` timeline event, rather than a new sibling event type.

**Rationale**: Matches this codebase's repeatedly-stated preference (features 041, 046, and others) for additive JSON fields over new event types where the existing event already represents "the same kind of fact, with more detail" — an override IS an approval, just one reached a different way. The field's mere presence/absence is sufficient to make it "distinguishable on every surface that displays it" (FR-018), satisfied by a UI/timeline-renderer branch on `event.data.override != null`, with zero new event-type handling required anywhere state is folded from the timeline.

**Alternatives considered**: A new `remediation.approval.overridden` event type — considered and rejected as unnecessary; feature 051's own `voice.recording_expired` precedent shows this repo *will* add a new event type when a fact truly has no other home, but "an approval, reached via override" is not that case — it is still fundamentally an approval.

## D10 — Terminal status command and statusLine registration

**Decision**: A new CLI command, `landfall status`, queries the existing hook-socket (`external/landfall-cli/src/hooks/socket.mjs`) via one new read-only verb returning `{incidentId, newEventCount, votesAwaited, divergence}`, reusing the socket's existing 250ms bounded-timeout/last-known-value pattern (`socket.mjs:51`, mirroring `settleAttention()`'s existing behavior in `tools.mjs:211-241`). It is registered as Claude Code's `statusLine` command via the same install surface that already writes hook entries (`external/landfall-cli/src/hooks/hosts/claude-code.mjs:27-49`).

**Rationale**: FR-027/FR-028. The hook-socket is a proven, already-secured (0700-directory-enforced, no network listener), read-only transport — adding one verb is a smaller, safer change than opening a second transport. `statusLine` is a plain host feature (reads a short-lived command's stdout on the host's normal render cadence) with zero references anywhere in this repo today, confirmed genuinely unbuilt rather than merely unused.

**Alternatives considered**: A long-lived background process pushing status updates — rejected; the existing socket's request/response, bounded-timeout model already fits a statusLine's polling cadence, and a long-lived pusher would be new, unproven complexity for no capability gain.

## D11 — `join_war_room` returns the brief inline

**Decision**: `join_war_room`'s handler (`external/landfall-cli/src/tools.mjs:454-467`) is changed to synchronously include the incident brief in its own tool result, rather than returning a pointer that relies on `EDGE_AGENT_INSTRUCTIONS` telling the model to call `get_brief` next.

**Rationale**: FR-026. The join handler already has everything `get_brief` would fetch available at join time; returning it inline removes a full round trip and a reliance on prompt-following for a call that should be structurally guaranteed, consistent with D5's "structural, not prompt-reliant" discipline applied to a different call site.

**Alternatives considered**: None materially different — this is a small, low-risk API-shape change with no real alternative design.

## D12 — Artifact storage: fix the object store and the IAM grant together, not either alone

**Decision**: `S3ObjectStore.ensureBucket()` (`apps/core-api/src/object-store/s3-object-store.ts:39-51`) changes from an unconditional `CreateBucketCommand` to a `HeadBucket` existence check; `deploy/aws/modules/app_instance/iam.tf` gains a scoped grant (`s3:PutObject`/`GetObject`/`DeleteObject`/`ListBucket` — deliberately never `s3:CreateBucket`) on a bucket provisioned by Terraform itself; `ArtifactsController`/`ArtifactsService` gain a try/catch that returns a typed "artifact storage unavailable" response instead of letting the raw AWS SDK exception reach Nest's global filter as a bodiless 500.

**Rationale**: Matches the "Terraform owns the resource, the app just uses it" pattern `iam.tf` already established for CloudWatch Logs groups (feature 039). Fixing only the IAM grant without changing `ensureBucket()`'s `CreateBucket` call would still fail (an app-level `s3:CreateBucket` grant on a bucket Terraform also tries to own is exactly the kind of drift this pattern exists to prevent); fixing only the code without the grant leaves the underlying capability still broken.

**Alternatives considered**: Let the app provision its own bucket (grant `s3:CreateBucket` instead of changing `ensureBucket()`) — rejected; this is precisely the anti-pattern the CloudWatch Logs precedent already rejected, and it would leave bucket lifecycle (deletion, tagging, encryption policy) outside Terraform's view.

## D13 — Widget/badge/conclusion honesty fixes: minimal, targeted, no new pipeline

**Decision**: `WidgetCard.tsx`'s `statusBadge()` (`:27-48`) gains a third branch — alongside the two existing overrides (`quarantined && rendered`, `w.stale`) — for "rendered but no `moduleId`," rendering an as-of timestamp instead of the word "live." `WarRoomHeader.tsx`'s conclusion badge (`:371`) is changed to re-derive from current admitted-claim state (does any admitted claim postdate and contradict the hypothesis the conclusion rested on?) rather than reading a one-shot `agent.run.concluded` flag directly. `chat-reaction.service.ts`'s template-assembled replies gain a `synthesized: false` flag in their response shape, consumed by both the canvas and (per FR-029) the terminal digest to render a distinct "no evidence"/"status summary" treatment.

**Rationale**: FR-011/FR-012/FR-014 are explicitly scoped as presentation-honesty fixes, not a rebuild of the underlying pipelines (spec.md's Out of Scope: "Routing the diagnosis agent's status widgets through the full generative live-widget pipeline" is explicitly deferred). The smallest correct fix in each case is a new branch in code that already has the override pattern for this exact problem shape.

**Alternatives considered**: Routing `w-status`/`w-remediation` through the full `moduleId`-carrying generative pipeline so they become genuinely live — rejected for this feature per the spec's own Out of Scope; a larger, separately-costed change with its own risk profile, not required to close the "badge lies" defect.
