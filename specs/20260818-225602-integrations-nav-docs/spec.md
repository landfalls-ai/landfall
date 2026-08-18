# Feature Specification: Integrations — data-source vs trigger navigation + docs linking

**Feature Branch**: `20260818-225602-integrations-nav-docs`
**Created**: 2026-08-18
**Status**: Draft
**Input**: User description: "Integrations: split data-source vs trigger navigation, and link every integration to its docs. monday.com epic 3170365082, 4 linked tasks (3170359224 App rail split, 3170359070 docs sidebar split, 3170398499 bug: missing docsPath on AWS/Datadog/PagerDuty, 3170357004 missing docs for Azure/GCP/Opsgenie/Slack/Teams/Telegram)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An admin can tell data sources from triggers at a glance (Priority: P1)

An organization admin opens the Integrations area of the app to connect the systems Landfall should use. Today every provider — AWS, PagerDuty, Coralogix, CloudWatch alerts, Slack — sits in one undifferentiated grid. The admin cannot tell, without opening each provider's detail panel, whether a given integration is something the investigating agent reads from during an incident (a data source) or something that can open an incident in the first place (a trigger). They see the two groups clearly labeled and can find what they need without guessing.

**Why this priority**: This is the concrete, most visible daily-use surface (every admin who has ever configured an integration hits it) and it's a pure navigation/grouping change with no backend risk — the highest value-to-risk ratio in this feature.

**Independent Test**: Can be fully tested by opening the app's Integrations area as an org member and confirming providers appear under a "Data source" heading and a "Trigger" heading (with dual-purpose providers visibly under both, per FR-002), without touching any other part of the feature.

**Acceptance Scenarios**:

1. **Given** an org with several integrations available, **When** an admin opens the Integrations area, **Then** providers are grouped under a "Data source" section and a "Trigger" section instead of one flat list.
2. **Given** a provider that is both a data source and a trigger (e.g. Datadog, PagerDuty), **When** the admin views the Integrations area, **Then** that provider is visible under both sections (or is clearly marked as serving both roles, per the chosen presentation — see Assumptions).
3. **Given** the admin selects a provider from either group, **When** the detail panel opens, **Then** it behaves exactly as it does today (config form, test, save) — grouping only changes discovery, not configuration.

---

### User Story 2 - A prospective customer reading docs can find the setup guide for the connection type they need (Priority: P2)

Someone evaluating Landfall reads the public docs site to understand what it can connect to. Today the docs sidebar lists every integration guide under one flat "Integrations" heading, with no distinction between "things Landfall can read telemetry/context from" and "things that can open a Landfall incident." They want to know, before reading any single page, which category answers their question — do they need a data-source guide (to give the agent visibility) or a trigger guide (to make an alert open a war room)?

**Why this priority**: Directly supports self-serve evaluation and onboarding, which is a stated product principle (every integration ships with docs), but it's read-only and lower daily-traffic than the in-app surface, hence P2.

**Independent Test**: Can be fully tested by loading the public docs site and confirming the sidebar's Integrations section is split into two labeled groups whose membership matches the app's grouping from User Story 1, independent of any in-app change.

**Acceptance Scenarios**:

1. **Given** the docs site sidebar, **When** a visitor looks at the Integrations area, **Then** pages are grouped under "Data source" and "Trigger" (or equivalent labels) instead of one flat list.
2. **Given** a guide that documents a dual-purpose integration (Datadog, PagerDuty), **When** the visitor browses either group, **Then** the guide is reachable from both, or the guide itself makes clear it covers both directions (already true in the existing Datadog/PagerDuty copy).
3. **Given** the existing prev/next footer navigation and sitemap generation, **When** the sidebar is regrouped, **Then** both keep working without manual per-page changes (they are derived from the same registry).

---

### User Story 3 - Every configured integration links straight to its own setup guide (Priority: P1)

An admin configuring AWS, Datadog, or PagerDuty in the app wants to double check a setup detail (e.g. what IAM permissions are needed) without leaving the app to go search the docs site. They expect a "view docs" link on that provider's detail panel — which the panel already knows how to render — but today it's silently absent for these three providers even though their guides are published and live. They click it and land on the right page.

