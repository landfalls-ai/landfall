# Research: War-Room Chat and Context Upgrade

**Feature**: `20260921-101054-war-room-chat-context` · **Date**: 2026-09-21

Every decision below was checked against the live source on this branch (same tip as `dev`,
`10bc9b15`). Where the operator's brief or the spec assumed a mechanism that does not exist, the
correction is recorded here rather than silently absorbed.

## Corrections to the brief, found while verifying

| Brief assumed | Live source says | Consequence |
|---|---|---|
| Presence "does not count web viewers" | Presence is edge-only by construction: the only `publishPresenceUpdated` caller is `EdgeService.touchPresence` (`apps/core-api/src/edge/edge.service.ts:138-143`), fed by `join`/`heartbeat`/`contribute`; the web bundle never calls `/edge/join` or `/edge/heartbeat`, and `RealtimeGateway.onSubscribe` (`realtime.gateway.ts:261-288`) never touches presence. `POST /edge/heartbeat` has zero production callers. | R1: a socket-lifecycle presence source, not a UI fix. |
| Findings carry "sourceIds / queryRefs" to render as chips | `AgentFinding` is `{text, resource, codeRef?, snippet?}` (`apps/core-api/src/diagnosis/agent-ports.ts:104-124`); provenance is one `resource` string. Hypotheses carry `evidence: string[]` and a 0-1 `confidence`. | R4: chips derive from `resource`, `codeRef`, `evidence[]` and the run's `agent.query` rows; no wire change for chips. |
| A "step" narration exists to build a checklist | Only `agent.query` exists; the `narrate` port's `NarrationEvent` kinds are `query`, `query-failed`, `denied` (`agent-ports.ts:92-102`). | R5: widen the narration port with a `step` kind → new `agent.step` event. |
| "Start investigation" can carry a suspicion | `POST …/diagnose` has no body at all (`diagnosis.controller.ts:17-38`); `runInvestigation` takes `{model, cancelSignal, orgInstructions}` only (`libs/diagnosis-agent/src/runner.mjs:18`). | R14: add a request DTO and a `focus` run option, threaded through the launcher. |
| Markdown can be rendered in bubbles | `marked` is present, but the only renderer sends HTML to a sandboxed iframe by design (`libs/warroom-ui/src/warroom/markdownToSafeHtml.ts:5-11`); there is no sanitizer dependency anywhere. | R2: token-tree renderer, no `innerHTML`. |
| Trigger payloads "carry runbook_url" | No provider reads `annotations.runbook_url`, `generatorURL`, Grafana `dashboardURL` or PagerDuty `links[]`; the persisted `incident.triggered` payload is a closed allow-list (`libs/contracts/src/trigger-events.ts:112-163`) and `rawPayload` is not persisted. | R10: widen the payload with an optional `links[]` and have three providers populate it. |
| Architecture components have "tags" to scope queries by | No tags column (`schema.prisma:1905-1910`); elements have a provider-namespaced `elementKey` (`apps/core-api/src/architecture/subject-key.ts`) and `depends_on` relationships. | R8: scope by element key parts, title as entity hint, and repo mapping by service name. |
| The instructions document can extend an existing versioned store | `Organization.agentInstructions` is one nullable TEXT column, overwritten in place (`agent-definition.service.ts:35-45`); no versioned-document table exists. | R9: an append-only versions table. |
| Memory has an expiry | `MemoryEntry` has no expiry and no relatedness signal (`libs/org-memory/src/types.ts:95`); the only usage signal is a valence-free citation. | R11/R12: add `expires_at` and a judgments table. |
| `POST events` validates event types | `AppendEventSchema.type` is `z.string()` (`libs/contracts/src/dto/incidents.ts:12-18`); only `HUMAN_ONLY_EVENT_TYPES` is enforced. | R3: register new types in the human-only list and the two UI allow-lists; no server enum to extend. |

## R1. Presence for web viewers

