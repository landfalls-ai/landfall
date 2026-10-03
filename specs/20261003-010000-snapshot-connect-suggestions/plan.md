# Implementation Plan: Snapshot evidence and connection suggestions

**Spec**: `spec.md` in this directory. **Branch when built**: `20261003-010000-snapshot-connect-suggestions`.
**Status**: plan, revised after the senior design review of 2026-10-03 (`review.md`: 6 must-fix and 10
should-fix findings, all applied). Next: `tasks.md`.

## Summary

Extend the snapshot card an investigator's agent can already post (`edge.widget`) with a self-reported
origin and a note, close the route that lets it be written unvalidated, and add one deterministic
coverage rule that compares every origin (and every refused Beacon query) with the organization's
connections. A gap becomes one `connection.suggested` card in the room and, once a person stands behind
it, one org-wide `connect` improvement in the Company second brain. Beacon is told about gaps in its scope
text and never sees snapshot data. No new table; one migration that lets an improvement be org-wide.

## What exists (verified against `dev` at `cd13dd67`, CLI pin `8f112bc5`)

| Piece | Where | State |
|---|---|---|
| Snapshot card from an agent | `libs/edge-consolidation/src/events.ts:119-141`, validated at `apps/core-api/src/edge/edge.service.ts:277-288` | Works: catalog type, closed data contract, count caps, server-stamped `capturedAt`, rendered `snapshot · HH:MM` (`libs/warroom-ui/src/widgets/status.ts:108-111`), pinnable by a person |
| Optional `entity` on it | `events.ts:139, 243-247` | Accepted, never stamped as `entityKey`; the resource page reads only `agent.widget.validated` and `incident.triggered` (`apps/core-api/src/resources/resources.service.ts:32-33, 133-150`) |
| Info panel | `libs/warroom-ui/src/widgets/WidgetInfoPanel.tsx:141` | Hides the Resource section for agent cards |
| Size | `libs/widget-catalog/src/validate.ts:17-28` | Count caps only; the global JSON limit is 12 MB (`apps/core-api/src/main.ts:161`) |
| Redaction | `libs/edge-redaction/src/redact.ts:147` (`redactDeep`) | Applied to Edge captures only (`apps/core-api/src/edge/capture-redaction.ts`) |
| General timeline route | `apps/core-api/src/incidents/incidents.controller.ts:120-175` | Refuses human-only, agent-only and server-only types; `edge.widget` and `agent.widget.*` are none of these, so a member or an agent can append them with an unchecked payload. **Confirmed by reading.** |
| What Beacon sees of a card | `apps/core-api/src/diagnosis/diagnosis.service.ts:736-748` | The title only |
| Beacon's scope text | `libs/diagnosis-agent/src/runner.mjs:210-216` | No mention of unconnected sources |
| Coverage | `libs/integrations/src/connection-inference.ts:95-105` | Matches ARN accounts against `nonSecrets.accountId`, which nothing writes; ignores member accounts |
| AWS verify | `libs/integrations/src/aws-adapter.ts:12-24` | Calls STS GetCallerIdentity; does not store the account |
| Card-plus-verdict precedent | `related.suggested`/`related.judged`, `changes.observed`/`repo.mapping.confirmed` in `libs/contracts/src/dto/room-events.ts:244-301`; reactor shape in `apps/core-api/src/integrations/change-card.service.ts` | Reuse |
| Improvements | `libs/contracts/src/dto/learning.ts:41` kinds; unique index `(tenant_id, source_incident_id, dedupe_key)` in migration 0070 | Per incident, not org-wide |
| `integration.connected` | `apps/core-api/src/integrations/integrations.service.ts:820` | Hook for closing suggestions |
| CLI share | `internal/tools/tools.go:479-506`, `internal/bridge/worker.go:289-325, 473-475` | No origin, no entity, drops the words when a card is sent; redaction and the cwd hold cover text only |

## Technical context

TypeScript (NestJS core-api, React `libs/warroom-ui` and `libs/org-ui`, Node ESM `libs/diagnosis-agent`),
Prisma/Postgres with RLS, zod contracts in `libs/contracts`. The CLI half is Go in `landfalls-ai/landfall-cli`.
Performance: the reactor runs per contribution and must answer within the 10 s of SC-002 with one indexed
read of the organization's connections (cached per tenant for 60 s, invalidated on `integration.connected`).

