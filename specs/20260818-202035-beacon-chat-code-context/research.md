# Phase 0 Research: Beacon Real-Time Chat & Code-Context Investigator

Each decision below cites the exact source read to ground it. Where the source doesn't fully resolve a question, that's stated explicitly rather than guessed — per the constitution's v1.3.0 mandatory senior review gate, an unverified claim written with false confidence is the exact failure mode that process exists to catch, so this file marks confidence level honestly.

## D1 — What "genuine agent turn" replaces, mechanically

**Decision**: `ChatReactionService.buildReply()`'s final synthesis step (currently a fixed-slot string template) is replaced by a real, bounded LLM call. The service's *upstream* evidence-assembly pipeline is reused as-is, not rebuilt: `chat-reaction.service.ts` already imports `buildLiveDataPorts` (`./live-data.ts`), `admittedOnly`/`excludeQuarantined`/`shadowExclusions` (`../vetting/context-filter.ts`), and `AdmissionService` — meaning the current template-only path already assembles admitted, non-quarantined live-data ports before rendering its canned sentence. The new real-LLM step reuses that same assembled context as the model's starting evidence, then additionally grants the model a bounded tool-loop (existing `query`/`discover` tool shapes from `libs/contracts/src/dto/agent.ts`) so it can go look at something genuinely new, which the template path structurally cannot do.

**Rationale**: Minimizes new surface area — the tenant/incident scoping, admission filtering, and shadow-boundary exclusion this service already does correctly for the template path apply unchanged to the real path. Only the "how is the reply text produced" step changes.

**Alternatives considered**: Route every directed chat message through `DiagnosisService.startRun()` (the full investigation entry point) — rejected: `startRun` is guarded by `withRunStartLock` for "one active investigation per incident" (`diagnosis.service.ts:193-212`, PR #1928 fixed a real race here) and does a full multi-phase run (status widget, remediation widget, etc.) — reusing it for a single Q&A turn would either need to bypass that lock (defeating its purpose) or force every directed chat message to wait for/preempt a full investigation, neither of which matches "answer this one question."

## D2 — Rate/volume bound implementation (FR-003/FR-009)

**Decision**: The existing bound (`CHAT_REACTION_MAX_PER_MIN`, default 6, `libs/config/src/config.schema.ts:178`) is enforced today via `ChatReactionService.rateOk()`/`markReacted()` (`chat-reaction.service.ts:410-421`) — a plain **in-process `Map<incidentId, number[]>`** (`this.recent`), read and confirmed directly. This is process-local, not shared/cross-instance state.

**Finding, not just a research note**: this is a real, currently-latent Constitution Principle III gap ("no single-node assumptions... durable/shared state lives in external stores") — harmless today because a template render is free, but this feature turns each count into a real LLM call, so under horizontal scale (multiple `core-api` replicas) each replica would independently grant its own 6/min budget, multiplying actual spend past the configured cap. **This feature's implementation MUST move the rate window to shared state** (Redis/Valkey, already an adopted component per Platform Constraints) keyed by `incidentId` for FR-003 and by `(incidentId, subInvestigationId)` for FR-009, rather than carry the existing in-process Map forward unchanged.

**Alternatives considered**: Leave it in-process and accept the multiplication — rejected, contradicts Principle III and directly risks the "cost stays bounded" guarantee this whole feature is designed around (Clarification session, Q1).

## D3 — Mention-matching rule (FR-004)

**Decision**: `isQuestionOrMention()` (`reaction-policy.ts`) gains a new check: the message's first word/token (case-insensitive, optionally followed by `:` or `,`) equals "Beacon". Implemented as a small, testable regex/string check alongside the existing `@agent`-substring and interrogative-word checks, per the spec's Clarification session answer — not a broader "contains Beacon anywhere" match, to keep false-trigger risk (an unwanted real LLM call) low.

**Rationale**: Matches the existing `@agent` check's own style (a fixed literal check, not NLP), keeps the change small and testable in isolation, and was the explicit clarified answer.

## D4 — `codeFinding` widget type

**Decision**: Add `'codeFinding'` to `WidgetTypeSchema` (`libs/contracts/src/dto/agent.ts:10`), alongside the existing `chart`/`stat`/`table`/`logView`/`timeline`. Unlike those, a `codeFinding` widget is **not** query/transform-driven (it has no `source`/`operation`/`resource` metric query per the existing `AddWidgetInputSchema` shape) — its payload is the finding's own `CodeRefSchema` (`agent.ts:31-42`, already shipped) plus a captured code snippet (lines, per the spec's Clarification session Q3: embedded at finding time, not live-refetched). On the frontend, `WidgetCard.tsx`'s `body()` switch (`WidgetCard.tsx:88-101`) gains a `case 'codeFinding'` rendering a new `CodeFindingBody` component; per that file's existing `moduleId`-gated "live" badge logic (`WidgetCard.tsx:48-59`), a `codeFinding` widget has no `moduleId` and correctly renders "rendered · not live" — already the right behavior for a snapshot-at-finding-time widget with no further intervention needed.

