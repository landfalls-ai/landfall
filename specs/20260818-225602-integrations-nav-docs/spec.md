# Feature Specification: Integrations — data-source vs trigger navigation + docs linking

**Feature Branch**: `20260818-225602-integrations-nav-docs`
**Created**: 2026-08-18
**Status**: Draft (revised after Phase 0 grounding — see Revision Note)
**Input**: User description: "Integrations: split data-source vs trigger navigation, and link every integration to its docs. monday.com epic 3170365082, 4 linked tasks (3170359224 App rail split, 3170359070 docs sidebar split, 3170398499 bug: missing docsPath on AWS/Datadog/PagerDuty, 3170357004 missing docs for Azure/GCP/Opsgenie/Slack/Teams/Telegram)."

## Revision Note

The first draft of this spec assumed the docs site had one flat "Integrations" section and
proposed inventing a new "Data source" / "Trigger" split from scratch. Between that draft and
planning, `dev` advanced (the GitHub source-control integration feature, merged the same day)
and already introduced exactly this kind of split for GitHub specifically: `nav.ts` now has a
real `'Triggering integrations'` section (currently just `/triggering/github`) and a real
`'Architecture'` section (`/architecture/integrations`, a shared cross-integration page). This
revision reuses that existing structure instead of inventing a parallel one, and corrects a
second wrong assumption: there is no `Capability` value that means "can open an incident" —
`paging`/`oncall-read` mean on-call/paging *context*, not incident-triggering, and most trigger
setup (CloudWatch alerts, Datadog/Coralogix alert webhooks) isn't tied to a configurable
`Provider` row in the app at all — it's a generic webhook URL a tenant points a third-party
alert at, documented only in docs. The app-side "grouping" in User Story 1 is revised
accordingly to group by what's actually true of each provider's capabilities, not by a
same-shaped-as-docs "Trigger" bucket the underlying data doesn't support.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An admin can tell what each connected system is for, at a glance (Priority: P1)