**Why this priority**: This is a correctness bug, not a missing feature — the link mechanism, the guide content, and the UI all already exist; three providers are simply three lines away from being wired. Fixing it is small, safe, and immediately useful, hence P1 alongside User Story 1.

**Independent Test**: Can be fully tested by opening AWS, Datadog, and PagerDuty in the app's Integrations area and confirming each shows a working "view docs" link, independent of the grouping work in User Stories 1–2.

**Acceptance Scenarios**:

1. **Given** the AWS provider's detail panel, **When** an admin views it, **Then** a "view docs" link is present and opens the existing AWS setup guide.
2. **Given** the Datadog provider's detail panel, **When** an admin views it, **Then** a "view docs" link is present and opens the existing Datadog setup guide.
3. **Given** the PagerDuty provider's detail panel, **When** an admin views it, **Then** a "view docs" link is present and opens the existing PagerDuty setup guide.

---

### User Story 4 - Every remaining integration has a real setup guide to link to (Priority: P3)

An admin or prospective customer looks at Azure, GCP, Opsgenie, Slack, Teams, or Telegram — six integrations the app already lets you configure — and wants a setup guide the way every other integration has one. Today none of these six has a docs page at all, so there is nothing to link to even after User Story 3's wiring fix. They get a guide following the same pattern as the existing ones (what it's for, how to connect it, what Landfall does with it), and the provider's detail panel links to it.

**Why this priority**: Real content gap affecting six providers, but each is independent, additive, and none blocks the navigation/grouping work — lowest urgency of the four, appropriate to ship provider-by-provider after the structural work lands.

