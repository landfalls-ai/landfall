# Feature Specification: Incident classification — security vs. infra/app "color"

**Feature Branch**: `639-incident-classification`
**Created**: 2026-09-10
**Status**: Draft
**Input**: User description: GitHub epic [#639](https://github.com/landfalls-ai/landfall/issues/639), sub-issues [#642](https://github.com/landfalls-ai/landfall/issues/642) and [#643](https://github.com/landfalls-ai/landfall/issues/643).

**Foundational note**: two sibling P1 epics — #640 (classification-aware on-call routing) and #641
(Palo Alto Cortex XDR integration) — are queued for a **later** batch and both explicitly depend on
the `category` field this spec introduces. This spec's read contract (see `contracts/` once
`/speckit-plan` runs) must be general enough for those two features to consume without revisiting
this work. Neither epic's own scope is implemented here.

## Clarifications

### Session 2026-09-10

Resolved non-interactively from the codebase and `PRODUCT_PLAN.md` (no user available for live
Q&A on this pass); each answer below is a considered default, not a guess, with its reasoning
recorded so a reviewer can challenge it if wrong. None of these rose to the level of a genuine
business-judgment fork requiring `needs-human` escalation — each had a codebase precedent or an
explicit epic constraint settling it.

- **Q: Are the category values a fixed two-value boolean, an extensible checked-in list, or
  freeform text?** → **A: An extensible, checked-in list of named values** (`security`, `infra`,
  `app` today), never a boolean and never freeform. Epic #639 states this explicitly ("extensible
  enum — start with `security`/`infra`/`app`, not a hardcoded binary... the shape should not assume
  exactly two values forever"). This resolves FR-001 and rules out a `Boolean isSecurity` column or
  an open free-text field with no controlled vocabulary.
- **Q: How does an incident's category get its initial value — auto-only, human-only, or both?** →
  **A: Both — auto-suggested at open time from the trigger's source via a checked-in mapping table,
  visible immediately, but never authoritative until a human confirms or overrides it.** This
  mirrors the existing "suggestion vs. decision" posture already shipped for confidence/vetting
  (`specs/029-confidence-context-vetting`, `specs/034-context-confidence-fabric`, `libs/vetting`):
  a suggestion is computed and shown, a human's explicit decision always wins over it, and nothing
  is silently promoted from suggested to decided without that explicit action. It deliberately
  diverges from this codebase's closest same-shaped precedent — `severity.proposed`, which is
  appended to the timeline but *never* folded into the read-model `severity` column, precisely so a
  proposal can never be mistaken for a decision — because epic #643's acceptance criteria require
  the suggestion to be visible "at a glance" immediately, not hidden until reviewed. The
  transparency requirement (FR-008, FR-010) is what keeps this divergence safe: the read model
  carries both the value and an explicit confirmed/unconfirmed flag, so nothing about the suggestion
  is silent even though — unlike `severity.proposed` — it IS folded into the visible state.
- **Q: Where does the classification display, and how is it corrected?** → **A: The war-room header
  and the incident list, in the same place severity/status already render (per issue #643's own
  constraint: "do not build a second, disconnected display"), with the override control reachable
  directly from the badge — no settings screen, matching how existing human-action controls in this
  codebase (e.g. the resolve control) are attached directly to the state they change rather than
  living in a separate admin surface.**
- **Q: Does confirming/overriding a category need a new permission or role check beyond what
  already gates other human-only incident actions?** → **A: No — reuse the existing human-only-event
  gate verbatim (any authenticated member-session principal may append; an edge/guest session may
  not), the same gate `status.changed`/`severity.changed`/`stage.changed` already use via
  `HUMAN_ONLY_EVENT_TYPES`.** No existing incident-timeline human action in this codebase has a
  finer per-role/CASL check than that, so introducing one solely for classification would be an
  inconsistent, unrequested escalation in privilege model rather than a defensible default.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A new incident carries an honest, auto-suggested classification (Priority: P1)

An on-call responder opens (or is paged into) a newly-created incident. Before any human looks at
it, the incident already carries a classification — `security`, `infra`, or `app` — derived from
which system originally raised the alert. If the alert's origin gives no reliable signal about
which bucket it belongs in, the incident is honestly unclassified rather than guessing.

