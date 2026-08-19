# Phase 1 Data Model: Beacon Real-Time Chat & Code-Context Investigator

**Revision note (2026-08-18)**: rewritten after the senior design review (see `research.md`'s revision note) found this file's original field names, storage target, and one referenced-but-nonexistent entity were wrong. Corrected below; each entity cites the real source it now reuses.

No new tables and no migrations — every entity below is either a new *value* reachable on an existing event payload's already-existing field, a new field/state on an already-existing store, or (for the shared rate window) a new key namespace in an already-adopted store (Redis).

## Agent Turn Record

Not a new event type or a new field set — a new *reachable value* on the existing `agent.message` payload (`AgentMessagePayload`, `apps/core-api/src/diagnosis/reaction-events.ts:6-13`), confirmed by direct re-read:

| Field | Type | Notes |
|---|---|---|
| `text` | string | the reply body — unchanged |
| `provenance` | `string[]` (optional) | **already exists**, already means "what the answer draws on" — this feature's real turns populate it with genuine tool-result citations instead of the fixed `['incident timeline']`/status-widget strings the template path uses |
| `inReplyToSeq` | number (optional) | **already exists**, already read by `apps/web/src/features/warroom/answers.ts:85` to attach a reply to its question — no change needed |
| `at` | string | timestamp — unchanged |
| `synthesized` | boolean (additive, already stamped by both existing call sites) | **`true`** for every real reply this feature produces — CORRECTED (implementation-time finding): the field means "assembled by the model", not the reverse; `a7-templated-disclosure.ts` filters for `synthesized === false` (the TEMPLATE case) and requires `disclosedAsTemplated === true` on those — a `synthesized:true` event is outside A7's scope entirely, not something A7 asserts on |
| `disclosedAsTemplated` | boolean (additive, already stamped) | `false` for a real turn (was always `true` before this feature, and stays `true` for the surviving templated paths — the FR-007 honest-failure notice and the FR-003 over-budget deferral notice, both still legitimate `synthesized:false` template renders) |

**Correction**: the original draft's `groundedIn` and `respondingTo` fields do not exist and are NOT introduced — `provenance` and `inReplyToSeq` are the real, already-wired equivalents and are reused verbatim.

**Sub-investigation attribution (US3, corrected)**: no new field is needed. Per `research.md` D5, `filterChatEvents` (`apps/web/src/features/warroom/ChatStream.tsx:23-49`) already keys its `subTab` filter on `payload.humanActorId` — a real reply produced for a sub-investigation-scoped question is attributed to the SAME `humanActorId` the source `chat.message` carried (no new field on `agent.message` required); `filterChatEvents` itself must be widened (see Requirements below) to admit `agent.message`/`chat.message` rows into a non-`'all'` tab at all, since today it excludes both entirely.

**Validation rules**: `synthesized === true` ⇒ `provenance` MUST be non-empty (a genuine turn always cites something, per FR-006) — the FR-007 honest-failure-message case stays `synthesized: false` (it is a template notice, not a failed model turn) and so is not subject to this rule at all.

**Lifecycle**: append-only, unchanged.

## Directed-Turn Rate Window (D2) — unchanged from original draft

| Field | Type | Notes |
|---|---|---|
| key | `incidentId` (main room) or `(incidentId, humanActorId)` (US3, corrected key — see Agent Turn Record above; there is no separate `subInvestigationId`, sub-investigations are keyed by `humanActorId`) | two independent budgets, per FR-009 |
| window | rolling 60s, same algorithm as today's `rateOk()`/`markReacted()` (`chat-reaction.service.ts:411-421`) | only the storage backend changes — Redis (already a `core-api` dependency, confirmed `apps/core-api/package.json:51`) instead of the current in-process `Map` |
| `maxPerMin` | existing `CHAT_REACTION_MAX_PER_MIN` config (default 6, `config.schema.ts:178`, confirmed), reused as-is | no new config surface unless tasking finds the sub-investigation budget needs its own default |

## Code Finding Widget (corrected — dual-enum, not single-schema)

A new value in TWO enums that must be widened together (research D4's correction): `WidgetTypeSchema` in `libs/contracts/src/dto/agent.ts:10` (confirmed unused at runtime beyond its own test file) AND the actually-enforced, hand-duplicated copy at `libs/diagnosis-agent/src/tools.mjs:125`. See `contracts/codefinding-widget.md` for the exact payload shape — unchanged in substance from the original draft (`codeRef` + captured snippet), backed by the already-shipped `CodeRefSchema` (`agent.ts:36-46`, corrected line range).

| Field | Type | Notes |
|---|---|---|
| `codeRef` | `CodeRefSchema` (existing) | unchanged shape, reused verbatim |
| `snippet` | `{ lines: string[]; startLine: number }` | captured at finding time, never re-fetched, per Clarification Q3 |
| `findingSeq` | number | which `agent.finding`/`edge.finding` event this widget presents |

**Producer note (new, from research D4)**: today, only the EDGE path (`libs/edge-consolidation/src/events.ts:65,70`) produces `codeRef`-carrying findings — the diagnosis-agent engine (`libs/diagnosis-agent/src`) does not yet. US4 is independently testable via the edge path (the spec's own Independent Test already allows this); whether the engine itself also gains this capability is a Phase 2 tasking decision.

## Service→Repository Mapping (automatic) — corrected storage target

**Correction**: this is NOT an `OrgMemoryEntry` as the original draft claimed (that table has no JSON payload column and incompatible `confidence`/`status` enums for the structured mapping fields — confirmed by direct schema read, `libs/persistence/prisma/schema.prisma:991-1021`). The mapping's structured data lives where the EXISTING manual mapping already lives:

### Authoritative store: `ConfigStore` (via `IntegrationsService.patchConfig()`)

Extends the GitHub connection's existing `repoMappings` array (real shape confirmed: `{ service: string; owner: string; repo: string }`, read at `apps/core-api/src/triggers/github-webhook.controller.ts:145`) with two additive fields:

| Field | Type | Notes |
|---|---|---|
| `service` | string | **corrected field name** — not `serviceId`; matches the existing entry shape exactly |
| `owner` / `repo` | string | unchanged, existing fields |
| `path` | string, optional | **new** — no existing entry has this today; monorepo sub-path |
| `provenance` | `'manual' \| 'automatic'` | NEW |
| `status` | `'confirmed' \| 'pending-confirmation'` | NEW — a manual entry is always `confirmed` (today's implicit behavior, made explicit) |
| `confidence` | number (0–1), optional | present only for `provenance:'automatic'` |

Written via the ALREADY-EXISTING, deliberately-generic `IntegrationsService.patchConfig()` merge-preserving update (confirmed real, built for exactly this kind of additive config growth) — not a new write path.

### Citable mirror: `OrgMemoryEntry` (satisfies FR-017)

A SEPARATE write, for cross-incident citability (the structured owner/repo/path data is NOT duplicated here — only a human-readable summary), using fields the table already has (no migration, confirmed against `schema.prisma:991-1021`):

| `OrgMemoryEntry` field | Value for this feature |
|---|---|
| `subjectType` | `'service'` (an already-valid enum member) |
| `subjectKey` | the service name |
| `tags` | `[owner, repo]` (searchable) |
| `title` / `summary` | a human-readable "maps to `owner/repo`" sentence |
| `confidence` | `'established'` for a confirmed mapping, `'unconfirmed'` for `pending-confirmation` — **the existing enum already fits this exactly**, corrected from the original draft's invented `number 0-1` |
| `status` | `'active'` — unchanged, the mapping's own confirmation state lives in `confidence` above, not here |

**Validation rules (corrected to the real store)**: FR-016 — before `patchConfig()`-writing an `automatic` entry for a given `service`, the write path MUST check the existing `repoMappings` array for a `provenance:'manual'` (or legacy, provenance-less — treat as manual for safety) entry for that same `service` and skip rather than overwrite.

**Open item, honestly unresolved (research D6)**: what "the organization's known services" enumerates from — no `Service` entity exists in the schema. Left for `/speckit-tasks` to decide and record, not guessed here.

## `ConnectedPlugin` (widened, research D9 corrected)

`libs/signals/src/registry/registry.ts:31-40` (corrected line range) gains one new optional field:

| Field | Type | Notes |
|---|---|---|
| `contextHint?` | string | assembled in `TenantPluginRegistry.listFor()` (`apps/core-api/src/signals/tenant-plugin-registry.ts:88`, corrected — NOT the base `PluginRegistry.list()`), consumed by a WIDENED `deriveOpeningNarrative()` signature (`opening-context.ts:71`) via a new optional parameter threaded through `DiagnosisService.loadOpeningNarrative()`/`startRun()` (`diagnosis.service.ts:182-190,330-337`) — explicitly never assigned into `ctx.scope`, preserving the file's confirmed-real prompt-injection-proof invariant |
