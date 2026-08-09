# Research: Org Memory

Each item below resolves one open question from `spec.md` or the Technical Context, grounded in what
actually exists in the codebase today (verified by reading the source, not inferred from prior specs'
narrative summaries).

## R1 — Where does classification/quarantine actually live, and how does Org Memory reuse it?

**Decision**: Org Memory's admission gate calls the *exact same* two functions every existing agent-context
consumer calls, in the same order, with no third implementation:

```ts
const quarantineFiltered = excludeQuarantined(timeline);
const rows = admittedOnly(quarantineFiltered, viewer, filterOpts);
```

from `apps/core-api/src/vetting/context-filter.ts`, followed by `classifyClaims()` from
`libs/mcp-gateway/src/confidence.ts` to get the `established` / `working-theory` split (`Confidence` type,
`libs/mcp-gateway/src/types.ts:82`). A claim whose `seq` is in `quarantinedSeqs` never reaches the
classifier at all (the classifier returns `null` for it — quarantine is a deletion, not a label).

**Rationale**: This is precisely the corroboration/quarantine machinery FR-002/FR-003 require, and it is
*already* the single chokepoint both the diagnosis agent (`diagnosis.service.ts:170-171`) and the
chat-reactive agent (`chat-reaction.service.ts:157-158`) use. A fourth reimplementation would be the exact
mistake the platform has avoided at every prior integration point.

**Alternatives considered**: A separate, Org-Memory-owned admission check — rejected outright; it would let
"established" mean two different things depending on which feature is asking, which is worse than useless
for a feature whose entire premise is that "established" can be trusted.

## R2 — What does "postmortem finalized" (FR-001) map to in code?

**Finding**: There is no finalization concept anywhere in `libs/scribe`. `buildPostmortem()` is a pure,
stateless projection recomputed from the timeline on every read; the only related event,
`scribe.postmortem.drafted`, is a human-triggered *snapshot save*, not a lock, and an incident can close
with zero drafts ever saved.

**Decision**: Operationalize "closed and postmortem finalized" as **incident lifecycle reaching a closed
state** (the existing `status.changed` transition to closed/resolved) — not scribe's draft-save event.
Extraction reads the timeline as of that moment through the same `excludeQuarantined` → `admittedOnly` →
`classifyClaims` pipeline described in R1, independent of whether anyone ever clicked "save draft" in the
Scribe UI. This is the only definition of "done" that is guaranteed to exist for every incident.

**Rationale**: Requiring a human-triggered scribe save as a precondition would silently orphan every
incident nobody bothered to draft a postmortem for — most of them, going by feature 008's own description
of the draft as a UI convenience, not a required step.

**Alternatives considered**: Trigger on `scribe.postmortem.drafted` — rejected, not universal. Trigger on
*both* (closed AND a draft exists) — rejected as unnecessary extra coupling to a UI action that has no
bearing on whether the underlying facts are corroborated.

## R3 — What triggers extraction, and how is it idempotent across replicas?

**Decision**: An event-reactive listener service (structurally identical to `ChatReactionService`), not a
periodic sweep. It subscribes to the same `landfall.events.*.incident.*` NATS wildcard, reacts to the
closing `status.changed` event, and claims at-most-once by **appending a marker event into the incident's
own timeline** (`memory.extraction.completed`, system actor), exactly mirroring `ChatReactionService.claim()`'s
compare-and-append-by-`sourceSeq` pattern (`chat-reaction.service.ts:104-125`) rather than a new table, a
Redis lock, or a cron tick.

**Rationale**: Extraction is triggered by a single, already-existing event on a single incident — there is
nothing to *enumerate* the way voice-recording expiry or SLO evaluation need to enumerate "which tenants
have a row past some threshold right now." The tenant-sweep `SECURITY DEFINER` pattern (040/051) solves a
different problem (time-based conditions across many rows with no triggering event) and would be the wrong
tool here — reaching for it anyway would add a cron, a lock, and a poll interval to catch an event the
platform already fires. Piggybacking the idempotency marker onto the incident's own timeline, rather than a
new tracking table, keeps Constitution Principle IV's "the log is the source of truth" honest: whether
extraction ran for a given incident is itself a fact recoverable by replaying that incident's own events.

