# Verification: Follow-ups and Jira Ticket Trace

## What ran

| Check | Result |
|---|---|
| `pnpm nx affected -t lint typecheck test --base=origin/dev` (submodules initialised, `edge` included) | "Successfully ran targets lint, typecheck, test for 52 projects" |
| core-api full unit run | 363 suites, 3925 tests passed, including the existing catch-up, escalation and comms suites after the `draftOnce` extraction |
| New libs | follow-ups 25, comms 112, contracts 313, integrations 285 |
| UI | org-ui 528 tests (21 new for the Follow-ups section), warroom-ui 1548 (room lines, chat filter, related card) |
| Edge proxy allow-list | 8 of 8, with six new rows (five follow-up routes and `GET /o/:slug/members`) |
| `follow-ups.integration-spec.ts` (Testcontainers with an in-process fake Jira), run alone | 9 of 9 |
| `catch-up.integration-spec.ts` and `oncall-escalation.integration-spec.ts` after the refactor | 5 of 5 and 14 of 14 |
| Live local stack against the `mock-jira` MockServer | List, candidates, accept, a manual follow-up with an owner, and push to `MOCK-1` all worked end to end. Screenshots are in `screenshots/`. |

The integration spec covers:
- Jira verified before saving;
- create, update and dismiss on the timeline naming the member;
- another org gets nothing;
- `followup.*` refused on the public route;
- the generic comms route unable to draft `jira:create`;
- concurrent clicks creating exactly one issue;
- practice rooms never pushing;
- a status flipped to done in Jira marking the follow-up done;
- related open follow-ups read only within the same organization.

## Defects found by verification and fixed in this PR

- **Tenant isolation (integration spec).** `GET /o/<otherSlug>/incidents/<orgA incident>/follow-ups` answered 200 under the superuser test connection, because `getTimeline` checks only the incident id and RLS was doing all the work. Every `FollowUpsService` entry point now resolves the incident inside `withTenant` with `{id, tenantId}` first. The same shape exists on other routes that rely on `getTimeline` alone; those were not changed here.
- **Integrations page.** The new `ticketing` capability had no group, so Jira fell into "Context sources". It now has its own "Work tracking" group.
- **Jira search endpoint.** The label search moved to `/rest/api/3/search/jql`. Atlassian deprecated the older `/rest/api/3/search`.
- **Postmortem layout (screenshots).** The web app's global `form` rule stacked the "Add a follow-up" row vertically. `.fu-add` now sets `flex-direction: row`, and the issue key renders as a visible link.

## What could not run, and why

- **A real Jira Cloud site**: none is connected to this machine. Every Jira call was exercised against the in-process fake and the MockServer stub, which follow `contracts/jira-mock.md`. The first real-site check should confirm three things:
  - `/rest/api/3/search/jql` returns `issues[].key` for a `labels="landfall-fu-<id>"` query;
  - the Atlassian Document Format description renders with the incident link;
  - `statusCategory.key` is `done` for the site's done statuses.
- **Jira-side screenshots** for the docs guide (creating an API token, the created issue in Jira) need a real Atlassian account. The guide ships text-only for those steps.
- **The sync tick on the live stack** (the "In Progress" status appearing) was not screenshotted. It is covered by the integration spec.
- **The related-incident card with open follow-ups** was not screenshotted. It is covered by unit and integration tests.

## Deliberate departures from the binding review table

These are recorded in the backend report and accepted:

1. **Channel format.** It is `jira:create:<KEY>:<followUpId>`, so the approval binds the specific follow-up and the adapter can apply the `landfall-fu-<id>` label.
2. **Extra projection column.** `push_pending_since`, plus a second partial index, so the sync tick can find unsettled pushes to reconcile.
3. **Draft helper callers.** Catch-up and escalation call the extracted `draftMessageOnce` directly. Escalation keeps its prior "drafted-only" behaviour.
4. **Unchanged statuses.** An unchanged Jira status updates `external_checked_at` in the projection without appending a timeline event.
5. **Sweep links.** When the sweep reconciles a created-but-unlinked issue, the `followup.linked` actor is the system (`follow-up-sync`). A link made by a click is always the member.