**Why this priority**: This is the foundation both sibling epics (#640, #641) build on — without an
event-sourced classification, there's nothing for later routing or vendor-integration work to key
off. It's also the half of the epic a responder benefits from immediately, even before the visual
badge (User Story 2) exists, because the classification is queryable via the incident's existing
state read surface.

**Independent Test**: Trigger incidents from several different sources (e.g. Sentry, CloudWatch, an
unmapped/internal source) via the existing multi-source trigger ingest path, then read each
incident's state and confirm the classification matches the source's mapped category — or is
`null`/unclassified for a source with no mapping.

**Acceptance Scenarios**:

1. **Given** a trigger source that is unambiguously an application-error-tracking signal (e.g.
   Sentry), **When** an incident opens from that trigger, **Then** the incident's classification is
   auto-suggested as `app`, and this suggestion is recorded as a distinct timeline event separate
   from any later human decision.
2. **Given** a trigger source that is unambiguously an infrastructure/platform observability signal
   (e.g. CloudWatch, Datadog, Coralogix, Grafana), **When** an incident opens from that trigger,
   **Then** the incident's classification is auto-suggested as `infra`.
3. **Given** a trigger source with no entry in the classification mapping (including every source
   registered today, since no security-signal source is registered yet, and every internal/relay
   source such as a hand-declared incident, PagerDuty/Opsgenie relay, GitHub, Alertmanager, Buzz, or
   a generic remote trigger), **When** an incident opens from that trigger, **Then** the incident's
   classification is honestly recorded as unclassified — never a guessed default.
4. **Given** an incident hand-declared by a human with no triggering alert at all, **When** it
   opens, **Then** its classification is unclassified (there is no signal to classify from), exactly
   mirroring how the incident's alert-source field already stays unset for such incidents.
5. **Given** the classification mapping table, **When** a future trigger source that is inherently a
   security signal (e.g. an EDR/XDR or identity-security vendor, added by a later feature) is
   registered as a valid trigger source, **Then** adding its classification requires exactly one new
   entry in the mapping table and no change anywhere else.

---

### User Story 2 - A responder sees the classification at a glance, and can confirm or correct it in one action (Priority: P1)

A responder scanning the war room or the incident list can immediately tell whether an incident is
security-flavored or infra/app-flavored via a visible badge, without opening a details panel. If the
badge is showing an unconfirmed auto-suggestion, that is visually obvious — it is never presented as
though a human already decided it. The responder can confirm the suggestion (accept it as-is) or
override it to a different category in one action, and doing so is itself recorded on the incident's
timeline: who changed it, when, and from what to what.

**Why this priority**: This is the other half of the epic's stated scope (issue #643) and is what
makes the classification "genuinely useful at a glance, not just a hidden field" — matching this
codebase's standing "agents propose, humans decide" posture applied to classification. Without it,
User Story 1's data exists but is invisible to the people who need it.

**Independent Test**: Open an incident with an auto-suggested category, confirm the war-room header
and the incident list both show a visually distinct badge for it, distinguish the "suggested, not yet
confirmed" state from a confirmed one, then exercise the override control and confirm the badge
updates and the change is visible on the timeline with actor/timestamp/before/after.

**Acceptance Scenarios**:

1. **Given** an incident with an auto-suggested, unconfirmed category, **When** a responder views
   the war room or the incident list, **Then** a badge showing a human-readable label for that
   category is visible in the same place severity/status already render, with a visual treatment
   that marks it as a suggestion pending confirmation (never indistinguishable from a
   human-confirmed classification).
2. **Given** that same incident, **When** the responder takes the one available override action and
   either accepts the suggestion as-is or picks a different category, **Then** the incident's
   category updates immediately, the badge changes to a "confirmed" visual treatment, and a new
   timeline event records who made the change, when, and the previous and new category values.
3. **Given** an unclassified incident (no mapped source, or hand-declared), **When** a responder
   views it, **Then** the badge honestly reads as unclassified rather than defaulting to any of the
   three named categories, and the responder can still classify it via the same override control.
4. **Given** a category value the currently-running UI does not yet recognize (e.g. a category added
   by a later feature release running against this UI's cached build), **When** a responder views
   the badge, **Then** it degrades to a readable fallback rather than crashing or showing a blank
   badge.

### Edge Cases

- A trigger source string arrives on an event that the fold does not recognize (e.g. a future
  provider added elsewhere in the stack lands on the timeline before this feature's mapping table is
  updated for it): the incident is unclassified, never crashes and never guesses.
- Two responders act on the override control concurrently (a stale expected-sequence number): the
  second attempt is rejected and retried once against the fresh state, consistent with how the
  existing resolve/severity human-action controls already handle this race.
- An incident that was opened, classified, and later has its category overridden multiple times:
  every override is its own timeline event; the current classification is always the most recent one
  folded, and the full history remains inspectable on the timeline (event-sourcing, not overwrite).
- An incident opened before this feature shipped: it has no classification event on its timeline and
  reads as unclassified going forward. This feature does not retroactively classify existing
  incidents (explicitly out of scope, matching the epic).
- A trigger source is registered but structurally ambiguous (e.g. a generic alert relay that could
  carry either an infra alert or a security alert depending on what's behind it, such as PagerDuty,
  Opsgenie, Alertmanager, GitHub, Buzz, or a generic remote trigger): it is deliberately left
  unclassified rather than assigned a guessed category, because the relay itself carries no reliable
  signal about the alert's true nature.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST support classifying an incident into one of a small set of named
  categories representing broad incident "color" — starting with `security`, `infra`, and `app` —
  designed so a later feature can introduce an additional category value without changing the shape
  of the field itself.
- **FR-002**: When an incident opens from a triggering alert, the system MUST auto-suggest a
  category derived from the alert's originating source, using an explicit, single, checked-in
  mapping from source to category.
- **FR-003**: The category mapping MUST be structured so that adding a classification for a newly
  registered trigger source requires changing only the mapping itself, not any other part of the
  system that reads or displays an incident's category.
- **FR-004**: When an incident's triggering source has no entry in the mapping (including every
  trigger source registered as of this feature, and any hand-declared incident with no triggering
  source at all), the system MUST record the incident as unclassified rather than assigning any of
  the named categories as a default.
- **FR-005**: The auto-suggested category MUST be recorded as a distinct, auditable event on the
  incident's timeline, separate from any later human confirmation or override of it.
- **FR-006**: The system MUST let a human responder, in one action, either confirm an auto-suggested
  category as-is or change it to a different category (including changing an unclassified incident
  into a classified one, and changing between any two named categories).
- **FR-007**: Every human confirmation or override of an incident's category MUST be recorded as its
  own auditable timeline event capturing who made the change, when, and the category value before
  and after the change.
- **FR-008**: The system MUST distinguish, in its stored state, between "a category has only been
  auto-suggested and not yet reviewed by a human" and "a human has confirmed or set this category" —
  this distinction MUST be readable by anything that reads the incident's current state, not only by
  the UI that renders it.
- **FR-009**: The war-room view and any incident list MUST display an incident's current
  classification as a visible badge, in the same location existing severity/status indicators already
  render, using a human-readable label — never a raw internal category value.
- **FR-010**: The classification badge MUST be visually distinguishable between an unconfirmed
  auto-suggestion, a human-confirmed classification, and the unclassified state — a responder must be
  able to tell which of the three they're looking at without opening any further detail.
- **FR-011**: The override control described in FR-006 MUST be reachable directly from wherever the
  classification badge is shown, requiring no separate settings screen or navigation away from the
  incident.
- **FR-012**: The system MUST NOT retroactively classify incidents that existed before this feature
  ships; such incidents simply have no classification event and read as unclassified until a human
  classifies them (via the same override control) or a new triggering event supplies one going
  forward.
- **FR-013**: An incident's current classification and whether it has been human-confirmed MUST be
  exposed through the same general-purpose incident-state read surface that already exposes its
  status, severity, and title — not a special-purpose endpoint or a mechanism only the classification
  UI itself can reach — so that other features can read it without depending on this feature's UI
  code.
- **FR-014**: The classification mapping (source → category) MUST itself be reachable by other parts
  of the system (not only the code path that opens an incident), so a later feature that needs to
  reason about "what category would this source suggest" does not have to re-derive or duplicate the
  mapping.
- **FR-015**: Confirming or overriding an incident's category MUST require the same authenticated,
  human-session standing already required for this codebase's other human-only incident actions
  (e.g. changing status or severity) — no new or stricter permission model introduced solely for
  classification.

### Key Entities

- **Incident classification (`category`)**: A read-model attribute of an incident, alongside its
  existing status/severity/title, taking one of a small extensible set of named values (`security`,
  `infra`, `app`) or being unset (unclassified). Carries a companion "confirmed" flag distinguishing
  an unreviewed auto-suggestion from a human-decided value.
- **Classification suggestion event**: A system-originated timeline record capturing that an incident
  was auto-suggested to belong to a given category at open time, and what that category was.
- **Classification decision event**: A human-originated timeline record capturing that a responder
  confirmed or changed an incident's category, including the category's value immediately before and
  after the change.
- **Source-to-category mapping**: A checked-in table associating each known triggering-alert source
  with the category it inherently suggests (or no entry, meaning that source suggests nothing
  reliable).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of incidents opened from a triggering source with a mapped category carry an
  auto-suggested classification at the moment they appear in the incident list — no incident from a
  mapped source is ever left showing no classification signal at all.
- **SC-002**: 100% of incidents from an unmapped source, or hand-declared with no triggering source,
  display honestly as unclassified — never a guessed category.
- **SC-003**: A responder can go from seeing an unconfirmed suggested classification to a confirmed
  (or corrected) one in a single interaction, with no intermediate screen.
- **SC-004**: Every classification suggestion and every human confirmation/override is independently
  visible on the incident's timeline after the fact, with full attribution (who/when/before/after for
  overrides), matching the audit standard already met by this codebase's other event-sourced incident
  fields.