**Alternatives considered**: A `SECURITY DEFINER` sweep over closed-but-unextracted incidents (the
originally-assumed approach, before verifying the code) — rejected once R2/R3's research showed there is no
polling condition to sweep for; a dedicated `org_memory_extraction_runs` tracking table — rejected as a
second idempotency mechanism when the timeline already provides one everywhere else in this codebase.

## R4 — How does the write path stay event-sourced (Constitution Principle IV) when memory spans incidents?

**Decision**: Two tables, not one. `org_memory_events` (tenant-scoped, RLS, append-only) is the source of
truth — `memory.entry.created` / `memory.entry.revised` / `memory.entry.conflict_flagged` /
`memory.entry.downgraded` / `memory.entry.corrected` / `memory.entry.deleted`, each carrying a pointer back
to the source incident and, where applicable, the specific claim (`incidentId` + `seq`) it was derived from.
`org_memory_entries` (tenant-scoped, RLS) is a materialized **projection** of that log, kept in sync inline
by the same service that appends — the same relationship an incident's current state has to its own event
log, generalized one level up to "an organization's state," since no single incident's timeline is the
right home for a fact that outlives it.

**Rationale**: A single mutable `org_memory_entries` table with no backing log would be exactly the
"independently mutated record" Principle IV forbids, and would silently violate FR-006 (prior content must
remain recoverable) the first time an entry is revised.

**Alternatives considered**: Storing revision history as a JSON array column on the entry row itself —
rejected; it's an ad hoc, unqueryable log wearing an event log's clothes, and every other durable log in
this codebase is a real table other things can query and replay.

## R5 — How does the downgrade (FR-015) get detected, given quarantine/reclassification can happen after an incident closes?

**Decision**: The same extraction listener also subscribes to vetting-decision events
(quarantine/admission-changing events) on **already-closed** incidents. On such an event, it checks whether
that incident is recorded as the source of any `org_memory_events` row (matched on the specific
`incidentId` + `seq` recorded at extraction time in R4) and, if the now-quarantined or now-demoted claim was
what an entry's `established` content rested on, appends `memory.entry.downgraded` — entry retained, marked
superseded, never deleted (per the user's explicit direction during clarification).

**Rationale**: Recording the exact source `seq` at extraction time (R4) is what makes this precise instead
of a fuzzy re-scan — the downgrade check is "is this specific claim still admitted?", the identical question
`excludeQuarantined`/`admittedOnly` already answer, asked again later against the same claim.

**Alternatives considered**: A periodic re-validation sweep across all memory entries — rejected as
unnecessary polling for something with a real triggering event (a vetting vote), and inconsistent with R3's
event-reactive design for the same class of problem.

## R6 — Buy vs. build for "agent memory" (Constitution Principle I)

**Decision**: Reject Mem0, Zep, and Letta/MemGPT. Build on the existing Postgres substrate (a new pair of
RLS-protected tables, per R4), the same way every other tenant-scoped durable state in this codebase is
built.

**Rationale**: Each of the three is a *separate stateful service* that would need its own multi-tenant
isolation story built from first principles — none of them ship Landfall's row-level-security model, and
adopting one would mean either giving it its own credential/network surface per tenant or funneling
plaintext cross-tenant data through a single shared instance, the exact class of bug Principle II exists to
prevent. Postgres+pgvector is already the sanctioned, RLS-proven substrate for every comparable
tenant-scoped table added since feature 041 (`integration_configs`) and feature 051 (`voice_recordings`) —
using it again is *less* new infrastructure than adopting a fourth vendor, not more.

**Alternatives considered**: Mem0 (open-source, but stateful and not RLS-aware), Zep (hosted or
self-hosted, same isolation gap), Letta/MemGPT (an agent-runtime abstraction, not a multi-tenant knowledge
store — wrong layer entirely for what this feature needs).

## R7 — Relevance/retrieval mechanism: does this feature need embeddings on day one?

**Decision**: No. Retrieval for the P1/P2 stories is structured matching over `subject_type` + `subject_key`
+ a small tag set derived from postmortem content (service names, dependency names, alert identifiers) —
not semantic search. Real embedding-based retrieval is an explicit, named follow-up, not built in this
increment.

**Rationale**: `libs/triggers/src/similarity.ts` already establishes the precedent for exactly this
trade-off in this codebase — its own header comment states it does "keyword overlap only" and that
"pgvector semantic similarity is a later enhancement." The `vector` Postgres extension is already enabled
(migration `0007_pgvector`) but genuinely unused by any shipped feature; nothing here needs to be the first
consumer. Deferring embeddings also sidesteps a real new-dependency decision (an embedding provider) that
has no urgency yet: FR-008 already requires the investigating agent to degrade perfectly gracefully when
memory has nothing relevant, so a retrieval mechanism that sometimes misses a subtler match is an accepted,
bounded cost, not a correctness bug — very different from getting admission (R1) wrong.

**Alternatives considered**: Bedrock Titan Text Embeddings (prod) + Ollama-hosted embedding model (dev),
mirroring the diagnosis agent's own existing dual-provider pattern (`LANDFALL_AGENT_PROVIDER`,
`libs/diagnosis-agent/src/model.mjs:17-53`) — recorded here as the natural next step *if* keyword/tag
matching proves insufficient in practice, specifically because it reuses credentials/providers this
codebase has already adopted (no new vendor) rather than introducing Voyage/OpenAI. Not built now because
nothing yet demonstrates keyword/tag matching is insufficient.

