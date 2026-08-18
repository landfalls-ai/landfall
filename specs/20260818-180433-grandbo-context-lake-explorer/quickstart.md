# Quickstart: Grandbo Context Lake Explorer

Manual verification for all four stories, against `pnpm nx serve core-api` + `pnpm nx serve web` locally
(`pnpm dev:up` first). Assumes an org with at least one closed incident that already produced an
`org_memory_entries` row (feature 054's own quickstart covers producing that starting state).

## Story 1 — home

1. Sign in, look at the left rail. A "Grandbo" entry is present alongside Home/Incidents/Integrations/Settings.
2. Click it → lands on the entries list, branded, not inside Settings.
3. Open Settings → confirm there is no "Org Memory" tab there anymore.
4. Edit an entry's title, confirm it saves (same as today's `OrgMemoryPanel` behavior). Delete an entry with
   the confirm-then-delete flow, confirm it disappears.
5. As a non-admin member, confirm the page itself loads (via the new member-gated `GET .../entries` route —
   this used to be admin-only and would have 403'd before the senior-review fix), edit/delete/add controls
   are absent (driven by the response's `canAdminister: false`), and a direct `PATCH`/`DELETE`/`POST` call
   403s regardless of what the client shows.
6. In a brand-new org with zero entries, confirm a branded empty state (not a bare line) appears.

## Story 2 — search/filter/group

1. With several entries across 2+ subjects, confirm the default view groups by subject.
2. Type a keyword matching one entry's title — confirm only matches remain, still grouped.
3. Filter to `established` confidence — confirm `unconfirmed` entries drop out.
4. Filter to `active` status — confirm `downgraded`/`conflicted` entries drop out.
5. Combine a keyword + a filter — confirm both apply (AND).
6. Search for something matching nothing — confirm an explicit "nothing matches" state, not a blank page.

## Story 3 — manual add

1. As an admin, use the add-entry action: pick a `subjectType`, enter `subjectKey`/title/summary, submit.
2. Confirm it appears immediately, grouped under its subject, labeled "added by `<your name>`".
3. Compare against an extracted entry — confirm its label reads "extracted from incident `<id>`" and the two
   are visibly distinct.
4. As a non-admin, confirm the add action is not shown; a direct `POST /o/:slug/memory` 403s.
5. Edit and delete the manually-added entry — confirm identical behavior to an extracted entry.

## Story 4 — cited-in backlinks

1. Note an entry's subject/topic likely to match a new incident's investigation.
2. Open a new incident whose narrative/telemetry plausibly matches that topic; let the diagnosis agent run to
   completion.
3. Return to the Grandbo entry — confirm the source incident is shown, and (if the agent's `query_org_memory`
   call matched this entry) a new "cited in" section lists the new incident, linking to it.
4. Open an entry that has never matched any investigation — confirm its "cited in" section is honestly empty,
   never fabricated.
5. Confirm `libs/diagnosis-agent/test/tools.test.mjs` passes with `query_org_memory` included in `TOOL_NAMES`.

## Cross-cutting

- Run the tenant-isolation check: as org B, attempt to read org A's `entryId` citations/entries — confirm
  empty/refused, never org A's real data (FR-017/FR-018, SC-006).
- Run `pnpm nx run-many -t test:integration` for the new migration + RLS policy on `org_memory_citations`.
