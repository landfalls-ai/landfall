# Phase 0 Research: Configurable Incident Lifecycle Workflows

## R1: How incident state is projected today, and how to add a stage dimension

**Decision**: Add a new event type `stage.changed` (payload `{stage}`) to
`INCIDENT_EVENT_TYPES`/`applyEvent` in `apps/core-api/src/incidents/incident-events.ts`, and a
new `stage: string | null` field to `IncidentState`, following the exact same pure-reducer pattern
every other field already uses (`severity.changed` → `severity` is the closest precedent: a single
event type, folded by simple override, no cross-field interaction).

**Finding**: `incident-events.ts` (316 lines, read in full) is a small, pure, dependency-light
reducer: `INCIDENT_EVENT_TYPES` (a const array), `IncidentState` (a flat interface), `applyEvent`
(a switch statement, one case per type, unknown types ignored — forward-compatible), and
`projectState` (a fold). `status` is a free string with only `resolved`/`closed` treated as
terminal (`TERMINAL_INCIDENT_STATUSES`). No existing field encodes anything like a lifecycle
stage.

**Rationale**: This is the platform's own established, minimal-surface pattern for "add one more
fact the timeline tracks" — confirmed safe to extend (the switch's `default: return state` means
an unrecognized-by-old-code event type is silently ignored by any reader that hasn't picked up
this change yet, so this is backward-compatible by construction, the same property `demo.marked`/
`selfmon.marked`/`edge.provisional` all relied on when they were added).

## R2: How an event actually gets appended, and who's allowed to append `stage.changed`

**Decision**: No new endpoint needed. Route stage transitions through the existing generic
`POST /o/:slug/incidents/:id/events` (`IncidentsController.appendEvent` → `IncidentsService.appendEvent`),
the same path `status.changed`/`widget.pinned`/etc. already use. Add `'stage.changed'` to
`HUMAN_ONLY_EVENT_TYPES` in `libs/contracts/src/dto/incidents.ts` (currently `['status.changed',
'widget.pinned', 'widget.unpinned', 'remediation.applied-externally']`) so an edge/guest principal
cannot advance a stage, mirroring exactly how `status.changed` (a human decision) is already gated.

**Finding**: `IncidentsController.appendEvent` already does `if (req.user?.edge &&
isHumanOnlyEventType(body.type)) throw new ForbiddenException(...)` — a single predicate-driven
gate, additive to extend. `isHumanOnlyEventType`/`HUMAN_ONLY_EVENT_TYPES` live in
`libs/contracts/src/dto/incidents.ts`, imported by both the controller and service.

**Rationale**: Reuses the exact mechanism and precedent this repo already uses for "this is a human
decision, not something an edge-scoped agent principal gets to make on its own" — no new guard,
no new endpoint, one array entry.

## R3: What already exists for the platform's two named "Landfall stage" actions

**Decision**: Neither postmortem drafting nor org-memory extraction needs new backend logic for
this feature. Both are already triggered independently of any new "stage" concept.

**Finding — postmortem**: `ScribeController`'s `GET /o/:slug/incidents/:id/postmortem` computes and
returns a draft **on demand**, read-only, pull-based (not event-reactive) — there is nothing to
"kick off," the draft already always exists the moment it's requested. `POST` is the human's
explicit save action. So a Landfall-stage "postmortem" step is a **UI surfacing decision** (show/
link the already-computable draft when the incident reaches Landfall), not new backend work.