## R8 — Where does the diagnosis agent integration seam live, and how is FR-008 (never block) enforced?

**Decision**: A new `ports.orgMemory.query(topic)` capability added to the same inline `ports` object
diagnosis.service.ts already assembles (lines 133-217) — the single seam between the Strands engine and
everything it can read, alongside `ports.data`, `ports.discover`, and `ports.room`. The port's implementation
wraps the actual lookup in a timeout + catch-all, mapping *any* failure (timeout, missing table for a
brand-new deployment, transient DB error) to the same "nothing on record" result the agent already knows how
to handle when memory is genuinely empty — never a thrown error the agent loop has to special-case.

**Rationale**: This is the only place in the diagnosis agent's construction that already exists for exactly
this purpose — every other tool the agent can call is wired here. Treating a failed lookup identically to an
empty result (rather than distinguishing them to the agent) is what makes FR-008's "no error, no visible
delay, no degraded output" verifiable by construction rather than by hoping every call site remembers to
catch it.

**Alternatives considered**: A pre-computed context block injected before the agent starts reasoning (the
originally-drafted Story 2 shape) — rejected per the clarification session; the second brain is bookkeeping
the agent may consult, not infrastructure the investigation depends on.

## R9 — Exposure via chat and the MCP gateway

**Decision**: Chat (Story 3) plugs in immediately after the existing `excludeQuarantined` → `admittedOnly`
composition in `chat-reaction.service.ts` (~line 158), alongside the existing `findings`/`hyp`/`prop`
derivation — same shape as `ports.orgMemory`, same "nothing on record beats a guess" contract.

MCP exposure (Story 4) is one new entry in `READ_TOOLS` (`libs/mcp-gateway/src/tools.ts`), one new `case` in
`dispatchTool()`'s switch (`libs/mcp-gateway/src/mapping.ts`), and one new method on `IncidentReader`
(`apps/core-api/src/mcp-gateway/incident-reader.ts`) — the existing scope/read-only/catalog gates in
`dispatchTool` apply unmodified, so a write attempt through this surface is refused by machinery that
already exists, not new code. The manager brief gets one new named, typed field on `BriefInput`
(`libs/mcp-gateway/src/brief.ts`) rendered through its own fixed template — consistent with the brief's
existing allow-list-only design (no generic context blob, ever).

**Rationale**: Both are additive uses of machinery this codebase already has for exactly this class of
problem; neither requires new plumbing.

## R10 — Migration numbering

**Finding**: Latest applied migration is `0028_edge_auto_attach`
(`libs/persistence/prisma/migrations/0028_edge_auto_attach/`). This feature's migration is
**`0030_org_memory`**.

## R11 — Admin surface (Story 6) permission model

**Decision**: Reuse the existing RBAC (`RolesGuard`) + resource-scoped CASL `PoliciesGuard` pattern used by
every other admin-only mutation surface in the platform (Constitution Principle II/VI) — no new permission
tier. View/correct/delete routes require the organization-admin role, exactly like the admin configuration
endpoints added in features 041/043.

**Rationale**: FR-012/FR-013 are a standard admin-vs-member distinction the platform already has a single,
audited mechanism for; inventing a second one for this feature would be an unjustified deviation with no
compensating benefit.

## R12 — `apps/web` admin surface: which existing pattern does the UI follow?

