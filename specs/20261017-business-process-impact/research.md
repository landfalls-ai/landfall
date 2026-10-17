# Research: Business-process impact mapping

Grounded in `origin/dev` as of 2026-10-17. Each decision cites the code it rests on.

## R1. Extend the architecture map, do not build a second store
- **Decision**: add `'business_process'` to `ArchitectureElementType` (`libs/architecture-map/src/types.ts:12`). Processes reuse `architecture_elements`, `architecture_relationships`, `architecture_events`, `architecture_sources`, `architecture_evidence`, conflicts and the "why" view.
- **Verified**: `element_type` is a plain `TEXT NOT NULL` (`migration 0059_architecture_map`, line 107). The only `CHECK` clauses in that migration are RLS `WITH CHECK` policies. The vocabulary is closed in TypeScript only, so there is no constraint to alter.
- **Rationale**: provenance, human correction, conflict handling and tenant isolation come for free (spec Clarification Q1).
- **Alternatives**: a separate `business-processes` lib duplicates the graph, the event log and the conflict flow. Rejected.
- **Consequence to handle**: `relevance-adapter.ts` maps every non-external element to subject type `service` and feeds it to the diagnosis agent. Processes must be filtered out of that path (`postgres-architecture-relevance.ts`) so existing agent context is unchanged (FR-018).

## R2. Direction and traversal
- **Decision**: a link is `from = process`, `to = resource`, type `depends_on` (the only relationship type, `types.ts:19`). Impact walks relationships in reverse: start from the incident's technical elements, follow edges where `to` is the current node, collect each `from`.
- **Bounds (FR-017, determinism)**: breadth-first, visited set (terminates on cycles), depth cap 6, node-visit cap 2000, at most 25 processes returned, each with its shortest path. Ties break on depth, then normalized title, then id. Returns `truncated: true` plus a count when any cap bites.
- **Only active, non-deleted** elements and relationships are walked. A `conflicted` element is walked but never counts as established.
- **Pure**: new `libs/architecture-map/src/impact.ts`, no I/O, no clock, no model.

## R3. Which technical elements does an incident involve?
- **Decision**: the union of (a) the entities on the incident canvas widgets (`CanvasWidgetView.entity {kind,id,label}`, `libs/mcp-gateway/src/types.ts:950`), and (b) the typed resource entities on admitted, non-quarantined findings (the same typed resource the learning pass already reads, `libs/org-memory/src/learning.ts`, `resourceKind`). Each is resolved to a map element with the existing `findObservedElement` (key, then title; `matching.ts:141`).
- **Quarantine**: inputs come from the already-filtered claim set the brief uses, so quarantined content is unreachable (FR-015).
- **Resolved at implementation (T006)**: no reader exposes typed finding entities to `IncidentReader.managerBrief`; canvas-widget entities are the only structured link from an incident to the map today. v1 therefore resolves canvas entities only, which satisfies every acceptance scenario. Adding finding entities is a follow-up.

## R4. `observed` versus `at-risk`
- **Decision**: a process is `observed` iff at least one of: (a) a member-reported impact for that process on this incident (new, R5); (b) an admitted, non-quarantined `observation`-class claim whose typed entity is that process. Otherwise, reachable only through a dependency, it is `at-risk`.
- **As built**: the traversal supports (b), but no claim carries a typed process entity today, so v1 feeds it no claim evidence (`claims: []`). Only member reports make a process `observed`. Claim evidence is a follow-up that needs a way to type a claim to a process.
- **Rejected**: inferring `observed` from "a linked resource is failing". That is exactly the dependency-reachable case the spec labels `at-risk`, and promoting it would make every downstream process "down" the moment a data store alerts.
- **Rejected**: matching process names inside free-text claims. A string heuristic is a false-positive source on a forwarded paragraph.
- **Established**: an entry is established iff the process element is `established`, every relationship on its shown path is `established`, and (for `observed`) the evidence is a member report or a claim that classifies `established` under 034's gate. With the corroboration gate off (its shipped default) claim evidence is never established, so only member reports can feed the forwardable paragraph. This is the honest consequence of 042's rule.

## R5. One new timeline event: `process.impact_reported`
- **Decision**: append `process.impact_reported { processId, reportedBy, withdrawn? }` to the incident timeline. A withdrawal is a later event with `withdrawn: true` from the same author.
- **Rationale**: a human assertion needs a durable, attributed home (Principle IV) and is the only evidence the deterministic brief can treat as established with the corroboration gate off. It also gives the later learning phase its ground truth.
- **Precedent**: feature 051 recorded the same kind of considered exception (`voice.recording_expired`). Recorded under Complexity Tracking.
- **Additive**: the field is read only by the new projection. No existing consumer changes.