**Independent Test**: Can be fully tested per provider — write one guide, wire its link, confirm it's reachable from both the docs sidebar (correctly grouped per User Story 2) and the app's provider detail panel (per User Story 3's mechanism) — without waiting for the other five.

**Acceptance Scenarios**:

1. **Given** any of Azure, GCP, Opsgenie, Slack, Teams, or Telegram, **When** a visitor opens the docs site, **Then** a setup guide for that provider exists, is listed in the sidebar under the correct data-source/trigger group, and is included in the docs site's sitemap.
2. **Given** that same provider in the app, **When** an admin opens its detail panel, **Then** a "view docs" link is present and opens the new guide.
3. **Given** the docs index/overview page, **When** a visitor browses it, **Then** the new guide has a card there consistent with existing integration cards.

---

### Edge Cases

- A provider with no assigned data-source-or-trigger capability today (none currently exist, but the grouping logic must not silently drop a future provider that doesn't cleanly fit either bucket — it should still appear somewhere rather than vanish).
- A provider that has capabilities implying "data source" and "trigger" but only one direction has a written docs page yet (e.g. partway through User Story 4): the "view docs" link only ever appears when `docsPath` is set, exactly as it already behaves today — no broken links.
- The docs sidebar's existing single "Integrations" section heading disappears; any external link, bookmark, or reference to individual guide URLs (`/integrations/aws`, `/integrations/datadog`, etc.) must keep working unchanged — only the sidebar's grouping/labeling changes, not the URL structure.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The app's Integrations area MUST present providers grouped into a "Data source" section and a "Trigger" section instead of one undifferentiated list.
- **FR-002**: A provider that is both a data source and a trigger (per its existing capability set) MUST be discoverable from both sections.
- **FR-003**: Grouping in the app MUST be derived from each provider's existing capability data — no new per-provider flag or manual categorization list that could drift out of sync with the underlying capabilities.
- **FR-004**: Selecting a provider from either group MUST open the same detail/config panel behavior that exists today (no change to configuration, testing, or saving a provider).
- **FR-005**: The public docs site's Integrations sidebar section MUST be split into the same two groupings ("Data source" and "Trigger") used in the app.
- **FR-006**: A docs guide covering a dual-purpose integration MUST be reachable from both groupings, or MUST clearly state in its own content that it covers both directions (already true for the existing Datadog and PagerDuty guides).
- **FR-007**: The docs site's prev/next footer navigation and sitemap generation MUST continue to include every page correctly after the sidebar is regrouped, with no per-page manual update required beyond the grouping data itself.
- **FR-008**: No existing docs page URL MUST change as a result of this feature — only sidebar grouping/labeling changes.
- **FR-009**: The AWS, Datadog, and PagerDuty provider detail panels MUST show a working "view docs" link to their existing, already-published setup guides.
- **FR-010**: Each of Azure, GCP, Opsgenie, Slack, Teams, and Telegram MUST get a published setup guide on the docs site, following the structure and depth of the existing guides (what the integration is for, how to connect it, what Landfall does with the connection).
- **FR-011**: Each new guide from FR-010 MUST be listed in the docs sidebar (in its correct data-source/trigger grouping), included in prev/next navigation, included in the generated sitemap, and given a card on the docs overview/index page — consistent with every existing integration guide.
- **FR-012**: Each provider from FR-010 MUST link to its new guide from its app detail panel, using the same "view docs" mechanism as FR-009.
- **FR-013**: A provider's "view docs" link MUST only appear when that provider actually has a docs guide — no link may point to a non-existent or unpublished page at any point during incremental rollout of FR-010.

### Key Entities

- **Provider / IntegrationAdapter**: An existing entity representing one third-party integration (AWS, Datadog, PagerDuty, etc.). Already carries a set of capabilities (what it can be used for) and an optional docs path. This feature does not add fields to this entity — it groups by the capabilities that already exist and fills in previously-unset docs paths.
- **Docs page**: An existing entity representing one published guide on the docs site (a heading, description, and grouping). This feature adds six new instances (Azure, GCP, Opsgenie, Slack, Teams, Telegram) and changes how existing instances are grouped for display — not their identity or URL.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can identify, within 5 seconds of opening the Integrations area, which available providers can supply investigation context versus which can open an incident, without opening any provider's detail panel.
- **SC-002**: 100% of providers with a published docs guide show a working "view docs" link in the app (currently 1 of 10; after this feature, 10 of 10 real adapters with guides written).
- **SC-003**: 100% of the app's real integration providers (currently 10) have a published setup guide reachable from both the docs sidebar and the app's own detail panel.
- **SC-004**: The docs sitemap and prev/next navigation contain every integration page, verified by an automated check that page count in the navigation registry matches page count in the generated sitemap, both before and after this feature ships.
- **SC-005**: Zero existing docs page URLs change (verified by diffing the route list before and after).

## Assumptions

- **Dual-purpose presentation**: Providers with both data-source and trigger capabilities (Datadog, PagerDuty today) appear under *both* groupings rather than a third "both" category — this keeps a user's mental search ("is this a place agents read from?" or "can this open an incident?") answerable by looking at one group at a time. The docs sidebar mirrors this by listing the guide in both groups rather than duplicating content.
- **Grouping source of truth**: The data-source/trigger split is derived from each provider's existing capability set (`telemetry`, `cloud`, `oncall-read` → data source; `paging` → trigger; alert-webhook-only entries like CloudWatch alerts and the Datadog/Coralogix alert-webhook docs pages are trigger-only) rather than introducing a new manually-maintained category field, so the two can't drift out of sync.
- **No backend or schema change**: This feature is presentation-layer only in the app (grouping an existing list) and content-plus-registry-only in docs (new pages + a new grouping dimension in the existing page registry). It does not change what capabilities exist, how a provider is configured, or how health checks run.
- **Guide depth for the six new providers**: Each new guide matches the existing AWS/Coralogix pattern — enough for a customer to complete the connection and understand what Landfall does with it — not an exhaustive reference to the third party's own API.
- **Docs-only providers stay out of scope**: CloudWatch alerts, the Datadog/Coralogix alert-webhook guide, and the manager connector guide are existing docs pages describing trigger/connector mechanisms rather than a distinct `IntegrationAdapter`; they are re-grouped alongside the rest under "Trigger" (or left out of the data-source/trigger split entirely if they don't fit, e.g. the manager connector) but are not in scope for new "view docs" wiring since they have no corresponding app-side provider row.