**Decision**: The org-memory admin page is a new section inside `OrgDashboardPage.tsx`'s existing `settings`
tab (alongside `general`/`members`/`security`/`billing`), not a new standalone route — this is the
established post-048 home for admin settings surfaces (`IntegrationsPanel`/`SecurityPanel` are already
there; older standalone pages like `SecuritySettingsPage` are now legacy shims that just redirect in). Data
fetching follows the newer, feature-048-era convention — a `useOrgMemory(slug)` hook built on TanStack React
Query (`useQuery` for the list, `useMutation` + `queryClient.invalidateQueries` for correct/delete),
mirroring `apps/web/src/features/integrations/useIntegrations.ts` — not the older bespoke
`useState`+`useEffect` pattern still present in `Invitations.tsx`/`SsoConfig.tsx`. There is **no
client-side admin check**: the page renders for any org member exactly like `GuestJoinConfig.tsx` already
does ("admin-gated server-side; a non-admin gets a friendly message"), and a `403` is shown via the existing
`humanizeApiError`/`ApiErrorNotice` convention rather than a bespoke client-side role gate.

No generic "list with inline edit/delete" component exists yet in `apps/web` — the closest precedents are
`Invitations.tsx` (list + per-row delete, `revokingId` disables just the acted-on row) and
`IdentityProviderSettings.tsx`/`ProviderDetail.tsx` (inline edit-form-per-record, `busy`/`saving` disable
state). This feature is the first to need both list-with-status-badges (mirror `VettingPanel.tsx`'s
`doc-row`/`Badge` shapes for `confidence`/`status`) and inline edit-and-delete together, so a small new
shared component is expected rather than a drop-in reuse — flagged here rather than in Complexity Tracking
because it's ordinary UI work, not a constitutional deviation.

**Testing**: `apps/web` unit tests run under Jest with no jsdom (`renderToStaticMarkup` + string assertions,
API module mocked wholesale via `jest.mock('../../api', ...)`) — interactive state transitions (edit/save/
delete) are unit-tested by extracting them into the `useOrgMemory` hook's pure logic, not through simulated
DOM clicks (there is no `@testing-library` in this app). An end-to-end "admin browses/edits/deletes an
entry" scenario belongs in `apps/web/test/e2e/` (Playwright), alongside `tour.e2e.ts`/`smoke.e2e.ts`.

**Rationale**: Every choice here is "do what feature 048's integrations page already does," which is the
newest, most-imitated precedent in the app — introducing a third data-fetching convention or a bespoke
admin-check pattern would add inconsistency this codebase has already been consolidating away from.

**Alternatives considered**: The older `useState`/`useEffect` fetch pattern — rejected only because
React Query is now the newer convention, not because the older pattern is broken; a bespoke client-side
role check — rejected, since every existing admin page already trusts the server 403 exclusively.

## R13 — Edge Bridge is no longer part of this monorepo (Story 7)

**Finding**: `libs/edge-bridge` doesn't exist here anymore. Feature 050 (already merged) extracted it
verbatim into a new public repository, `landfalls-ai/landfall-cli`, pulled back into this monorepo only as
a git-pinned devDependency (`apps/core-api/package.json`: `"landfall-cli": "github:landfalls-ai/landfall-cli#v0.1.1"`)
for one integration-test harness. Its 11 existing tools live in that repo's `src/tools.mjs`/`src/client.mjs`,
dispatched by a hand-rolled stdio JSON-RPC server (`src/mcp.mjs`) — structurally nothing like
`libs/mcp-gateway`'s `READ_TOOLS`/`dispatchTool` catalog, and with no built-in read-only/scope gate: its
existing tools freely mix reads (`get_brief`) and writes (`post_finding`, `propose_action`).

**Decision**: Story 7 is a **cross-repo change**, sequenced explicitly rather than folded silently into the
same task as everything else: (1) the actual read logic and its HTTP endpoint are built in this monorepo
first — usable immediately and testable on their own; (2) a new tool + client method are added to
`landfall-cli` in a separate PR there, tagged, and released per the manual runbook feature 050 already
documented (`specs/050-extract-cli-homebrew/quickstart.md`); (3) this monorepo's pinned devDependency
version is bumped only if/when the integration suite needs to exercise the new tool end-to-end. Read-only
is enforced **by omission**, not by a shared gate — no write-capable handler (e.g. "correct" or "delete") is
ever added for org memory on this surface — an accepted, explicit asymmetry from Story 4's hosted-gateway
design (which has a real read-only gate to lean on) rather than a silent inconsistency.