## Constitution check

| Principle | How this plan complies |
|---|---|
| Event-sourced truth | Two new timeline events; coverage and cards are projections. |
| Suggest only (v2.0.0) | The suggestion only links to a wizard; an administrator completes the connection; nothing connects itself. |
| Security, tenant isolation | Phase 0 closes the unvalidated route; redaction fails closed; coverage reads run in `withTenant`; the origin is labelled self-reported. |
| Buy over build | No infrastructure; reuses the reactor, card, improvement and wizard mechanisms. |
| Human in the loop | Org-level memory is written only when a person admitted, pinned or chose `connect_later`. |
| Integration DoD (v1.2.0) | Not a new integration; the docs page and the architecture page are still updated (FR-024). |
| Test-backed delivery | Every FR has a test named in the phases below; SC-005 is an integration test per principal. |

## Design

### Contracts (`libs/contracts`)

```ts
// entity.ts, beside EntityRef
export const CapturedFromSchema = z.object({
  provider: z.enum(['aws', 'gcp', 'azure', 'github', 'gitlab', 'kubernetes', 'datadog', 'other']),
  scope: z.object({
    kind: z.enum(['aws_account', 'gcp_project', 'azure_subscription', 'repository', 'cluster', 'datadog_org', 'other']),
    id: z.string().min(1).max(200),
    label: z.string().max(120).optional(),
  }).strict(),
  region: z.string().max(40).optional(),
}).strict();

// room-events.ts (payload schemas, so the route and the readers share them)
'connection.suggested'          // server-only
  { suggestionKey, target: { provider, kind, id, label? } | { provider, kind: 'source_type', id },
    reason: 'snapshot' | 'finding' | 'source_type_missing', evidenceSeqs: number[],
    contributors: { actorId, displayName, kind: 'member' | 'guest' }[],
    connect: { wizard: 'aws' | 'github' | 'kubernetes' | 'catalog', prefill } }
'connection.suggestion.judged'  // human-only
  { suggestedSeq, verdict: 'connect_later' | 'not_ours' | 'dismiss', displayName }
'connection.covered'            // server-only
  { suggestedSeq, connectionId }
```

- `capturedFrom` is allowlisted for the `widget`, `finding` and `note` cases of `contributionEvent`
  (`libs/edge-consolidation/src/events.ts`, widget case from :114). The widget case also keeps `note` (≤400)
  and gets a server-stamped `entityKey`.
- `IMPROVEMENT_KINDS` gains `connect` (no CHECK constraint exists on `improvements.kind`; verified).
- `SERVER_ONLY_EVENT_TYPES` gains `connection.suggested` and `connection.covered`; `HUMAN_ONLY_EVENT_TYPES`
  gains `connection.suggestion.judged`.
- **The route fix**: the general route (`incidents.controller.ts:119-176`) refuses `edge.widget` and every
  type starting with `agent.widget.` for every principal. The list is a prefix, because
  `agent.widget.executed` (whose `data` renders as a Beacon card) and the four other `agent.widget.*` types in
  `libs/contracts/src/dto/agent.ts:144-146` must be closed too. All legitimate writers append in-process or
  through `POST .../edge/contributions`; the one test that posts `agent.widget.executed` through the route
  (`apps/core-api/test/integration/incident-lifecycle.integration-spec.ts:122-124, 176-177`) moves to an
  in-process append.

### Coverage (`libs/integrations/src/coverage.ts`, pure, with a facts seam)

```ts
coverageFor(target: CoverageTarget, facts: ConnectionFacts): 'covered' | 'not_covered' | 'unknown'
```

`ConnectionFacts` is built once per tenant (cached 60 s, dropped on a connection change) from
`integration_configs`, never secrets:

- **AWS**: own accounts from `accountIdFromArn(roleArn)` and from `nonSecrets.accountId`, plus declared
  `memberAccounts`. The AWS adapter's verify returns `data: { accountId }` from GetCallerIdentity, which the
  existing `HealthResult.data` merge persists into `nonSecrets` (`integrations.service.ts:756-779, 1008`).
  Keys-mode connections gain it the next time an administrator saves or tests them. No background backfill:
  calling AWS with stored tenant credentials on our own initiative is what the adapter forbids.