**Finding — org memory**: `OrgMemoryExtractionService implements OnModuleInit` and subscribes to
`INCIDENT_SUBJECT` on an event bus at startup — it already runs "on incident close" (confirmed by
the file's own header comment: "US1: on incident close, extract..."), independent of any stage
concept this feature adds. Given this feature's own Assumption that Landfall is reached exactly at
the incident's existing resolved/closed transition, org-memory extraction ALREADY fires at the
moment an incident reaches Landfall — today, with zero code from this feature.

**Rationale**: FR-011/FR-012 ("must not duplicate or reimplement") are satisfied by *not building
anything* for these two steps beyond a UI toggle that's true by default and effectively
informational — building a second trigger path would violate FR-012 outright (a second, parallel
writer of memory), which is exactly the outcome the spec warns against.

## R4: The existing approval-gate mechanism (`libs/remediation`), for action steps

**Decision**: Action steps create a `RemediationService.propose(...)` call with a new
`RemediationOrigin` value (`'workflow'`, additive to the existing `'war-room' | 'edge'` union — the
same kind of additive widening `TriggerSourceSchema` already uses elsewhere in this codebase) —
reusing the entire propose→approve→execute pipeline unchanged.

**Finding**: `libs/remediation/src/types.ts`'s `ProposalInput` (`actionType`, `params?`,
`description`, `dryRunPreview`, `origin?`, `humanActorId?`, `agentInstanceId?`) and
`REMEDIATION_EVENT_TYPES` (`proposed`/`approved`/`executing`/`executed`/`failed`) are the complete
event vocabulary; `remediation.service.ts`'s `propose()` → (human approves) → `selectAdapter(this.adapters,
actionType)` before any execution — confirmed the adapter-selection step already tolerates "no
adapter registered for this actionType" as a handled outcome (`selectAdapter` is called and its
result checked, not assumed to exist), not a crash. This matters directly for FR-013: a workflow
action step configured against a ticketing `actionType` with **no Jira/Monday adapter registered
yet** produces a real, visible, correctly-gated proposal that a human can see and would fail
cleanly on attempted execution with "no adapter" — not silently broken, not fabricated as working.

**Rationale**: This is the entire reason FR-013 can responsibly defer Jira/Monday to their own
epics: the workflow engine's action-step contract is complete and correct today, with nothing to
execute against yet — exactly the same "wiring exists, content doesn't yet" shape this session's
earlier integrations-nav-docs feature fixed for `docsPath`.

## R5: The read-step query mechanism

**Decision**: A query step invokes the same signals/plugin query surface the investigator agent
itself uses — confirmed to exist and already be per-tenant/capability-scoped from the
`/architecture/integrations` docs page's own description (verified in this session's prior
feature): `ctx.scope.capabilities`, built per-investigation from the tenant's actually-configured
connections, backed by `libs/signals/src/proxy/proxy.ts`'s `PluginRegistry`.

**Finding**: `createPluginRegistry` registers one plugin per configured, agent-readable provider
(today: AWS/Datadog/Coralogix/GitHub — confirmed in this session's prior feature's senior review).
A query step configured against a provider **without** a registered plugin (e.g. Azure, GCP,
PagerDuty, Opsgenie — all real, connectable, but not agent-readable today) has nothing to query
against, symmetric to R4's action-step finding.

**Rationale**: FR-010 ("shown as unavailable... not offered as functional") applies identically to
both step kinds via the same underlying fact: `IntegrationsService.listProviders(slug, capability?)`
already returns configured status; whether a *query* step is offered depends on the provider's
capability being one the plugin registry actually wires up, not merely "connected."

## R6: Where per-tenant configuration like this already lives

**Decision**: Persist workflow configuration as a `Json?` column on `Organization`
(`workflowConfig`), following the exact precedent already set by `ssoConfig` and the admission-gate
JSON blob (`schema.prisma:103-110`) — the "tenant CONFIGURATION, not incident-timeline truth... a
plain mutable column... rather than an event or a table of its own" reasoning is spelled out
verbatim in the comment on `onCallHandoffWarningMinutes` at `schema.prisma:88-90`, immediately
above the admission-gate field it also applies to.

**Finding**: `Organization` (schema.prisma, read in full around this area) already carries several
precedented examples of exactly this shape: a boolean flag + a `Json?` blob for structured settings
(`ssoEnabled`/`ssoConfig`), and the admission-gate feature's own comment explicitly names this as
the established pattern for "tenant configuration" versus event-sourced "incident-timeline truth."

**Rationale**: Avoids a needless new table for what is genuinely per-org settings, no different in
kind from five other settings already stored this exact way on the same model.

## R7: Where the settings UI destination goes

**Decision**: Add `'workflows'` to `apps/web/src/pages/OrgDashboardPage.tsx`'s `SettingsSection`
union and `SETTINGS_SECTIONS` array.

**Finding**: `SETTINGS_SECTIONS` today is `general | members | security | billing` — narrower than
this session's stale earlier read assumed (that read predated the Grandbo feature, which moved org
memory OUT of Settings into its own rail destination; Integrations is its own top-level `Tab`, not
a Settings sub-section, confirmed fresh via `grep`). A "Workflows" destination belongs at the same
level as these four, not as an `AppRail` top-level entry — it's admin configuration, the same shape
as Security/Billing, not a daily-use surface like Incidents/Integrations.

**Rationale**: Matches the existing settings-vs-rail distinction this codebase already draws
(`AppRail.tsx`'s own header: "anything org-scoped belongs HERE and ONLY here" for the *rail*'s five
destinations — Settings itself is one rail destination, with its own sub-navigation).
