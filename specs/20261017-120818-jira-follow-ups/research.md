# Research: Follow-ups and Jira Ticket Trace

Verified against `origin/dev` at 9646b9b2.

## R1. Follow-ups are a new concept, not `Improvement`

**Decision**: a new incident-scoped, event-sourced follow-up. Improvements recommended for an incident appear as candidates, and nothing else changes in `Improvement`.

**Rationale**:
- `Improvement` (`schema.prisma:1857-1893`, migration 0070) is org-level, model-proposed (`org-learning.service.ts:441-486,715`), and a mutable row with no timeline events.
- #621 requires timeline events, participant owners and the postmortem UI.
- Keeping the two apart keeps the learning review's job ("what the org should improve") distinct from the room's commitments.

**Alternative**: add Jira columns to `Improvement`. Rejected: it breaks #621's event-sourcing requirement and mixes the two sources.

## R2. Events and projection

**New server-only types**, written only by `FollowUpsService`:

| Type | Writer | Notes |
|---|---|---|
| `followup.created` | human | |
| `followup.updated` | human | |
| `followup.candidate.dismissed` | human | |
| `followup.linked` | human | the clicking member; it follows their approved send |
| `followup.external_status` | system `follow-up-sync` | |
| `followup.external_unavailable` | system `follow-up-sync` | |

Human-authored ones are appended through `IncidentsService.appendEvent` with the session user (honest `actorType: 'human'`, `displayName` stamped). System ones go through `appendSystemEvent`.

**Fold**: `projectFollowUps(events)` is pure. Latest-wins per field, in seq order. A done external status sets status `done`, attributed to Jira. Dropped is terminal unless reopened by a human update.

**Projection table**: `incident_follow_ups`, keyed by `(tenant_id, incident_id, follow_up_id)`. Its columns are status, issue key and URL, external status category, last checked time, description (bounded) and owner name. After every append, the service upserts the row from the re-folded timeline. `rebuildFollowUpProjection(slug, incidentId)` recomputes it, so the table is never truth.

## R3. Candidates

**Decision**: `deriveCandidates(events, improvements)` builds candidates from two sources, minus any already accepted (a `followup.created` with `source.ref` equal to the key) or dismissed:
1. `projectTracks` history suggestions whose status is not `applied-externally`. Key `suggestion:<seq>`.
2. `Improvement` rows whose `sourceIncidentId` is this incident and whose status is open. Key `improvement:<id>`.

Text duplicates of existing follow-ups are suppressed with a case- and whitespace-normalised comparison.

**Rationale**: these are deterministic records the room already holds, with no model call (FR-003).

## R4. Jira push through the comms gate

**Decision**:
- **Channel**: `jira:create:<PROJECTKEY>` (`libs/comms/src/jira-target.ts`, modelled on `paging-target.ts`). The verb and project are in the channel, so the approval's version hash binds them.
- **Body**: plain text. Line 1 is the summary (max 255 characters). The rest is the description, the owner line and the incident link.
- **Adapter**: `JiraCommsAdapter` (template: `pagerduty-comms-adapter.ts`).
  - An injected resolver returns `{baseUrl, email, token, issueType, writeEnabled}` or null.
  - Write disabled or not configured returns `{ok: false, simulated: false, error}`.
  - It calls `POST /rest/api/3/issue` with an Atlassian Document Format description (paragraph text plus a link mark for the incident URL).
  - It returns `output: JSON.stringify({key, url: <site>/browse/<key>})`.
  - It is registered unconditionally in `adaptersFor`. Its own `writeEnabled` flag is the switch, as PagerDuty's is.
- **Flow**: `FollowUpsService.pushToJira(slug, incidentId, followUpId, user)`:
  1. Fold. Refuse if the follow-up is already linked or the incident is synthetic.
  2. `attempt` = 1 + the number of earlier `followup:<id>:jira:*` drafts that ended `failed`.
  3. Draft with `idempotencyKey = followup:<id>:jira:<attempt>`, using the `sendEscalationPage` re-read/`expectedSeq` loop. If an in-flight draft exists, return `in-progress`.
  4. `comms.approve(slug, incidentId, user.id, messageId, version)`. This is the member's own approval: a real human click.
  5. `comms.send(...)`.
  6. On `sent`, parse the output and append `followup.linked` (human actor = the member). On `failed`, return the reason.
  7. A crash after a send without a link is reconciled on the next push or list call: a sent message with a parseable output and no `followup.linked` is linked then.
- **Gate hardening**: v2.3.1's rule branch in `canSend` accepts a system approval for non-paging channels. It MUST also refuse `jira:` channels, so no rule can ever create a ticket. Add `isJiraChannel` to that check, with a test.

**Rationale**: the paging-sync precedent (195) already writes to PagerDuty through this gate with the verb in the channel. Reusing it gives per-message human approval, the audit trail, the version-bound hash and the synthetic-room guard for free.