An organization admin opens the Integrations area of the app to connect the systems Landfall
should use. Today every provider — AWS, PagerDuty, Coralogix, Slack, GitHub — sits in one
undifferentiated grid, distinguished only by a terse capability string (e.g. "Telemetry ·
Cloud"). The admin cannot tell, without opening each provider's detail panel, which providers
give the investigating agent context during an incident versus which ones are paging/on-call or
chat/notification tools. They see providers grouped by what they actually do, and — for the
handful of providers whose docs already describe an incident-triggering path (today: GitHub,
PagerDuty; growing over time) — a clear pointer to that.

**Why this priority**: This is the concrete, most visible daily-use surface (every admin who has
ever configured an integration hits it) and it's a pure navigation/grouping change with no
backend risk — the highest value-to-risk ratio in this feature.

**Independent Test**: Can be fully tested by opening the app's Integrations area as an org member
and confirming providers are grouped by capability shape rather than one flat list, without
touching any other part of the feature.

**Acceptance Scenarios**:

1. **Given** an org with several integrations available, **When** an admin opens the Integrations
   area, **Then** providers are grouped by capability shape (data/context sources vs
   paging-and-on-call vs chat/notification vs source control) instead of one flat undifferentiated
   list.
2. **Given** a provider whose docs guide already documents an incident-triggering path (today:
   AWS, Datadog, Coralogix, PagerDuty, Opsgenie, GitHub — verified against
   `libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema`, the enum that actually types
   `incident.triggered`, not the differently-scoped `TriggerSource` in `libs/triggers/src/types.ts`),
   **When** the admin views that provider's detail panel, **Then** there is a way to reach that
   trigger-specific documentation, distinct from the general "Setup docs" link where the two are
   different pages (GitHub: yes, `/integrations/github` vs `/triggering/github`, already precedented
   by `GitHubConnection.tsx`'s existing link to it; AWS/Datadog/Coralogix: yes, via the
   `Triggering integrations`-sectioned CloudWatch-alerts/alert-webhooks pages this feature
   re-sections in User Story 2; PagerDuty/Opsgenie: no separate page — each already narrates both
   directions in one combined page, and this feature does not split them, see Assumptions).
3. **Given** the admin selects a provider from any group, **When** the detail panel opens,
   **Then** it behaves exactly as it does today (config form, test, save) — grouping only changes
   discovery, not configuration.

---

### User Story 2 - A prospective customer reading docs can find the setup guide for the connection type they need (Priority: P2)

Someone evaluating Landfall reads the public docs site to understand what it can connect to.
`nav.ts` already has the right sections for this (`Integrations` for connecting/reading,
`Triggering integrations` for what can open a war room) — but two existing trigger-mechanism
guides, CloudWatch alerts and the Datadog/Coralogix alert-webhooks guide, are still filed under
the general `Integrations` section from before `Triggering integrations` existed, so a visitor
looking specifically for "what can open an incident" doesn't find them where the section name
says to look.

**Why this priority**: Directly supports self-serve evaluation and onboarding (constitution
Integration Requirements gate #1), and is a small, low-risk correction now that the destination
section already exists — but it's read-only and lower daily-traffic than the in-app surface,
hence P2.

**Independent Test**: Can be fully tested by loading the public docs site and confirming
CloudWatch alerts and the Datadog/Coralogix alert-webhooks guide appear under "Triggering
integrations" rather than "Integrations," and that walking prev/next from either page lands on
another `Triggering integrations` page rather than crossing back into `Integrations`, independent
of any in-app change.

**Acceptance Scenarios**:

1. **Given** the docs site sidebar, **When** a visitor looks under "Triggering integrations,"
   **Then** they find CloudWatch alerts and the Datadog/Coralogix alert-webhooks guide alongside
   the existing GitHub triggering guide.
2. **Given** a guide that documents a dual-purpose integration in one page (Datadog, PagerDuty —
   each already narrates "in two independent directions" in a single `Integrations`-section
   page), **When** the visitor reads it, **Then** the existing single-page-covers-both-directions
   presentation is left as is — splitting these into two pages the way GitHub is split is
   explicitly out of scope for this feature (see Assumptions).
3. **Given** the existing prev/next footer navigation and sitemap generation, **When** these two
   pages move section, **Then** both keep working without manual per-page changes beyond the one
   `section` field edit each (they are derived from the same registry).

---

### User Story 3 - Every configured integration links straight to its own setup guide (Priority: P1)

An admin configuring AWS, Datadog, or PagerDuty in the app wants to double check a setup detail
(e.g. what IAM permissions are needed) without leaving the app to go search the docs site. They
expect a "view docs" link on that provider's detail panel — which the panel already knows how to
render, and which two other providers (Coralogix, GitHub) already have — but today it's silently
absent for these three even though their guides are published and live. They click it and land on
the right page.

**Why this priority**: This is a correctness bug, not a missing feature — the link mechanism, the
guide content, and the UI all already exist; three providers are simply three lines away from
being wired. Fixing it is small, safe, and immediately useful, hence P1 alongside User Story 1.

**Independent Test**: Can be fully tested by opening AWS, Datadog, and PagerDuty in the app's
Integrations area and confirming each shows a working "view docs" link, independent of the
grouping work in User Stories 1–2.

**Acceptance Scenarios**:

1. **Given** the AWS provider's detail panel, **When** an admin views it, **Then** a "view docs"
   link is present and opens the existing AWS setup guide.
2. **Given** the Datadog provider's detail panel, **When** an admin views it, **Then** a "view
   docs" link is present and opens the existing Datadog setup guide.
3. **Given** the PagerDuty provider's detail panel, **When** an admin views it, **Then** a "view
   docs" link is present and opens the existing PagerDuty setup guide.

---

### User Story 4 - Every remaining integration has a real setup guide to link to (Priority: P3)

An admin or prospective customer looks at Azure, GCP, Opsgenie, Slack, Teams, or Telegram — six
integrations the app already lets you configure — and wants a setup guide the way every other
integration has one. Today none of these six has a docs page at all, so there is nothing to link
to even after User Story 3's wiring fix. They get a guide following the same pattern as the
existing ones (what it's for, how to connect it, what Landfall does with it, an annotated
screenshot walkthrough, and a link back to the shared `/architecture/integrations` page for the
parts that are true of every integration), and the provider's detail panel links to it.

**Why this priority**: Real content gap affecting six providers, but each is independent,
additive, and none blocks the navigation/grouping work — lowest urgency of the four, appropriate
to ship provider-by-provider after the structural work lands.

**Independent Test**: Can be fully tested per provider — write one guide, wire its link, confirm
it's reachable from the docs sidebar's `Integrations` section and the app's provider detail panel
(per User Story 3's mechanism) — without waiting for the other five.

**Acceptance Scenarios**:

1. **Given** any of Azure, GCP, Opsgenie, Slack, Teams, or Telegram, **When** a visitor opens the
   docs site, **Then** a setup guide for that provider exists, is listed in the sidebar's
   `Integrations` section, includes an annotated screenshot of the connection flow, and is
   included in the docs site's sitemap.
2. **Given** that same provider in the app, **When** an admin opens its detail panel, **Then** a
   "view docs" link is present and opens the new guide.
3. **Given** the docs index/overview page, **When** a visitor browses it, **Then** the new guide
   has a card there consistent with existing integration cards.
4. **Given** the `/architecture/integrations` page's per-integration summary table, **When** a
   visitor reads it after this feature ships, **Then** it honestly reflects each of the six
   providers' real trigger status per FR-014 — "Yes" for Opsgenie (it already has a shipped
   trigger webhook), "No" for the other five — with no blanket claim and no silent omission.

---

### Edge Cases

- A provider with a capability shape that doesn't fit any of the app's groupings cleanly (none
  today, but a future provider must not silently vanish from the list — every provider MUST
  appear in at least one group).
- A provider that only has some of its docs written (e.g. partway through User Story 4): the
  "view docs" link only ever appears when `docsPath` is set, exactly as it already behaves today
  — no broken links.
- Moving CloudWatch alerts and the alert-webhooks guide into "Triggering integrations" must not
  change their URLs (`/integrations/cloudwatch-alerts`, `/integrations/alert-webhooks` stay as
  they are — only `section` changes) since those paths may already be referenced from a
  customer's own alerting configuration or bookmarked.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The app's Integrations area MUST present providers grouped by capability shape
  (e.g. telemetry/cloud/source-control providers that supply investigation context, vs
  paging/on-call providers, vs chat/notification providers) instead of one flat undifferentiated
  list.
- **FR-002**: Grouping in the app MUST be derived from each provider's existing `capabilities`
  array — no new per-provider flag or manually-maintained categorization list that could drift
  out of sync with the underlying capability data.
- **FR-003**: A provider with more than one capability (e.g. PagerDuty: `paging` + `oncall-read`)
  MUST be discoverable from every group its capabilities place it in.
- **FR-004**: Selecting a provider from any group MUST open the same detail/config panel behavior
  that exists today (no change to configuration, testing, or saving a provider).
- **FR-005**: The docs site's existing `CloudWatch alerts` and `Datadog & Coralogix alerts` pages
  MUST move from the `Integrations` section to the existing `Triggering integrations` section,
  without their URL changing.
- **FR-006**: The docs site's page registry (`nav.ts`) MUST be **reordered**, not just re-sectioned
  — prev/next footer navigation walks array order and is section-blind (`PrevNext.tsx`), so a page
  whose `section` changes but whose array position doesn't creates a footer walk that crosses
  section boundaries and disagrees with the sidebar. The two pages from FR-005 MUST be positioned
  adjacent to the other `Triggering integrations` page(s) in array order, and the six new pages
  from FR-009 MUST be positioned within the `Integrations` run, not appended after `Reference`/
  `Legal`.
- **FR-007**: No existing docs page URL MUST change as a result of this feature — only the
  `section`/array-position of the two pages named in FR-005 changes, plus six new pages/URLs added.
- **FR-008**: **`apps/docs/src/App.tsx`'s `ROUTES` map** (a second, hand-maintained path→component
  table that actually drives routing — confirmed distinct from `nav.ts`'s `PAGES`, which drives
  only the sidebar/prev-next/head-metadata/sitemap, not routing) MUST gain one entry per new page
  from FR-009. A page present in `nav.ts` but absent from `ROUTES` silently renders the homepage
  body under the new page's URL/title/canonical instead of failing the build — a page is not done
  until both registries carry it.
- **FR-009**: The AWS, Datadog, and PagerDuty provider detail panels MUST show a working "Setup
  docs" link to their existing, already-published setup guides.
- **FR-010**: Each of Azure, GCP, Opsgenie, Slack, Teams, and Telegram MUST get a published setup
  guide on the docs site under the `Integrations` section (routed per FR-008), following the
  structure and depth of the existing guides (what the integration is for, how to connect it, what
  Landfall does with the connection, an annotated screenshot walkthrough of the connection flow,
  and a link to `/architecture/integrations` for the shared model).
- **FR-011**: Each new guide from FR-010 MUST be listed in the docs sidebar, included in prev/next
  navigation (per FR-006's ordering rule), included in the generated sitemap, and given a card on
  the docs overview/index page — consistent with every existing integration guide.
- **FR-012**: Each provider from FR-010 MUST link to its new guide from its app detail panel,
  using the same "Setup docs" mechanism as FR-009 (already correct/unconditional in
  `ProviderDetail.tsx` today — no code change needed there, only data).
- **FR-013**: A provider's "Setup docs" link MUST only appear when that provider actually has a
  docs guide — no link may point to a non-existent or unpublished page at any point during
  incremental rollout of FR-010.
- **FR-014**: The `/architecture/integrations` page's per-integration summary table MUST gain
  honest rows for Azure, GCP, Opsgenie, Slack, Teams, and Telegram once their guides exist. This
  MUST NOT state a blanket "read/config-only, cannot trigger" for all six: verified against
  `libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema` (the enum that actually types
  `incident.triggered`), **Opsgenie already has a shipped trigger webhook**
  (`POST /triggers/opsgenie`, feature 052) and MUST be marked "Yes" with a one-line description of
  that mechanism, matching how PagerDuty's existing row already reads. Azure, GCP, Slack, Teams,
  and Telegram are genuinely absent from `TriggerSourceSchema` and MUST be marked "No" honestly.
- **FR-015**: The `/architecture/integrations` table MUST also gain an explicit column or
  footnote distinguishing agent-read (dynamic-discovery) access from trigger capability — the
  page's own prose currently claims *every* integration gets automatic agent access "the moment a
  connection exists," which is not true even for several already-listed rows (verified: only
  AWS/Datadog/Coralogix/GitHub are registered in the signals proxy's plugin registry today, not
  PagerDuty). Adding rows for six more config-only providers without this column would make the
  page assert something false about all of them by omission.

### Key Entities

- **Provider / IntegrationAdapter**: An existing entity representing one third-party integration
  (AWS, Datadog, PagerDuty, etc.). Already carries a set of capabilities (what it can be used for)
  and an optional docs path. This feature does not add fields to this entity — it groups by the
  capabilities that already exist and fills in previously-unset docs paths.
- **Docs page**: An existing entity representing one published guide on the docs site (a path,
  label, section, title, description). This feature adds six new instances (Azure, GCP, Opsgenie,
  Slack, Teams, Telegram) and re-sections two existing instances (CloudWatch alerts,
  Datadog/Coralogix alert webhooks) — not their identity or URL.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can identify, within 5 seconds of opening the Integrations area, what
  category (context source / paging / chat / source control) each available provider belongs to,
  without opening any provider's detail panel.
- **SC-002**: 100% of providers with a published docs guide show a working "Setup docs" link in
  the app. The app registers **12 adapters** (`apps/core-api/src/integrations/integrations.service.ts`),
  of which 11 are real, customer-facing providers and one (`mock`) is a test/demo fixture never
  documented or counted toward "real integrations" anywhere in this feature. Currently 2 of 11
  real adapters (Coralogix, GitHub) show the link; after this feature, 11 of 11 do.
- **SC-003**: 100% of the app's 11 real integration providers have a published setup guide
  reachable from both the docs sidebar and the app's own detail panel.
- **SC-004**: Every integration page is present in both the docs sitemap and prev/next navigation,
  verified by a route-list diff (before vs. after this feature) rather than by
  `gen-sitemap.mjs`'s route-count floor alone — that floor only guards against the extraction
  regex breaking on a `nav.ts` rewrite (confirmed: it does not check prev/next, and is already
  stale at `EXPECTED_MIN = 12` against today's real count of 15). This feature's tasks raise
  `EXPECTED_MIN` to account for the 6 new pages as a mechanical part of the change, not as the
  thing SC-004 relies on for correctness.
- **SC-005**: Zero existing docs page URLs change (verified by diffing the route list before and
  after) — only two existing pages' `section` field and six new pages are added.

## Assumptions

- **App-side grouping is by capability shape, not a source/trigger binary**: the original ask
  ("data-source integrations and trigger integrations should have a dedicated area") is honored
  in spirit by grouping providers by what their capabilities actually say about them, since no
  `Capability` value means "can open an incident" and most trigger setup isn't tied to a `Provider`
  row at all. This is a **recorded, deliberate reinterpretation of the source monday.com task**
  ("App rail split") rather than a literal second `AppRail` destination — `AppRail.tsx`'s own
  header states it is deliberately the *one* org-level navigation surface ("anything org-scoped
  belongs HERE — and ONLY here"), so a second rail entry for "Triggers" would work against that
  design. The grouping lives inside the existing Integrations panel instead.
- **The mock adapter is out of scope and uncounted**: `mock` is registered like a real adapter
  (`capabilities: ['chat']`) and is not filtered from the catalog, so it will naturally render
  inside the app's "Chat" group alongside Slack/Teams/Telegram — that's existing, unrelated
  behavior this feature doesn't change. It is excluded from every "real integration" count in
  Success Criteria and gets no docs page.
- **Reuse the existing docs taxonomy**: `nav.ts`'s `'Triggering integrations'` and
  `'Architecture'` sections (introduced by the concurrently-merged GitHub integration feature)
  are the correct home for trigger-mechanism content going forward — this feature moves the two
  pre-existing trigger-mechanism pages that predate that section into it (reordering the registry
  array to match, per FR-006), rather than inventing a parallel "Data source" / "Trigger" taxonomy
  the first draft of this spec proposed.
- **Splitting Datadog/PagerDuty/Opsgenie into two pages each is out of scope, and this is a
  recorded deviation from the constitution's gate 3, not a claim that gate 3 doesn't apply**:
  GitHub's pattern (one page under `Integrations`, a second under `Triggering integrations`) is
  not retroactively applied to Datadog, PagerDuty, or Opsgenie in this feature. Datadog and
  PagerDuty's existing single combined pages already narrate both directions clearly. Opsgenie has
  no page yet (User Story 4 gives it one, narrating both its config and its already-shipped
  trigger webhook in one page, the same shape as PagerDuty's). Splitting any of the three into a
  dedicated `Triggering integrations` page is a larger, separate content restructuring not
  required by any of this feature's four source monday.com tasks — deferred, not silently treated
  as already-compliant.
- **No backend or schema change**: This feature is presentation-layer only in the app (grouping an
  existing list) and content-plus-registry-only in docs (new pages, routing entries, and moving
  two pages' `section`/array position). It does not change what capabilities exist, how a provider
  is configured, or how health checks run.
- **Guide depth for the six new providers**: Each new guide matches the existing AWS/Coralogix
  pattern, including the annotated-screenshot walkthrough the constitution's Integration
  Requirements gate #1 requires — enough for a customer to complete the connection and understand
  what Landfall does with it, not an exhaustive reference to the third party's own API.
- **Dynamic agent access stays explicitly out of scope for the six new providers**: verified
  against `libs/signals/src/proxy/proxy.ts`'s plugin registry, only AWS/Datadog/Coralogix/GitHub
  are wired for agent reads today — not even PagerDuty. This feature adds no agent-read wiring for
  any provider; FR-015's new architecture-table column makes this honest rather than papering over
  it with the page's existing "every integration gets this automatically" language.
- **The integration-compliance backlog (bringing every existing integration to full triggering/
  agent-access parity) is a real, separate, and — per the constitution's own v1.2.0 Sync Impact
  Report — currently **unticketed** gap, not story #320**: story #320 (confirmed by reading
  `specs/052-opsgenie-webhook-ingest/spec.md` and `libs/contracts/src/trigger-events.ts`'s own
  comment) is specifically about reconciling the two disagreeing `TriggerSource` vocabularies
  (`libs/triggers/src/types.ts` vs `libs/contracts/src/trigger-events.ts`), a different, narrower
  problem. This feature does not fix that gap or invent a tracking number for it; it records here,
  plainly, that the gap remains untracked by issue number.