**Decision** (revised after senior review, finding 1): a web viewer records presence over HTTP,
not over the socket. Two member routes on the existing `EdgeController`
(`apps/core-api/src/edge/edge.controller.ts`, whose module is the only provider of
`RoomStateService`, `edge.module.ts:140-144`): `POST …/edge/presence/heartbeat {tabId}` and
`POST …/edge/presence/leave {tabId}`. The heartbeat calls `EdgeService.touchWebPresence`, a
sibling of `touchPresence` (`edge.service.ts:138-143`), with the actor
`{humanActorId: user.sub, agentInstanceId: 'web:' + user.sub + ':' + tabId, kind: 'member',
displayName}` (`ActorRef` requires `agentInstanceId`, `libs/edge-consolidation/src/types.ts:12-18`;
`kind` must be passed explicitly because `setPresence` defaults it to `'agent'`,
`room-state.port.ts:163-164`). `tabId` is generated per tab in the client so two tabs of one
member are two entries, folded to one person by the roster. `leave` writes `lastActiveAt` in the
past so the entry goes `away` at the next read. The client calls heartbeat from `useLiveRoom`
every 30 s (under `DEFAULT_STALE_MS = 45_000`, `types.ts:123`) through the normal api client and
`navigator.sendBeacon` on unload. Both routes publish through the existing
`publishPresenceUpdated`. The Edge desktop panel does not heartbeat: its viewer is already counted
by the daemon's join.

**Rationale**: no gateway change (the gateway process cannot inject `RoomStateService`, has no
`OnGatewayDisconnect`, and runs two Socket.IO servers so `socket.id` is not unique); no new
transport message through `WarRoomHost.transport` (whose `emit` union is closed,
`libs/warroom-ui/src/host.ts:134-138`); the store, the read path
(`presenceWithFallback`, `room-state.port.ts:279-286`), the publisher and the client invalidation
(`useLiveRoom.ts:108-113`) are all reused. The structural spec
`room-state-exclusivity.structural.spec.ts:76` keeps holding.

**Alternatives rejected**: (a) `POST /edge/join` from the web: a durable `edge.participant.joined`
per page load, rendered as a join line; (b) presence in `RealtimeGateway.onSubscribe`: the module
boundary above; (c) Socket.IO room membership: not durable across the two realtime processes and
invisible to the edge read path that `get_brief` uses.

## R2. Markdown in bubbles without `innerHTML`

**Decision**: render with `marked.lexer()` into a restricted React node tree
(`libs/warroom-ui/src/warroom/markdownNodes.tsx`). Allowed tokens: paragraph, strong, em, del,
codespan, code (fenced, with a language label), list/list_item, blockquote, link (http/https only,
`rel="noopener noreferrer"`, `target="_blank"`), heading (rendered as strong text, not `<hN>`),
hr, br, text. `html` tokens render as escaped text. Everything else falls back to its raw text.
The existing sandboxed-iframe path (`markdownToSafeHtml.ts`) is untouched and remains the route
for artifacts.

**Rationale**: `marked` is already a dependency of both `apps/web` and `libs/warroom-ui`; the
lexer gives a typed token stream; a ~150-line walker keeps the repo's stated invariant that the
HTML string never reaches `dangerouslySetInnerHTML`. Tests string-render with `react-dom/server`
per the lib's Jest setup (no jsdom).

**Alternatives rejected**: `react-markdown` (ESM-only since v9, awkward under the lib's ts-jest
CommonJS transform, and pulls the remark/rehype tree); `dompurify` + `innerHTML` (adds a dependency
and abandons the never-`innerHTML` proof). Principle I is satisfied: the markdown parser is bought
(`marked`); only the node walker is written.

## R3. New event vocabulary and where it must be registered

**Decision**: every new behaviour is a timeline event (Principle IV). Types, payloads and
human-only membership are in `contracts/events.md`. Because `POST …/events` does not validate
`type`, registration means all of the following (the senior review added items 7-12):

1. `HUMAN_ONLY_EVENT_TYPES` in `libs/contracts/src/dto/incidents.ts` for human-only types. Adding
   a type there is what makes `IncidentsService.appendEvent` stamp `displayName`
   (`incidents.service.ts:338-346`); no service change is needed for the stamp. The two specs
   that hardcode the membership must be updated: `libs/contracts/test/human-only-events.spec.ts:9`
   and `apps/core-api/src/incidents/incidents-human-only-events.spec.ts`.