- **GitHub**: the adapter's verify returns `data: { repositories: [...] }`, at most 200 full names, persisted
  the same way and refreshed on Test connection and on the installation webhook. Today nothing stores the
  list (`github-adapter.ts:68-82` keeps a count). Above 200, coverage for a repository not in the list is
  unknown, never not covered. Staleness is bounded by the last refresh; the wizard says "already connected"
  if the card was wrong.
- **Source types**: covered when any configured connection of that integration exists.
- **Kubernetes**: unknown until feature B registers agents.

`connection-inference.ts` reads the same facts. Its only consumer is
`apps/core-api/src/dashboards/dashboards.engine.ts`, whose widget connection resolution will start resolving
ARNs it never resolved before: that change gets its own test.

### Reactor (`apps/core-api/src/integrations/connection-suggestion.service.ts`)

Runs in the `reactors` role (today one `background-worker`). Shape of `change-card.service.ts`: subscribe to
timeline appends of `edge.widget`, `edge.finding` and `edge.note` with `capturedFrom`, `claim.admitted` (it
re-reads the row at `claimSeq`), `agent.query {denied: true}` and `agent.widget.failed {stage: 'scope'}`.

For each target: skip synthetic rooms (`isSyntheticTimeline`, reusing the timeline already read), skip a
target with an org-wide `not_ours`, compute coverage, then append through `appendSystemEvent` with optimistic
concurrency. **Dedupe and the cap are counted in the same re-read of the timeline** (the payload's
`suggestionKey` = `<provider>:<kind>:<id>`), and a 409 retries, so one card per target and three per incident
hold under concurrent writers. There is no generic append-once helper; this is the change-card pattern.