## R6. Process profile storage
- **Decision**: new table `business_process_profiles` (migration `0078`), one row per process element: `owner`, `criticality_tier`, `rto_minutes`, `workaround`, `affected_who`. Tenant-scoped, `ENABLE` and `FORCE ROW LEVEL SECURITY`, policy `tenant_isolation`, `GRANT ... TO landfall_app`, copying `0059`'s block exactly.
- **Event-sourced**: every change appends `element.profile_updated` (new member of `ArchitectureEventType`) with the full new values in the payload; the table is a rebuildable projection, like the element tables.
- **Redaction**: free-text fields pass through the existing architecture redactor on write (`test/redaction.spec.ts` covers it). No revenue or customer-count field exists in v1, so there is nothing numeric to leak; `rto_minutes` and the tier are non-sensitive.
- **Alternative**: columns on `architecture_elements`. Rejected: puts business fields on a technical row and makes every existing read carry them.

## R7. Catalog seeding (Story 2)
- **Document upload**: add `'business'` to `ArchitectureDomain` (`policy.ts:27`). Business-domain uploads reuse the existing size and type policy and the existing extraction call; the extraction schema gains `processes[]` (name, summary, attributes, `dependsOn[]` names). Validation drops any process or link naming something not stated in the document. Explicit statements become `established` with the document as source; the existing supersede, duplicate and conflict flows apply unchanged.
- **Guided conversation**: a fixed, deterministic question list (what do customers do, what must run daily, what do staff rely on) posted as one form. Each answer line becomes a candidate process, `unconfirmed`, never a model call. It is cheaper, testable, and cannot hallucinate a process. A conversational LLM interviewer is a follow-up.
- **From incidents**: extend the learning draft (`validateLearningDraft`, `learning.ts`) with an optional `processes[]`, created through `observeFromIncident` as `unconfirmed` elements with an `incident` source. Optional and additive; absent means identical output to today.

## R8. Brief integration
- **Decision**: `BriefInput.businessImpact?: BusinessImpactInput | null` and `ManagerBriefView.businessImpact?`, declared as local structural types (`brief.ts` imports nothing from `@landfall/*`, see the `onCallSchedule` note there; `types.ts` has one pre-existing type import, and this feature adds none). Absent input renders a brief byte-identical to today, the pattern 054 and 028 used.
- **Wording**: fixed templates, no model. The forwardable paragraph gains one sentence listing only established, observed processes; if entries were withheld the brief says so in its own `unknowns`, not in the paragraph.
- **Wiring**: `IncidentReader.managerBrief` (`apps/core-api/src/mcp-gateway/incident-reader.ts:649`) calls a new `ArchitectureMapService.computeBusinessImpact` and passes the result next to `orgHistory` (line 731).

## R9. Room widget
- **Decision**: a read-only widget type `w-business-impact`, fed by `GET /o/:slug/incidents/:incidentId/business-impact`, rendered in `libs/warroom-ui`. It lists entries with label pills, the why-path, and a "Report as affected" action for members. Following `libs/dual-track/src/widget.ts` for the plan-entry shape. Exact registry files are confirmed at implementation.

## R10. Roll-out safety
- **Decision**: flag `BUSINESS_IMPACT_ENABLED`, default off, mirroring `SELFMON_ENABLED` and `VOICE_AUDIO_ENABLED`. Off: the new routes are not registered, the brief input is never built, the learning draft does not ask for processes, and the relevance filter is a no-op. This is what makes SC-007 hold by construction.

## R11. Authorization
- **Decision**: catalog writes and link confirmation reuse the architecture-map controller's existing `PoliciesGuard` + `@RequirePermission` used by `POST elements` (`architecture-map.controller.ts:106`); the exact permission name is read from there at implementation. Reads use the member guard. Impact reports require incident membership.

## R12. Performance
- **Decision**: two tenant-scoped queries (active elements, active relationships) per request, then in-memory traversal. For 200 processes and a few thousand edges this is a few milliseconds. No cache in v1 (stateless, N-up safe).

## R13. As built: processes are opt-in on the store reads
`listActiveElements` and `listActiveRelationships` omit `business_process` and any link touching one unless the caller passes `includeProcesses` (only `BusinessImpactService` does). This replaced the narrower relevance-only filter planned in R1, after finding seven consumers (the Architecture page and picture, topology graph, resources list, learning pass, vault export, agent relevance) that map `elementType` to a label or node kind. The existing architecture-map integration spec passes unmodified, and a new integration assertion covers `GET /architecture-map` and `/picture`.

## R14. As built: what is not done
- **Proposals from past incidents (FR-006, third source).** Not built. It means changing the live learning prompt and validator, which cannot be evaluated here without a model, and the risk is degrading the existing learning output. The document and questionnaire sources are built. Named follow-up in `specs/NEXT-SPEC.md`.
- **MCP brief end to end.** The section and paragraph rules are unit tested and the reader hook is a single call to the service the integration spec drives, but the OAuth handshake that carries the brief was not exercised.