**Rationale**: Reuses the exact `codeRef` shape the chat-message badge (`messageRenderers.tsx`, feature 20260818 T026) already renders from, so the widget and the badge stay visually and data-consistent — same source of truth, two presentations. Confirms the existing widget-status machinery (stale/quarantine/live badges) already does the right thing for a snapshot widget type with zero new special-casing.

**Alternatives considered**: Route `codeFinding` through the existing agent-widget codegen/sandbox pipeline (`agent.widget.codegen`/`.validated`/`.signed`/`.executed`, `agent.ts:78-79`) used for query-driven widgets — rejected as unnecessary complexity: that pipeline exists to safely execute agent-generated *query* code against live data; a code-finding widget has no query to execute, only a snapshot to display, so it can skip straight to an `executed`/`rendered` state the same way the existing static status widgets (`w-status`, `STATUS_WIDGET_TYPE`) already do.

## D5 — Sub-investigation chat scoping (US3)

**Decision, moderate confidence — verify in Phase 1/tasks**: A "sub-investigation" in this codebase is **not** a separate chat pipe; it's the same incident-wide chat/timeline stream filtered by `subTab` (`ChatStream.tsx:23,107`, `filterChatEvents()`) to one investigator's `humanActorId` trail, driven by `?sub=<humanActorId>` in the URL (`WarRoomPage.tsx:58,104,183`, feature 20260817-095429 US3). This means a directed message sent while a sub-investigation tab is active is still, mechanically, a normal `chat.message` event on the same incident timeline — US3's requirement is that the resulting `agent.message` reply and any widgets/evidence gathered are attributable/filterable into that same investigator's trail (so `filterChatEvents` continues to show it there) and, per FR-008, that the evidence the model draws on for that reply is scoped to what that sub-investigation's own findings/widgets cover rather than the full incident.

**Open item for Phase 1 design**: exactly how "scoped to that sub-investigation's own context" is enforced at the evidence-assembly layer (D1's reused pipeline) — e.g., filtering `admittedOnly()`'s input set to that `humanActorId`'s own `sourceSeqs`, versus a softer "these findings are given priority in the prompt but the full timeline stays visible" — is a design decision for `data-model.md`/`contracts/`, not yet made here.

## D6 — Automatic repo→service mapping (US5) and research D15's follow-up

**Decision**: The automatic mapping pass is a new, small read-only service (`github-repo-mapping.service.ts`) triggered from `GithubInstallationController`'s callback success path (`apps/core-api/src/integrations/github-installation.controller.ts`, already the fix point from this session's D14) — fire-and-forget after the redirect is issued, not blocking the user's own callback response. It reuses the already-adopted GitHub plugin's repo-browsing tools (`libs/signals/src/plugins/github/github.plugin.ts`) to explore the connected repository/repositories and score candidate matches against the org's known services (existing service registry — exact source TBD in Phase 1, likely `apps/core-api/src/signals/*` or the incidents' own service catalog).

Results are written via `org-memory.repository.ts` as entries carrying a `provenance: 'automatic' | 'manual'` and, for automatic entries below a confidence threshold, a `status: 'pending-confirmation'` distinct from `'confirmed'` — never silently promoted, per FR-015. This closes research D15 (`specs/20260818-github-repo-integration/research.md`) by widening `ConnectedPlugin` (`libs/signals/src/registry/registry.ts:31-46`) generically (not GitHub-specific) to carry an optional mapping/config hint, folded into `opening-context.ts`'s narrative/entityHint as plain descriptive text — explicitly **never** into `ctx.scope` itself, preserving that file's existing prompt-injection-proof security invariant (confirmed by direct reading of `opening-context.ts` earlier this session).

**Rationale**: Directly closes the exact live-reproduced bug (Beacon guessing `owner=service-name` and 404ing) using the already-planned, previously-deferred fix shape from D15, rather than a new mechanism.

**Alternatives considered**: Have the diagnosis agent itself do ad-hoc repo discovery on every investigation instead of a pre-computed, persisted mapping — rejected: repeats the same GitHub API calls and LLM reasoning on every incident touching that service, doesn't satisfy FR-017 ("retrievable as part of the organization's durable memory"), and doesn't close D15's actual architectural gap (the registry still wouldn't carry the mapping for anything else to use).

## D7 — Buy-vs-build check (Constitution Principle I)

**Decision**: N/A — no new infrastructure-shaped capability is introduced by this feature. Every mechanism above (LLM calls, event bus, Postgres timeline, Redis for D2's shared rate state, the GitHub plugin, Org Memory) is an already-adopted component being extended, not a new category requiring evaluation.