**Rationale**: Treating this as a same-repo diff (my original assumption, before verifying) would have been
wrong and would have produced a plan step nobody could actually execute — there is no `libs/edge-bridge`
left to edit. Explicitly staging the monorepo-side work ahead of the cross-repo release also means Story 7's
core value (the read logic existing and being correct) doesn't sit blocked behind an external repo's release
cadence.

**Alternatives considered**: Vendoring a second copy of the relevant CLI code back into this monorepo to
avoid the cross-repo step — rejected; this is exactly the "quietly reintroducing coupling feature 050 spent
effort removing" trap its own plan warned about.

## R14 — Edge Bridge has no org-wide mode; where does "organization-wide summary" (FR-017) come from?

**Finding**: `EdgeBridgeClient` hardcodes its request base as `/o/${slug}/incidents/${incidentId}` — every
one of its 11 tools, and the edge-session auth claim itself, is pinned to one incident, with no org-only path
anywhere in the client or the server-side `EdgeController`. An organization-wide summary is a genuinely new
capability class for this surface, not an existing shape to extend.

**Decision**: Reuse the aggregation *pattern*, not invent a new one — `libs/org-metrics/src/metrics.ts`
(`computeOrgMetrics`/`rollupOrgMetrics`) already does exactly this shape of work (a pure, I/O-free fold over
many incidents' event-sourced timelines into an org-level rollup), exposed via a member-gated
`@Controller('o/:slug/metrics')` (`apps/core-api/src/metrics/metrics.controller.ts`). Org Memory's summary
is a sibling: a pure `computeOrgMemorySummary()` fold over `org_memory_entries` (counts by subject/status,
recent activity), exposed via a new member-gated `GET /o/:slug/memory/summary` built the same way. On the
`landfall-cli` side (R13), this requires the client to grow a second, org-scoped base-URL builder alongside
its existing incident-scoped one — a real, acknowledged structural change, not a one-line addition.

**Rationale**: `libs/org-metrics` is the direct, already-proven precedent in this codebase for "summarize
across many incidents at the organization level" — reusing its shape keeps Org Memory's summary consistent
with how the platform already answers this class of question, rather than a second, competing aggregation
approach.

**Alternatives considered**: Folding the summary into the existing per-incident history tool's response —
rejected; "how much does the org know in total" and "what's relevant to this incident" are different
questions with different scopes, and conflating them would make the incident-scoped tool's response size
depend on total organizational history rather than the incident at hand.

## R15 — "The landing page" (Story 8) is `apps/marketing`, not `apps/landing`

**Finding**: `apps/landing` — the app literally named "landing" — is a deliberate, bare static placeholder:
270 lines of framework-free HTML/CSS, one screen (logotype + one tagline), explicitly documented in its own
`vite.config.ts` as having no sections to extend. The feature-rich public site with a hero, a features grid,
and multiple capability-deep-dive sections (the thing "the landing page" evidently meant) is
`apps/marketing`, a separate Vite+React app with its own independent design system
(`apps/marketing/src/ds/`, explicitly documented as intentionally distinct from `apps/web/src/ds`'s
product-UI look).

**Decision**: Story 8 targets `apps/marketing`. The new section follows the site's existing
"single-capability deep-dive" template (used for the feature-029 vetting section): an eyebrow label, a
metaphor-driven headline in the site's established nautical voice, one plain-language paragraph translating
the metaphor to the actual mechanism, and a numbered `lf-grid-4` card row — reusing existing `ds/` primitives
(`Card`, `lf-eyebrow`, `lf-h2`, `lf-intro`) with zero new colors, fonts, or component types, matching FR-019.
No diagram/illustration is introduced either — this site's established precedent for "how something works"
is a numbered card grid, never a technical diagram or screenshot, so Org Memory's section follows suit
rather than introducing the site's first architecture diagram.

**Rationale**: Verified rather than assumed which app was actually meant, per this feature's own established
practice of grounding every decision in what the code actually does — "the landing page" as literally named
would have meant editing a page with no sections at all, definitionally unable to satisfy Story 8.

**Alternatives considered**: Extending `apps/landing` instead, or introducing a new illustration/diagram
style for this one section — both rejected; the former contradicts what "landing page" evidently meant in
context, the latter would make this the only section on the site with a visual language of its own,
violating FR-019's "no new visual element" requirement.