**Alternative**: a direct REST call from `FollowUpsService`. Rejected: a second outbound path that bypasses the one gate (Principle V).

## R5. Jira API facts (Jira Cloud REST v3)

- **Auth**: basic auth with `email:api_token`. Tokens are created at id.atlassian.com.
- **Verify**: `GET /rest/api/3/myself` returns 200 and `accountId`.
- **Project**: `GET /rest/api/3/project/{key}` returns 404 when missing (`validateReferences`).
- **Create**: `POST /rest/api/3/issue` with `{fields: {project: {key}, summary, issuetype: {name}, description: <ADF doc>}}`. It returns 201 with `{id, key, self}`. The browse URL is `<site>/browse/<key>`.
- **Status**: `GET /rest/api/3/issue/{key}?fields=status` returns `fields.status.name` and `fields.status.statusCategory.key`, one of `new`, `indeterminate` or `done`.
- **Rate limit**: 429 with `Retry-After`. Stop that tenant for the tick.

These are recorded from Atlassian's public REST v3 documentation as known. Implementation verifies response shapes against the mock contract (`contracts/jira-mock.md`) and records anything uncertain in `verification.md`.

## R6. Status flow-back: poll, not webhooks

**Decision**: `FollowUpJiraSyncJob`:
- cron `*/10 * * * *`, `ownedBy: 'sweeps'`, registered in `worker-app.module.ts`;
- enumerates tenants with linked, not-done follow-ups through a SECURITY DEFINER function (`landfall_list_follow_up_sync_tenant_ids`);
- per tenant, inside `withTenant`, resolves the Jira config and reads up to 200 issues;
- appends `followup.external_status` only on a change of category or name since the last one on the timeline, and `followup.external_unavailable` once per transition into unavailable (404, 403 or 401);
- isolates each tenant and each issue in try/catch, and stops a tenant on 429.

**Rationale**: no inbound route, no webhook-secret management, and it works with any Jira permission scheme. The 10-minute lag fits SC-003.

**Alternative**: Jira webhooks. They need a public inbound route with signature handling and an admin-registered webhook per site, which is more setup for customers. Rejected for v1.

## R7. Recurrence

**Decision**: `RelatedIncidentsService`, when building `related.suggested` candidates, reads `incident_follow_ups` for the candidate incident ids (`withTenant`, explicit tenant filter, status open or in-progress, max 5 each) and adds `openFollowUps: [{description, ownerName, status, issueKey, issueUrl}]` to each candidate. The field is optional in the zod schema, so old events still parse. `RelatedIncidentsCard` renders them.

**It is a snapshot at suggestion time.** That is acceptable because the suggestion is itself a snapshot. A live re-read is a later refinement.

## R8. Local mock

- **Compose service**: `mock-jira` (MockServer, the pattern of `mock-buzz-relay`, `deploy/docker/docker-compose.yml:216-226`), with `deploy/docker/mock-jira/initializerJson.json` stubbing `/rest/api/3/myself`, `/project/{key}`, `POST /issue` (201, key `MOCK-1`) and `GET /issue/{key}` (In Progress).
- **Pointing at it**: an admin enters `http://localhost:<port>` as the site URL. This is allowed locally by the existing `INTEGRATIONS_ALLOW_INSECURE_URL` / plain-http-private handling.
- **Tests**: an in-process fake Jira HTTP server with mutable state, so status transitions can be tested.

## R9. UI placement

- **Postmortem**: a `FollowUpsSection` in `libs/org-ui/src/pages/PostmortemPage.tsx`, near `LearningReviewSection` (line ~464). It includes:
  - the follow-up list, with status select, owner picker, description edit and drop;
  - a candidates list with accept and dismiss;
  - an add form;
  - a "Create in Jira" button. It is disabled, with the reason, when Jira is not connected or write is off, or in practice rooms.
  - the issue key link and the external status with its last-checked time.
- **Owner picker**: incident participants from the postmortem draft plus org members (the existing members endpoint). The id is stored, and the display name is shown.
- **Room**: `messageRenderers.tsx` system lines for each `followup.*` type. `ChatStream.filterChatEvents`' allowlist MUST include them, a lesson from the handoff brief. "Manage follow-ups" links to the postmortem page.
- **Edge proxy**: every new UI api function needs a row in `apps/edge/src/daemon/ipc/proxy-allowlist.ts`, or is listed under `NOT_PROXIED` with a reason.

## Senior design review

Run 2026-10-17 by a more capable model than the plan's author, read-only against 9646b9b2. It produced 20 findings: 10 MUST-FIX, 6 SHOULD-FIX, 4 NOTE. All are resolved below. **Where a resolution contradicts R1 to R9 above, the resolution is binding.**