- **SC-005**: Adding classification support for a newly-registered trigger source (once one exists)
  requires touching exactly one file — the mapping table — with no other code change required for the
  new source's incidents to classify correctly going forward.
- **SC-006**: A future feature that needs to read an incident's classification, or needs to know what
  category a given trigger source maps to, can do so entirely through this feature's documented read
  surface, without inspecting this feature's internal implementation.

## Assumptions

- The three starting category values (`security`, `infra`, `app`) match the epic's own stated scope;
  the shape (an open, checked-in list rather than a fixed two-value boolean) is deliberately chosen so
  a later value can be added without a breaking change, per the epic's explicit design constraint.
- No trigger source registered in the system today is treated as inherently security-flavored, because
  no security-signal vendor integration has shipped yet (that arrives via a separate, later epic).
  The mapping mechanism is built to be ready for that, but today it produces zero `security`
  suggestions from real traffic — this is expected, not a defect.
- Among sources registered today, an application-error-tracking source is treated as `app`, and the
  general infra/platform observability sources are treated as `infra`; every alert-relay or internal
  source (PagerDuty, Opsgenie, GitHub, Alertmanager, a chat-platform trigger, a generic remote
  trigger, a hand-declared incident, or an incident declared from a local CLI investigation) is left
  unclassified because the relay/internal mechanism itself carries no reliable signal about the
  underlying alert's true nature — only the original vendor would know that, and today's system does
  not see past the relay to it. This assignment is a judgment call, corrected trivially later by
  editing the mapping table, and does not block anything else in this feature.
- Confirming a suggested category exactly as suggested and overriding it to a different value are the
  same underlying human action/event — a responder does not need two different controls for "yes,
  that's right" versus "no, it's actually X."
- **There is no action that reverts a classified incident back to unclassified** (S2, senior design
  review). The override control's payload always carries one of the named categories — never
  `null` — so a human can confirm, override to a different named category, or classify a
  previously-unclassified incident, but never undo a classification back to "no category." This is
  a deliberate scope call, not an oversight: neither #642/#643's acceptance criteria nor either
  sibling epic (#640 routing, #641 Cortex XDR) describes a revert scenario. A future feature that
  needs one would add a new capability, not widen `category.changed`'s existing payload to accept
  `null`.
- This feature does not change who receives a page or how any alert is routed (that is epic #640's
  scope) and does not add any new vendor integration (that is epic #641's scope) — it only defines
  and surfaces the classification field itself.
- Existing, already-open or already-closed incidents are not retroactively classified; this matches
  the epic's explicit "out of scope" note and is standard practice for this codebase's event-sourced
  fields introduced after the fact.