2. `filterChatEvents` in `libs/warroom-ui/src/warroom/ChatStream.tsx:72-151` (opt-in allow-list)
   and `FLAGGABLE`/`flagKindOf` at `:158-166`.
3. `renderMessage` in `messageRenderers.tsx:451` (its `default:` at `:886-891` falls through to
   the `edge.*` prefix branch).
4. `authorKey.ts` for grouping.
5. `libs/context-frame/src/delta.ts` `SUBSTANTIVE_TYPES` (`:19-52`): unknown types fall to
   `routine` at `:182`, which the file itself calls a correctness trap, so every new type is
   listed explicitly (table in `contracts/events.md`).
6. Post-commit effects: the stamp runs only in the public `appendEvent` wrapper, never in
   `appendEventInTx` or the edge context driver (`apps/core-api/src/edge/postgres-context-driver.ts:197-213`,
   a documented limitation). The new attachments route and the three reactors therefore append
   through `IncidentsService.appendEvent`/`appendSystemEvent`, never through the driver.
7. `libs/contracts/src/index.ts` explicit export list (add `./dto/room-events`).
8. `libs/vetting/src/types.ts:37` `ContextItemKind` if a type is to appear in the Context tab
   (only `chat.reaction kind: 'pin'` does).
9. `libs/product-analytics/src/map-timeline-event.ts:83` so analytics does not drop the type.
10. `apps/core-api/src/diagnosis/esm-loader.ts:22-26` and `libs/diagnosis-agent/src/ports.d.mts:133-143`
    mirror the runner's option and narration types (`focus`, `scope`, `runbooks`, `step`).
11. The hand-maintained OpenAPI YAML (`libs/contracts/project.json:22`, `openapi-typescript`)
    gains entries for the new routes so client types exist.
12. `apps/edge/src/mcp-serve/main.ts:325-332`: `get_brief` picks named fields, it is not a
    pass-through, so `attachments`, `instructions`, `listening` and `focus` are added there (an
    Edge build ships with Phase 3).

## R4. Confidence ladder and citation chips

**Decision**: one pure function `confidenceLevel(input)` in `libs/warroom-ui/src/lib/confidence.ts`
maps the wire's numeric `confidence` (0-1, `AgentHypothesisPayloadSchema`,
`libs/contracts/src/dto/agent.ts:158-160`) and edge `low|medium|high` to the five ladder values:
`< 0.25` observation, `< 0.5` pattern match, `< 0.75` supported by context, `≥ 0.75` validated;
`ruled out` comes from `claim.demoted`/`claim.contested` and the brief's `disproved` lines, never
from a number. The wire contract is unchanged (`AgentHypothesisPayloadSchema` is at
`libs/contracts/src/dto/agent.ts:160-162`; `AgentFinding` at `agent-ports.ts:103-121`);
percentages are simply never rendered. Chips derive from `payload.resource` (query chip: hover
shows the matching `agent.query` row's `operation`/`resource`; click calls the existing canvas
focus for that query group), `codeRef` (permalink), `evidence[]` and org-memory citations
(`org_memory_citations` for the incident).

**Alternatives rejected**: asking the model to emit ladder labels (changes the contract and every
fixture); five-tier conviction like incident.io (spec fixed the ladder at five values including
ruled out).

## R5. Run progress as one live row

**Decision**: widen `NarrationEvent` with `kind: 'step'` and `text`, mapped by both narration
implementations (`diagnosis.service.ts:544-568`, `chat-reaction.service.ts:395-406`) to a new
`agent.step` event `{text, runSeq}`. The runner's tool wrappers (`libs/diagnosis-agent/src/tools.mjs`)
emit a step before each tool call ("Querying core-api error rate"), and the runbook reader (R10)
emits its own. The UI's `RunProgressRow` folds `agent.run.started` … `agent.run.concluded|gaveup`
into one row: `agent.step` rows become checklist lines, `agent.query` rows stay inside "how I got
here". `agent.step` is classified `routine` in `delta.ts` so it never interrupts an agent.

## R6. Timeline pagination