`bus.subscribe` delivers only new events, so an event lost while the worker restarts is caught on the next
contribution in the room (the reactor re-evaluates every origin in the room's timeline, which is cheap) and
by the coverage read the card makes.

When a connection is made (`integration.connected` on the bus, published today for `aws` and `github`; feature
B adds `kubernetes`), the reactor appends `connection.covered` to each open incident whose suggestion that
connection now covers. Realtime delivers it, the card shows Connected, and the snapshot cards for the target
offer "Rebuild live with Beacon".

### Org level (Company second brain)

Migration **0071**:

- `improvements` gains `evidence JSONB NOT NULL DEFAULT '[]'` (incident id, seq, at), `last_seen_at`,
  `dismissed_reason` and `dismissed_by`.
- A raw-SQL partial unique index `improvements_tenant_connect_target ON improvements (tenant_id, dedupe_key)
  WHERE kind = 'connect'`, not mirrored in `schema.prisma` (the 0068 precedent), with a comment.
- `source_incident_id` (NOT NULL) is the first incident; later incidents go into `evidence`.

Written only when a person stands behind the gap: evidence admitted or pinned (`widget.pinned {sourceSeq}`),
or the verdict `connect_later`. `not_ours` dismisses with reason and name; `PatchImprovementSchema` gains a
reopen transition and the reason, for the administrator's undo. Covered targets are marked done by the same
reactor. The third room card's "and N more" carries the overflow; overflow does not create unbacked org rows,
so the human-in-the-loop line holds.

### Beacon

- `diagnosis.service.ts:736-748` (the one place room widgets reach Beacon, shared by chat) passes `{title,
  entity, capturedFrom, contributor, capturedAt, unverified: true}` for snapshots, and a case for
  `connection.suggested` so the line is not empty (the mapper reads text/statement/description/title/resource).
- Scope text is built in two places: the investigation run (`diagnosis.service.ts:614-659`) and chat
  (`chat-reaction.service.ts:529-531`, rendered through `answer.mjs:70`). One shared helper adds "Not
  connected, seen by responders' agents:" followed by each target to both, then `runner.mjs` `renderScope` prints it. Two
  instruction lines: name the gap; never restate a snapshot's numbers as observed. No new tool.
- `connection.suggested` goes in `SUBSTANTIVE_TYPES` of `libs/context-frame/src/delta.ts` (not the routine
  set, which would hide it from every external agent's updates).

### Interfaces

- `libs/warroom-ui`: `projectEdgeWidgets.ts` carries `entity`, `capturedFrom`, `note` and the contributor's
  display name into the widget view model; the snapshot label and the Resource section in `WidgetInfoPanel`;
  `ConnectionSuggestionCard` in `warroom/ChatStream.tsx` `CARD_TYPES`, with Connect (administrators),
  Ask an administrator, Connect later, Not ours, Dismiss; "Rebuild live with Beacon" on a covered snapshot
  (the `askBeaconAbout` prefill in `WidgetMenu.tsx:30-46`); a `connect` offer in `widgets/emptyState.ts`,
  which needs the failure stage kept on the view model and an administrator gate. The snapshot strip in
  `status.ts:108-111` is under the finding-timeline pixel test, so that baseline is updated on purpose.
- MCP Apps canvas: the hosted reader (`apps/core-api/src/mcp-gateway/incident-reader.ts:27, 477`) folds only
  `agent.widget.*`; this feature folds `edge.widget` too (with `projectEdgeWidgets`) and labels it in
  `libs/warroom-ui/src/mcp-app/entry.tsx`.
- `libs/org-ui`: "Suggested by your incidents" on the Integrations page, reading the `connect` improvements;
  the `connect` kind in Improvements. The coverage read is `GET /o/:slug/integrations/coverage` (nothing is
  mounted at `/connections`). Each new `api/*.ts` export gets its Edge proxy allowlist row.

### CLI (Go, `landfalls-ai/landfall-cli`, after the server change is on `dev`)

- `internal/tools/tools.go:472-512` (`share_with_room`, `post_widget`, `post_finding`, `note`): `capturedFrom`,
  `entity`, `note`.
- `internal/bridge/worker.go:320-325, 465-480`: send them; when a share has words and a card, send the words
  as the card's `note` (the server's widget case never reads `text`).
- `internal/tools/widgetcheck.go`: the 256 KB limit.
- `internal/spool/redact.go`: redaction over card strings and the note.
- `internal/daemon/hold.go` and `internal/cli/frontend.go:398-420` (`holdingAccepter`, which already receives
  the widget): the working-directory hold over card strings.
- Tool descriptions teach the agent to fill `capturedFrom` from the profile, account or repository it used.
- Then the four-part pin move in this repository.

## Phases

| Phase | Delivers | Tests |
|---|---|---|
| 0. Close the route | refuse `edge.widget` and `agent.widget.*` on the general route; move the lifecycle fixture; 256 KB cap; `redactDeep` on card data | integration test per principal (member, API key, edge, guest) for SC-005; gitleaks fixtures for SC-004 |
| 1. Provenance | `capturedFrom` on widget, finding and note; `note`; `entityKey`; view model, label, info panel; resource page lists snapshots; MCP Apps canvas folds snapshots; Beacon gets metadata | contract tests; card, panel and pixel-baseline tests; resources service test; hosted reader test; Beacon context test |
| 2. Coverage | `coverage.ts`; AWS and GitHub verify return their facts; `connection-inference` on the same facts | pure tests per provider including unknown; adapter tests; a `dashboards.engine` resolution test |
| 3. Room suggestion | reactor, the three events, card, judgement, `connection.covered`, coverage read, wizard prefill | reactor tests (dedupe and cap in one re-read, concurrent appends, synthetic rooms, suppression, restart backstop); Playwright on the card |
| 4. Org level | migration 0071, `connect` improvements with evidence, reopen, Integrations list | migration test on a migrate-deploy database; service tests |
| 5. Beacon | shared scope helper for both paths, instructions, widget mapper case | SC-006 as a recorded manual gate, 10 runs on the local model |
| 6. CLI | Go pull request, then the pin move | Go tests; Edge Minimum-tier suites at the new pin |
| 7. Docs | docs page with screenshots, architecture page | docs build; screenshots from the local stack |

Phase 0 is a security fix and can ship on its own first.

## Risks

- **Self-reported origin.** Mitigated by labelling and by the provider's own verification at connect time.
- **Keys-mode AWS connections** have no account id until an administrator saves or tests them; coverage is
  unknown until then.
- **Assumed architecture will not turn "known"** after connecting, because inventory keys differ from
  incident-drafted keys (`apps/core-api/src/architecture/subject-key.ts:20-28`). Out of scope; recorded.
- **Noise.** Capped at three cards per incident, one per target; org-level rows only with human backing.
- **A false "not covered"** if the stored GitHub repository list is stale: the wizard reports "already
  connected" and the card flips on the next coverage read. Above 200 repositories the answer is unknown.

## Out of scope

Automatic connection of anything; reading or storing the contributor's credentials; Kubernetes coverage
before the cluster agent exists; GCP, Azure and Datadog coverage rules (unknown until each has a rule).
