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

**Decision**: add a second presence source keyed on the Socket.IO subscription lifecycle. In
`RealtimeGateway.onSubscribe`, call `RoomStateService.setPresence` with an actor
`{humanActorId: user.sub, agentInstanceId: 'web:' + socket.id, kind: 'member', displayName}`,
refresh it on a 30 s client heartbeat emitted by `useLiveRoom` (under the 45 s `DEFAULT_STALE_MS`,
`libs/edge-consolidation/src/types.ts:123`), and on `onUnsubscribe`/`disconnect` mark it away by
expiring its `lastActiveMs`. Publish through the existing `publishPresenceUpdated`. The client
`Presence` shape (`libs/warroom-ui/src/api/warroom.ts:23-30`) already distinguishes web entries by
the absence of `edgeAgentLabel`; the roster groups by `agentInstanceId` prefix.

**Rationale**: reuses the store (`room-state.port.ts:153-170`), the read path
(`presenceWithFallback`, `:279-287`), the publisher and the client invalidation
(`useLiveRoom.ts:108-113`). No new table, no new channel.

**Alternatives rejected**: (a) have the web client `POST /edge/join`: creates a durable
`edge.participant.joined` event per page load, which renders as a join line in the chat and
pollutes the timeline; (b) count Socket.IO room members directly: not durable across the two
realtime processes and not visible to the edge read path that `get_brief` uses.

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
`type`, registration means: (1) `HUMAN_ONLY_EVENT_TYPES` in `libs/contracts/src/dto/incidents.ts`
for human-only types, (2) `filterChatEvents` in `libs/warroom-ui/src/warroom/ChatStream.tsx:72-151`
(opt-in allow-list), (3) `renderMessage` in `messageRenderers.tsx:451`, (4) `authorKey.ts` for
grouping, (5) `libs/context-frame/src/delta.ts` `classifyEvent` so routing knows whether a new
type is routine or substantive, (6) the Postgres context driver's post-commit note
(`postgres-context-driver.ts:197-213`) if the type needs a post-commit effect.

## R4. Confidence ladder and citation chips

**Decision**: one pure function `confidenceLevel(input)` in `libs/warroom-ui/src/lib/confidence.ts`
maps the wire's numeric `confidence` (0-1, `AgentHypothesisPayloadSchema`,
`libs/contracts/src/dto/agent.ts:158-160`) and edge `low|medium|high` to the five ladder values:
`< 0.25` observation, `< 0.5` pattern match, `< 0.75` supported by context, `≥ 0.75` validated;
`ruled out` comes from `claim.demoted`/`claim.contested` and the brief's `disproved` lines, never
from a number. The wire contract is unchanged; percentages are simply never rendered. Chips derive
from `payload.resource` (query chip: hover shows the matching `agent.query` row's
`operation`/`resource`; click calls the existing canvas focus for that query group), `codeRef`
(permalink), `evidence[]` and org-memory citations (`org_memory_citations` for the incident).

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
`seq`. `useComposer` computes `expectedSeq` from the cache and, on 409, refetches with `sinceSeq`
only (`useComposer.ts:17-34` today refetches the whole timeline).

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
- **source** → the signal catalog for this incident (`GET …/edge/…` catalog path and the web's
  catalog call) filters to that source; without a source attachment the catalog is unfiltered.
- **artifact / past incident** → listed in the opening prompt as DATA with their ids.

Canvas seeding from dependencies is prompt-driven (the widget planner receives the scope and the
dependency list), not a new widget kind.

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
`agentInstructions` column when non-null; `AgentDefinitionService.get` reads the current version
first and falls back to the column, so existing behaviour holds until an admin saves. The run
composes `orgInstructions = body + sections for pinned components`, still inserted between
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
`dashboardURL`, `panelURL`; PagerDuty `links[]`. At run start `RunbookReader` fetches `runbook`
links through `safeFetch` (`libs/net-policy/src/safe-fetch.ts:221`, 256 KiB, 5 s) with
`allowInsecureUrls` from `AppConfigService`, converts HTML/markdown to text capped at 20 000
chars, emits `agent.step` "Read the runbook linked in the alert" (or "could not read …"), and passes
the text as fenced DATA in the opening prompt. Findings cite it via `resource: 'runbook:<url>'`.