**Decision**: add optional `limit` and `beforeSeq` to `GET …/events`
(`incidents.controller.ts:125-138`), applied after `visibleTo` (which must still see the whole
timeline for edge principals); response stays a bare array for compatibility. `useIncidentEvents`
fetches `limit=200` initially and loads older pages on scroll-up; `useLiveRoom` keeps patching by
`seq`. `useComposer` today downloads the whole timeline before every send (`useComposer.ts:19`)
and retries once on any error (`:31`); it changes to compute `expectedSeq` from the TanStack cache,
retry only on 409, and refetch with `sinceSeq` (already supported by `getIncidentEvents`,
`api/incidents.ts:148-155`) on that retry.

## R7. Addressing policy

**Decision**: `shouldReact` (`apps/core-api/src/diagnosis/reaction-policy.ts:77-89`) grows three
inputs: `listening` (folded from the latest `beacon.listening.changed`, default true),
`inThreadPausedBy` (a human reply after Beacon's reply under the same `inReplyToSeq` root), and a
`grace` verdict. Directed messages (existing `isDirectedAddress`) react immediately even when
listening is off. Non-directed questions (existing `isQuestionOrMention` question half) react only
after `chatQuestionGraceMs` (governance setting, default 20 000, env fallback
`CHAT_REACTION_QUESTION_GRACE_MS`) and only if no human `chat.message` with a higher seq exists.
Non-question, non-directed text never reacts. `CHAT_REACTION_ALWAYS_REPLY` default flips to
`'false'`; the harness's `chat-reply` check addresses Beacon explicitly.
`CHAT_REACTION_QUESTION_GRACE_MS` is added to `libs/config/src/config.schema.ts` next to
`CHAT_REACTION_ALWAYS_REPLY` (`:291-293`) and exposed through `AppConfigService.chatReaction`
(`app-config.service.ts:140-152`); the governance column overrides it per organization.

**Recorded reversal**: "Beacon answers EVERY human message" was an operator directive of
2026-09-13 (`config.schema.ts:291-293`, PR #2231). The operator's brief for this feature
(2026-09-21) asks for the opposite ("Beacon takes a model turn only when mentioned, or when a
question gets no human reply within a short window; plain human-to-human text does not") and
spec FR-021 carries it. This plan implements the newer directive; the reversal is deliberate and
is listed in the plan's Complexity Tracking so a reviewer does not read it as drift.

**N-up safety**: the grace wait is a timer in the reacting process, but the decision is taken
after the wait through the existing at-most-once `agent.reaction` claim
(`chat-reaction.service.ts:208-230`), so two processes cannot double-reply and a process dying
during the wait loses at most one optional reply. No correctness state lives in the timer.

## R8. Context attachments and component scope

**Decision**: `context.attached` / `context.detached` events (human-only) projected by a new pure
`projectAttachments(events)` in `libs/context-frame/src/attachments.ts` into
`ContextFrame.attachments` (new field, `types.ts:78-90`, populated by `assembleFrame` through
`AssembleFrameOptions`). `get_brief` echoes the field (`apps/edge/src/mcp-serve/main.ts:321-334`),
so every CLI agent sees the same scope with no CLI change. Server-side, `DiagnosisService.startRun`
folds the same projection into a `RunScope` passed to `runInvestigation` as a new option:

- **component** → `entityHint` = element title; scope parts parsed from `elementKey`
  (`subject-key.ts`: provider, connection, account, cluster/service); repo = the
  `repoMappings` entry whose `service` matches the element title (confirmed preferred);
  dependencies (`depends_on` relationships) listed in the opening prompt as DATA.
- **window** → `since`/`until` defaults for every tool call and for the change cards.
- **repo** → added to the code-lookup allow-list for `codeRef` resolution.
- **source** → the signal catalog for this incident, served by
  `GET /o/:slug/incidents/:id/plugins` for agents and `GET /o/:slug/plugins` for the web
  (`apps/core-api/src/signals/signals.controller.ts:76,116`, consumed by the daemon at
  `apps/edge/src/daemon/control-plane/client.ts:12`), filters to that source when the incident id
  is known; `SignalsService` gains a `scopeFor(incidentId)` read of the attachments projection.
  Without a source attachment the catalog is unfiltered.
- **artifact / past incident** → listed in the opening prompt as DATA with their ids.

Canvas seeding from dependencies is prompt-driven: there is no widget planner; the model calls
`add_widget` itself and the catalog is rendered into the opening prompt by `renderWidgetCatalog`
(`libs/diagnosis-agent/src/runner.mjs:91`), so the scope and the dependency list are rendered into
the same prompt.

**Alternatives rejected**: tags on elements (none exist, and inventing them for one consumer
contradicts the map's key-based correlation); a per-incident settings row (attachments are part of
the record, so events).

## R9. Instructions document

**Decision**: append-only `org_instruction_versions` (migration 0068): `tenant_id`, `version`,
`body` (≤ 20 000 chars), `component_sections` JSONB `{[elementId]: string}`, `actor_id`,
`created_at`; current = highest version; RLS as every tenant table. Routes
`GET/PUT /o/:slug/instructions` (admin write, member read, `PoliciesGuard` +
`@RequirePermission('admin', organization)`), `GET /o/:slug/instructions/versions`. Audit action
`instructions.changed` through `AuditService.record` per the governance precedent
(`organizations.service.ts:464-476`). The first PUT seeds version 1 from the legacy
`agentInstructions` column when non-null; `AgentDefinitionService.get`
(`apps/core-api/src/diagnosis/agent-definition.service.ts:23-33`) reads the current version first
and falls back to the column, so existing behaviour holds until an admin saves. The existing
editor `libs/org-ui/src/admin/BeaconSettings.tsx` (mounted as the "Beacon" settings section,
`OrgDashboardPage.tsx:659`, section union in `libs/org-ui/src/host.ts:32`) is repointed to the
versions API in Phase 3 so a save there can never be silently ignored once a version exists; the
`PUT /o/:slug/agent-definition` route stays and writes a new version too. The run composes `orgInstructions = body + sections for pinned components`, still inserted between
`BASE_INSTRUCTIONS` and `HARD_RULES` by `composeSystemPrompt`
(`libs/diagnosis-agent/src/system-prompt.mjs:100-116`). The brief carries `instructions` as a named
projection field (the manager brief's allow-list in `libs/mcp-gateway/src/brief.ts` is not
widened; agents get it via `get_brief` only).

**Alternatives rejected**: overwrite the column (no history, spec requires versions); reuse
org-memory events (memory is claims-derived; instructions are authored).

## R10. Runbook links from the trigger

**Decision**: widen `IncidentTriggeredPayloadSchema` with optional
`links: Array<{kind: 'runbook'|'dashboard'|'alert', url, label?}>` (max 10). Providers populate:
Alertmanager `annotations.runbook_url` + per-alert `generatorURL`; Grafana `annotations.runbook_url`,
`dashboardURL`, `panelURL`; PagerDuty `links[]` (a parser change in `libs/triggers/src/pagerduty.ts`,
which today keeps only `html_url`). The schema lives at `libs/contracts/src/trigger-events.ts`
(no `dto/` segment) and is a plain `z.object`, so the addition is a new optional key. At run
start `RunbookReader` calls `resolveAndValidate(url, { allowInsecureHttp })` with the boolean from
`AppConfigService.integrations.allowInsecureUrls` (clamped false in production,
`app-config.service.ts:593-598`), then `safeFetch` (`libs/net-policy/src/safe-fetch.ts:221`) with
the defaults (256 KiB, 5 s, `:112-115`); `SafeFetchOptions` has no insecure flag of its own
(`:58-63`). It converts HTML/markdown to text capped at 20 000 chars, emits `agent.step` "Read the runbook linked in the alert" (or "could not read …"), and passes
the text as fenced DATA in the opening prompt. Findings cite it via `resource: 'runbook:<url>'`.

## R11. Memory proposals with expiry

**Decision**: the extraction listener (`org-memory-extraction.service.ts:104-121`) stops writing
directly; it appends `memory.proposed {facts[]}` (≤ 3 facts, each `{key, title, summary,
subjectType, subjectKey, sourceClaimRefs}`) on `status.changed → resolved`. A member decides via
`memory.proposal.decided {proposedSeq, factKey, decision, edited?, expiresAt?}` (human-only). A new
`MemoryProposalService` (role `reactors`) folds decisions and calls `MemoryStore.createManual`
(extended with `expiresAt` and `sourceIncidentIds`) at most once per `(proposedSeq, factKey)`: the
write inserts a row in `memory_proposal_decisions` (unique on tenant, incident, proposed seq, fact
key) in the same transaction as the entry, so a second process hits the unique index and skips.
Because the `EventBus` subscription is deliver-new only, the service also folds undecided
proposals on read (`GET …/incidents/:id/memory`) and on its own start, so a decision made while
the reactor was down is still written. Beacon mid-run proposals use the same event from the `finding` port when
the model marks a fact durable (`durable: true` in the finding payload). Migration 0068 adds
`org_memory_entries.expires_at`; `listActive` and the retriever exclude expired entries.

**Harness impact**: the `org-memory-cited` check gains an accept step before it expects a citation.

## R12. Related incidents as hypothesis cards

**Decision**: on `agent.run.started`, `RelatedIncidentsService` (role `reactors`) calls
`OrgMemoryReadService.findRelevant(tenantId, title + entity)` and maps entries'
`sourceIncidentIds` to up to three incidents, appending `related.suggested {candidates[]}` once per
incident. "Once" uses the same OCC claim-marker pattern as the extraction listener
(`org-memory-extraction.service.ts:118,180-202`, itself modelled on `ChatReactionService.claim`):
the `related.suggested` event is appended at `expectedSeq`, and a conflict re-reads the timeline
and stops if one already exists. No advisory lock is used anywhere in `org-memory` today; the plan
does not claim one. `related.judged {suggestedSeq, incidentId, verdict}` (human-only) is stored in
`related_incident_judgments` (migration 0068). The lexical retriever adds `+0.2` to entries whose
source incidents were judged related for the same `subjectKey` and `-0.2` for not related.

## R13. Change cards and mapping confirmation

**Decision**: `ChangeCardService` (role `reactors`) reacts to `agent.run.started` and to
`context.attached {kind: 'window'|'repo'}`: for each mapped repository of the incident entity (or
attached repo) it calls the GitHub plugin through `SignalsService.invoke(source, operation,
params, ctx, incidentId, attribution)` (`apps/core-api/src/signals/signals.service.ts:144-155`, so
every call is audited as `signal.invoke`): `listCommits` with `since`/`until`
(`libs/signals/src/plugins/github/github.plugin.ts:69-72`) and `listPullRequests` with
`state: 'closed', sort: 'updated'` (`:75-78`, it has no window parameter) filtered by `mergedAt`
inside the window in the service, capped at 20 each. It appends `changes.observed {repo, window,
commits[], pulls[], mappingStatus}` under the same OCC claim-marker pattern (one per repo per run;
a conflict re-reads and skips); the newest event per repo wins in the UI.
Confirming a pending mapping: `POST /o/:slug/integrations/github/repo-mappings/confirm
{service, owner, repo}` (member; audited `github.repo-mapping.confirmed`) patches the
`ConfigStore` entry's status and appends `repo.mapping.confirmed`.

## R14. Steering

**Decision**: `POST …/diagnose` gains an optional body `{focus?: string}` (≤ 500 chars).
`steer.recorded {sourceSeq?, focus}` (human-only) is appended by the composer when a message
matches `@Beacon focus on …` / `@Beacon look at …` (client parser, server re-validates that the
message is directed). `startRun` reads the body focus or the latest un-consumed `steer.recorded`,
records `{focus, focusedBy}` on `agent.run.started`, and passes `focus` to `runInvestigation`,
which inserts it into the opening prompt as a fenced human focus (untrusted DATA, like
`ctx.narrative`).

## R15. Reactions, replies, threads, unread, search

- `chat.reaction {targetSeq, kind: 'on_it'|'confirmed'|'ruled_out'|'pin', remove?}` human-only;
  `pin` makes the target a Context-tab timeline entry (`libs/warroom-ui/src/governance/ContextView.tsx`
  lifecycle list, via a new `ContextItemKind`). Including pinned rows in the postmortem record is
  a `libs/scribe` follow-up (the postmortem page is `libs/org-ui/src/pages/PostmortemPage.tsx`
  over a server-built `PostIncidentRecord`; there is no postmortem view in `libs/warroom-ui`),
  recorded, not in scope.
- Replies: `chat.message.payload.inReplyToSeq` (already read by `ChatStream.tsx:143-145`); the UI
  indents a reply run under its root; the thread folds after 5 replies.
- Unread: last-seen seq per member stored in `localStorage` (`landfall.warroom.lastSeen.<incident>`),
  a divider rendered at the first newer row; no server change.
- Search: members call the existing `GET …/edge/context/search` (`edge.controller.ts:407`); the
  guard must accept a member session as well as an edge principal, verified at implementation.

## R16. Roster strip sources

**Decision**: `RosterStrip` replaces `PresenceStrip` and absorbs `CrewFilter`'s roster line.
`PresenceStrip.tsx:1-5` records the 2026-09-03 revision to "a title and a note, not an uppercase
counter strip"; this feature keeps that restraint (one row, no uppercase counters) and adds the
information the spec requires (who, state, sources). Inputs: presence (R1), Beacon state (a
client-side fold of `agent.run.started`/`concluded`/`gaveup` plus the last `agent.step`; the
server's `isRunActive` in `diagnosis.service.ts:76` is not importable), listening state (fold), external agents (presence entries
with `edgeAgentLabel`, named `<displayName>'s <edgeAgentLabel>`), Sources = attachments (R8) plus
memory-in-play (count from `GET …/incidents/:id/memory`) plus connected integrations
(`libs/org-ui` integrations list call). One new read `GET …/incidents/:id/context/sources`
avoids three client calls and is cheap to cache.

## R17. Participant hues

**Decision**: replace `agentColor.ts`'s hex palette with four theme-aware tokens
`--hue-1..4` defined in all three blocks of `libs/warroom-ui/src/ds/tokens.css` (bare `:root`,
`@media (prefers-color-scheme: dark)` guarded `:root:not([data-theme='light'])` at `:114`, and
`:root[data-theme='dark']` at `:170`) from the validated dataviz series `--viz-1`, `--viz-2`,
`--viz-5`, `--viz-7` (blue, orange, pink, indigo), skipping the green series that would read as
`--gn` and the yellow series that reads as a warning. FNV-1a hash retained. Beacon uses `--ac`
only; `DIAGNOSIS_AGENT_COLOR` (`agentColor.ts:25`) is removed.

## R18. Header clip

**Decision**: `.wr-header` gets `flex: none` (`warroom.css:41-50`). Cause: the header is a
shrinkable flex item of the fixed-height `.wr-root` column with only `min-height: 52px`, so when
`flex-wrap` pushes `.wr-header-right` to a second line the box shrinks back and the second line
paints under `.wr-room`. A `WarRoomHeader` test asserts the rule, and a Playwright screenshot in
the quickstart checks it live.

## R19. Docs and Definition of Done

Two docs pages in `apps/docs` (Architecture section): "The war room chat" and "Investigation
context", registered in `nav.ts` and `App.tsx`. The Integration Definition of Done is N/A: no
externally-facing integration is added or materially changed (the runbook read is a guarded fetch
of a URL the customer's own alert already carries, not a connector).

## R20. Edge and CLI follow-up

`get_updates` and `read_timeline` pass event rows through verbatim
(`apps/edge/src/mcp-serve/main.ts:336-361`), so steps and cards reach agents unchanged.
`get_brief` (`:321-334`) picks six named keys, so the four new frame fields are added there
explicitly; that is an `apps/edge` change and Phase 3 ships an Edge build. The Go CLI's `landfall
serve` consumes the same frame route; a follow-up in `landfalls-ai/landfall-cli` adds the same
four fields to its brief and may add a `set_context` tool so agents can attach context
themselves; recorded, not in scope.

## R13 correction: change cards cannot reach GitHub through `SignalsService` (found during implementation)

R13 above specifies that `ChangeCardService` calls the GitHub plugin through
`SignalsService.invoke(...)` so every read is audited as `signal.invoke`. Verified against
`app-module-graph.spec.ts` during implementation: wiring `SignalsModule` into `IntegrationsModule`,
even behind `forwardRef`, reproduces the three-module cycle
`SignalsModule → TenantSignalsModule → IntegrationsModule → SignalsModule` that
`integrations.module.ts`'s own header already records as a dead end for `GithubRepoMappingService`.

**Decision**: `ChangeCardService` calls GitHub the way `GithubRepoMappingService` already does,
through `GithubAppAuth.installationToken` plus `tracedFetch`, and preserves the audit intent with a
direct `AuditService.record('github.changes.observed', …)` per repository scan. The reason is in
the service's header so the next reader does not re-attempt the `SignalsService` route. The plan's
property (every third-party read is credential-proxied and audited) holds; only the seam differs.

## R21. The OpenAPI contract is dead scaffolding (found during implementation)

**Finding**: `plan.md` and `tasks.md` (T051) required OpenAPI entries for the eight new routes,
citing `libs/contracts/project.json:22`'s `gen-client` target. Checked against the source: the
document it reads, `specs/001-base-infrastructure/contracts/openapi.yaml`, holds 19 paths, was
last touched by the July 2026 rebrand commit, and contains none of the routes added by the
features since — no admission/claims, org-memory, architecture-map, governance-settings or
signal-catalog route appears in it. Its generated output, `libs/contracts/src/client/api-types.ts`,
is imported by nothing outside `libs/contracts` itself.

**Decision**: do not add to it. Adding eight routes to a document that is 60 features stale, whose
generated client has no consumers, would imply a currency the file does not have and that no
feature since 001 has maintained. T051 is dropped, not silently skipped; the authoritative
contracts for this feature are the zod schemas in `libs/contracts/src/dto/` (which the server
enforces at the append and request boundaries) and `contracts/http.md` here.

**Recorded for whoever owns that surface**: either retire the `gen-client` target and the stale
YAML, or restore it as a real, CI-checked contract. That is a decision about the repo's API
contract strategy, not something this feature should settle on its own.

## R22. Integration setup races OpenFGA readiness (pre-existing, found during implementation)

**Symptom**: every call in a fresh integration suite answers `403 Insufficient permission` for the
organization's own owner, all-or-nothing per run, and a bounded retry of the permission check
never recovers. First seen intermittently by `web-presence.integration-spec.ts` (T015), whose
author added a 15 s retry and could not explain the cause.

**Cause**: the authorizer is eventual by construction — `OpenFgaService.capabilities()` reports
`consistency: 'eventual'` (`libs/auth/src/openfga.service.ts:162-165`) and `check` default-denies
while `storeId` is unset (`:177-180`), logging "OpenFGA initialization failed; authorization will
default-deny". `startStack()` can return before that initialization completes, so an organization
created inside the window writes its owner tuple best-effort against a store that is not ready and
the grant is lost for the life of the run. Retrying the *check* cannot help: there is no tuple to
find. Retrying the *create* does.

**Decision**: `room-context.integration-spec.ts` creates the organization through
`createOrgWithOwnerAccess()`, which proves a member-gated read returns 200 before any test runs
and creates a fresh organization if the grant never appears. Stable across three consecutive runs.
Not fixed in the product here: a proper fix is either a readiness gate in `startStack()` or a
non-best-effort owner-tuple write, both outside this feature's scope. Recorded so the next author
does not re-diagnose it.

## Senior design review outcome (constitution v1.3.0)

Run 2026-09-21 as an independent source-verifying pass over spec, plan, research, data model
and contracts. No model more capable than the author (Claude Fable 5.1) is available in this
environment, so the review was run as a separate, skeptical session of the same model with the
explicit instruction to open every cited file; the constitution's durable criterion is recorded as
unmet on model identity and met on method. Result: 8 must-fix, 7 should-fix, 3 notes. All 18 are
fixed in this document, `plan.md`, `data-model.md` and `contracts/` in the same commit; none
deferred. The must-fixes were: presence could not be wired in the gateway (module boundary, no
disconnect hook, non-unique socket ids) → R1 rewritten to HTTP heartbeat; `ActorRef` shape and
`kind` default → R1; displayName stamping route and two hardcoded membership specs → R3;
`pg_advisory_xact_lock` was not the extraction listener's mechanism → R11/R12/R13 use the OCC
claim marker; `safeFetch` has no insecure flag → R10 two-call shape; `listPullRequests` has no
window → R13; the always-reply flip reverses a 2026-09-13 directive → R7 records it; an
instructions editor already exists → R9 repoints it.