| # | Finding | Binding resolution |
|---|---|---|
| 1 | The generic comms route can draft `jira:create:*` to any project | `CommsService.draft` gains `assertJiraDraftAllowed`, mirroring `assertPagingDraftAllowed`. It requires write enabled, kind `jira-create`, the project key equal to the tenant's configured `projectKey`, and `extra.followUpId` naming an existing, unlinked follow-up of this incident. `JiraCommsAdapter.send` re-checks the project against the resolved config. |
| 2 | A simulated send could be linked | Link only when `simulated === false` and `output` parses to `{key}` matching `/^[A-Z][A-Z0-9_]*-\d+$/`. The URL is always `siteUrl + '/browse/' + key`, never taken from the response. The same rule applies to reconciliation. |
| 3 | Gate hardening was only in one place | A single predicate in libs/comms, `isHumanOnlyChannel(channel) = isPagingChannel \|\| isJiraChannel`, used in `canSend`'s rule branch, `CommsService.approve(viaStandingApproval)`, `approveByRule` and `deliveryFor`. Each site gets a test. |
| 4 | A crashed draft locks the follow-up forever | Reuse the `IN_FLIGHT_GRACE_MS` rule (`catch-up.service.ts`): a draft older than 5 minutes that is neither sent nor failed gets an explicit `comms.message.failed {reason: 'interrupted'}` appended under the OCC loop. The attempt counter then advances deterministically. |
| 5 | A crash after the POST duplicates the issue | Every created issue carries the label `landfall-fu-<followUpId>`. Before any attempt > 1, a read-only `GET /rest/api/3/search/jql?jql=labels="landfall-fu-<id>"` (the current endpoint; the older `/search` is deprecated by Atlassian) runs; an existing issue is linked rather than a new one created. The mock contract gains the search endpoint. |
| 6 | The projection can regress under concurrent appends | `incident_follow_ups.last_seq bigint`. Upsert with `ON CONFLICT DO UPDATE ... WHERE incident_follow_ups.last_seq < EXCLUDED.last_seq` via `$executeRaw` inside `withTenant`. Rebuild also deletes rows absent from the fold. |
| 7 | `appendEvent` does not stamp `displayName` on `followup.*` | `FollowUpsService` resolves the actor's display name itself (the `approverName` pattern) and writes `displayName` into every human-authored payload. The types stay server-only; `appendEvent` itself does no server-only check. |
| 8 | The Edge proxy allow-list scans only `src/api` dirs | UI api functions go in `libs/org-ui/src/api/followUps.ts`, including `listMembers` for `GET /o/:slug/members`. Each gets an allow-list row. |
| 9 | Candidates from `projectTracks` are wrong | Derive candidates from every `remediation.proposed` event, using `reduceRemediation(remediationId, events)` (`libs/remediation/src/state-machine.ts`) per proposal. A candidate is any proposal not `applied-externally`. |
| 10 | Raw credentials and unguarded fetch in libs/comms | `libs/integrations/src/jira-adapter.ts` exports a `JiraClient` (`createIssue`, `searchByLabel`, `getIssueStatus`) built by `IntegrationsService` with its SSRF `guardedFetch`. `jiraWriteAccessFor(slug)` returns `{ok: true, client, projectKey, siteUrl} \| {ok: false, reason}`, mirroring `pagerDutyWriteAccessFor`, and the comms adapter receives only that. `siteUrl` must have no path or query, and the provider stays in the public-only tier. |
| 11 | GET must not write | Reconciliation runs at push time and in the sync tick. GET reports `in-progress` only. |
| 12 | No reusable draft-once helper | Extract `CommsService.draftOnce(...)` from `CatchUpService.draftApproveSend`, and migrate `sendEscalationPage` and catch-up to it. This is mechanical, with existing tests kept green. |
| 13 | The poll re-reads timelines | Compare against the projection's `external_category` and `external_status_name`, and read the timeline only to append. Register in `worker-app.module.ts` like `VendorStatusModule`. Tolerate a missing SECURITY DEFINER function as `VendorStatusPollJob` does. |
| 14 | Write-flag placement | Add `'jira'` to `VERIFY_BEFORE_SAVE`. `writeEnabled` stays a config boolean: the save path is admin-gated and audited. |
| 15 | Fold edge case | An external done applies only when status is open or in-progress. Dropped stays dropped. |
| 16 | Rate limiting | `@Throttle({default: {limit: 10, ttl: 60_000}})` on `POST /:followUpId/jira`. |
| 17 | Principle V record | Constitution v2.3.2 Platform Constraints entry: outbound writes to a paging provider or a work tracker are comms messages, human-approved per message, never rule- or standing-approved. |
| 18 | `related.suggested` additive field | Confirmed safe. `openFollowUps` is optional with `.max(5)`. |
| 19 | Open-incident postmortem | Confirmed; the section mounts unconditionally. |
| 20 | Missing pieces | PII note on the docs page (the owner's display name is sent to Jira). `docsPath: 'integrations/jira'`. `nav.ts` and `DocsIndex` entries. Platform kill switch: `platform_settings` key `jira_push_enabled` (default true), read in `jiraWriteAccessFor`. Tenant offboarding purge goes to `specs/NEXT-SPEC.md`. |