## R11. Memory proposals with expiry

**Decision**: the extraction listener (`org-memory-extraction.service.ts:104-121`) stops writing
directly; it appends `memory.proposed {facts[]}` (≤ 3 facts, each `{key, title, summary,
subjectType, subjectKey, sourceClaimRefs}`) on `status.changed → resolved`. A member decides via
`memory.proposal.decided {proposedSeq, factKey, decision, edited?, expiresAt?}` (human-only). A new
`MemoryProposalService` (role `reactors`) folds decisions and calls `MemoryStore.createManual`
(extended with `expiresAt` and `sourceIncidentIds`) at most once per `(proposedSeq, factKey)` under
`pg_advisory_xact_lock`. Beacon mid-run proposals use the same event from the `finding` port when
the model marks a fact durable (`durable: true` in the finding payload). Migration 0068 adds
`org_memory_entries.expires_at`; `listActive` and the retriever exclude expired entries.

**Harness impact**: the `org-memory-cited` check gains an accept step before it expects a citation.

## R12. Related incidents as hypothesis cards

**Decision**: on `agent.run.started`, `RelatedIncidentsService` (role `reactors`) calls
`OrgMemoryReadService.findRelevant(tenantId, title + entity)` and maps entries'
`sourceIncidentIds` to up to three incidents, appending `related.suggested {candidates[]}` once per
incident. `related.judged {suggestedSeq, incidentId, verdict}` (human-only) is stored in
`related_incident_judgments` (migration 0068). The lexical retriever adds `+0.2` to entries whose
source incidents were judged related for the same `subjectKey` and `-0.2` for not related.

## R13. Change cards and mapping confirmation

**Decision**: `ChangeCardService` (role `reactors`) reacts to `agent.run.started` and to
`context.attached {kind: 'window'|'repo'}`: for each mapped repository of the incident entity (or
attached repo) it calls the GitHub plugin's `listCommits`/`listPullRequests` with the window
through the existing credential-proxied signal path and appends `changes.observed {repo, window,
commits[], pulls[], mappingStatus}`; one card per repo, the newest event wins in the UI.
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
  `pin` also drives the postmortem timeline (`libs/warroom-ui` postmortem view filters pinned).
- Replies: `chat.message.payload.inReplyToSeq` (already read by `ChatStream.tsx:143-145`); the UI
  indents a reply run under its root; the thread folds after 5 replies.
- Unread: last-seen seq per member stored in `localStorage` (`landfall.warroom.lastSeen.<incident>`),
  a divider rendered at the first newer row; no server change.
- Search: members call the existing `GET …/edge/context/search` (`edge.controller.ts:407`); the
  guard must accept a member session as well as an edge principal, verified at implementation.

## R16. Roster strip sources

**Decision**: `RosterStrip` replaces `PresenceStrip`. Inputs: presence (R1), Beacon state
(`isRunActive` fold + last `agent.step`), listening state (fold), external agents (presence entries
with `edgeAgentLabel`, named `<displayName>'s <edgeAgentLabel>`), Sources = attachments (R8) plus
memory-in-play (count from `GET …/incidents/:id/memory`) plus connected integrations
(`libs/org-ui` integrations list call). One new read `GET …/incidents/:id/context/sources`
avoids three client calls and is cheap to cache.

## R17. Participant hues

**Decision**: replace `agentColor.ts`'s hex palette with four theme-aware tokens
`--hue-1..4` defined in all three blocks of `libs/warroom-ui/src/ds/tokens.css` from the validated
dataviz series `--viz-1`, `--viz-2`, `--viz-5`, `--viz-7` (blue, orange, pink, indigo), skipping
the green and amber series that would collide with `--gn`/`--am`. FNV-1a hash retained. Beacon uses
`--ac` only; `DIAGNOSIS_AGENT_COLOR` is removed.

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

## R20. CLI follow-up

`get_brief`, `get_updates` and `read_timeline` pass frame fields and event rows through verbatim
(`apps/edge/src/mcp-serve/main.ts:321-361`), so attachments, instructions, steps and cards reach
CLI agents with no CLI change. A follow-up in `landfalls-ai/landfall-cli` may add a `set_context`
tool so agents can attach context themselves; recorded, not in scope.
