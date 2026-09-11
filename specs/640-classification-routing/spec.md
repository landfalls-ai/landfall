# Feature Specification: Classification-aware on-call routing

**Feature Branch**: `640-classification-routing`
**Created**: 2026-09-11
**Status**: Draft
**Input**: User description: GitHub epic [#640](https://github.com/landfalls-ai/landfall/issues/640), sub-issues [#644](https://github.com/landfalls-ai/landfall/issues/644) and [#645](https://github.com/landfalls-ai/landfall/issues/645).

**Foundational dependency**: this epic builds directly on #639 (incident classification), now merged
to `dev` (PR #2203). The shipped, final read contract — verified against current `dev` code, not any
spec document — is: an incident carries `category: string | null` (an open, non-enum string; a new
category value never needs a migration) and `categoryConfirmed: boolean`, which is **always** `false`
when `category` is `null` and becomes `true` only once a human has confirmed or overridden an
auto-suggestion. Both fields are exposed through the same general-purpose incident-state read surface
that already exposes status/severity/title.

## Clarifications

### Session 2026-09-11

Resolved non-interactively from the codebase and the epic/story text (no live user available for
Q&A on this pass); each answer below is a considered default with its reasoning recorded so a
reviewer can challenge it if wrong. None of these rose to the level of a genuine business-judgment
fork requiring `needs-human` escalation — each had a codebase precedent or an explicit story
constraint settling it.

- **Q: Does classification-aware routing act on an incident's category the moment it is
  auto-suggested, or does it wait for a human to confirm it?** → **A: It acts only on a
  human-confirmed category (`categoryConfirmed === true`); an incident whose category is only an
  unreviewed auto-suggestion is treated exactly like an unclassified incident and routes through
  today's existing default chain.** This is a genuine speed-vs-certainty tradeoff (paging the right
  specialized team fast vs. acting on a guess nobody has checked), and it is resolved this way for
  three compounding reasons, not one:
  1. **The shipped #639 contract is explicit about why `categoryConfirmed` exists at all**: its own
     spec repeats, across every clarification, that a suggestion "is never authoritative until a
     human confirms or overrides it." A field engineered specifically to let a consumer distinguish
     "guessed" from "decided" is a strong signal that a *consequential, unattended* action —
     autonomously targeting a different real team's pagers — is exactly the class of consumer that
     distinction was built for.
  2. **This specific caller already carries the highest autonomy level in the codebase.** Every other
     paging path in this system drafts a message and waits for a per-message human click
     (feature 009's comms gate). The escalation sweep (`EscalationSweepService`) is the one path that
     is allowed to draft *and send* without a per-message click, because an admin has separately
     granted a standing pre-approval for it (`EscalationApprovalService`). Layering "also act on an
     unreviewed guess" on top of "already skips the per-message approval click" would stack two
     unconfirmed things directly under the one send path in this codebase that already has the least
     human oversight — the wrong place to spend that budget.
  3. **The speed cost of waiting for confirmation is smaller than it first looks, because chain
     resolution is re-evaluated on every sweep tick, not decided once.** `buildEscalationChain` is
     called fresh from the incident's current category on every tick (every 60 seconds), never cached
     from incident-open time. An unconfirmed category still results in a real page going out
     immediately via the existing default chain — nobody is left unpaged while waiting — and the
     instant *anyone* confirms the category (a one-click action, per #639 User Story 2), the very
     next sweep tick picks up the category-specific policy for whichever escalation level fires next.
     The "fast, unverified" and "slower, verified" options are not mutually exclusive on the
     timeline the sweep actually runs on.
- **Q: Where does an admin configure a category → escalation-policy mapping — a new settings
  surface, or the existing PagerDuty integration config?** → **A: The existing per-org PagerDuty
  integration configuration surface — the same place the current single default escalation-policy
  reference is configured today.** Story #644 states this as an explicit design constraint
  ("Extends the **existing** per-org PagerDuty integration config… additively"), not a new admin
  settings page; introducing a second, parallel place to configure escalation policy targets would
  be exactly the kind of "second, disconnected" surface this codebase's own precedent (#639's User
  Story 2 clarification, and the general integration-config pattern from feature 041) warns against.
- **Q: What happens for a category with no policy configured, or for an org that never configures
  any category-specific policy at all?** → **A: Fall back to today's existing default-policy /
  org-fallback chain, unchanged — the system must never end up with nothing to page against.** Both
  #640 (epic) and #645 (story) state this explicitly as a hard constraint, and it matches this
  codebase's own standing posture toward escalation resolution (`buildEscalationChain`'s file header:
  "running off the end of the chain is a RESULT, not a return of nothing" — the equivalent posture
  applied one level up, to policy *selection* rather than *level* selection).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An org configures a distinct escalation policy for a category of incident (Priority: P1)

An org admin who already has PagerDuty connected, and who already relies on a single default
escalation policy for every incident, wants security-classified incidents to reach the security
team's own on-call chain instead. From the same place they already configured their default policy,
they add a mapping from the `security` category to a different, specific escalation policy. Every
other category — and every incident at an org that never sets this up — keeps behaving exactly as it
does today.

**Why this priority**: Without a way to configure a *different* policy per category, there is nothing
for the routing story (User Story 2) to select between — this is the foundation the rest of the epic
depends on, and it is safe to ship alone (an org that configures nothing sees no behavior change at
all).

**Independent Test**: As an org admin with PagerDuty connected, add a category-specific policy
mapping through the integration configuration surface, save it, and confirm (a) the org's existing
default-policy configuration and behavior are completely unaffected, and (b) the new mapping is
persisted and readable back.

**Acceptance Scenarios**:

1. **Given** an org with PagerDuty connected and an existing default escalation policy configured,
   **When** an admin adds a mapping from a specific category value to a different, valid escalation
   policy, **Then** the mapping is saved alongside (not instead of) the existing default, and reading
   the org's configuration back shows both.
2. **Given** an admin entering a policy reference for a category mapping, **When** they submit a
   reference that does not resolve to a real, currently-accessible escalation policy in the
   connected PagerDuty account, **Then** the save is rejected with a clear reason, exactly matching
   how the existing default-policy reference is already validated.
3. **Given** an org that never configures any category-specific mapping, **When** any incident of
   any category is escalated, **Then** its behavior is byte-for-byte identical to today's
   single-default-chain behavior — this org observes no change at all.
4. **Given** an org with a category-specific mapping already configured, **When** an admin removes
   it, **Then** incidents of that category revert to the org's default chain, same as if the mapping
   had never existed.

---

### User Story 2 - A security-classified incident's escalation pages the security team (Priority: P1)

An incident has been confirmed (by a human, per the Clarifications above) as `security`-classified.
Its initial page has gone unanswered long enough that the system's existing "notice silence"
escalation behavior kicks in. Instead of escalating along the org's generic default chain, it
escalates along the security-specific policy the org configured in User Story 1 — and the page a
responder receives visibly says which team's policy it targeted and why, so nobody approving or
receiving it has to guess.

**Why this priority**: This is the payoff of the epic — the right specialists actually get reached
automatically, instead of a security incident quietly paging whoever the generic chain happens to
name. It has no value without User Story 1 (there would be nothing configured to route to), which is
why both are P1: the epic delivers nothing to a user until both ship together.

**Independent Test**: With a category-specific mapping configured (User Story 1) and a valid standing
escalation approval already granted, force a paging round to go unanswered on an incident confirmed
as that category, and confirm the resulting escalation page targets the mapped policy's responders
rather than the default chain's, and states the category and policy it targeted.

**Acceptance Scenarios**:

1. **Given** an incident whose category is human-confirmed as `security`, a security-specific policy
   is configured for that org, and a paging round has gone unanswered past the configured timeout,
   **When** the next escalation level is resolved, **Then** it resolves against the security-specific
   policy's levels and responders, not the org's default chain.
2. **Given** an incident whose category is unconfirmed (only auto-suggested), unset, or set to a
   category with no configured mapping, **When** the same escalation trigger fires, **Then**
   resolution falls back to exactly today's default-policy/org-fallback behavior, and a page still
   goes out — the incident is never left with nobody to escalate to.
3. **Given** an escalation page resolved against a category-specific policy, **When** the page is
   drafted, **Then** its content visibly states which policy/team it targeted and the classification
   reason, so a human reading it (whether approving it per-message, or reviewing it after a standing
   approval sent it) is never left guessing why that team was chosen.
4. **Given** an incident that starts unconfirmed and escalates once along the default chain, and is
   then confirmed as a classified category with a mapped policy before the next escalation level's
   timeout elapses, **When** that next level is resolved, **Then** it resolves against the
   newly-mapped policy — routing re-evaluates on every escalation attempt, not only once at incident
   open.
5. **Given** an incident whose escalation resolves against a category-specific policy, **When** that
   page is sent, **Then** it still passes through exactly the same approval step (per-message comms
   approval, or the pre-granted standing approval for the sweep-driven path) that every escalation
   page already requires today — no page is ever sent, by this feature, without that existing gate.

### Edge Cases

- An incident's category is confirmed as a value with no configured policy mapping at that org: this
  is treated identically to "no category at all" — the default chain is used, and this is not an
  error condition worth surfacing distinctly.
- An org configures a category-specific policy that used to resolve but has since been deleted or
  become inaccessible in PagerDuty (e.g. the API token's permissions changed): resolving it fails
  exactly the way a broken default-policy reference already fails today, and escalation resolution
  falls back consistently with how an unusable default policy already falls back to the org-fallback
  list today — it does not invent a new, silently-different failure behavior for the category case.
- Two categories are configured to point at the very same escalation policy: this is valid and not
  flagged as a conflict — nothing in this feature requires policies to be distinct across categories.
- An incident's category is changed (re-classified) by a human partway through an active,
  already-escalating paging round: the next escalation attempt reads the incident's category fresh,
  so a re-classification can change which policy the *next* unanswered level pages against, while
  never retroactively changing who was already paged for levels already attempted. **A
  re-classification mid-round that switches which policy resolves MUST restart level-numbering at
  level 1 of the newly-selected policy** — it must never read the new policy's level 1 as "already
  attempted" merely because the old policy's level 1 (a different chain, coincidentally numbered
  the same) was already paged (senior design review M1; see plan.md/research.md R0 for the
  chain-identity fix that guarantees this).
- Two different category values are configured with different letter-casing of the same intended
  category (e.g. `security` vs `Security`): matching is case-sensitive, exactly as `Incident.
  category` itself is stored and compared (#639 never normalizes case) — this feature does not add
  normalization #639 doesn't have, so a mismatched-case mapping simply never applies and the
  category falls back to "no mapping configured" (FR-007).
- An org has never connected PagerDuty at all (org-fallback only): category-specific mapping has
  nothing to attach to, since it is expressed as a mapping onto PagerDuty escalation policies —
  every incident at such an org continues to use the org-fallback list regardless of category,
  which is the existing behavior, unchanged.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST let an org that has connected an on-call provider configure a mapping
  from an incident category value to a specific escalation policy belonging to that provider, in
  addition to (never instead of) the org's existing single default escalation policy.
- **FR-002**: Configuring a category-specific policy mapping MUST be additive and backward
  compatible by construction: an org that configures no category-specific mapping at all MUST
  observe no change whatsoever to its current escalation behavior for any incident, classified or
  not.
- **FR-003**: A category-specific policy reference MUST be validated, at the time it is configured,
  against the same real, resolvable-policy check already applied to the org's existing default
  policy reference — a value that does not resolve to a real, currently-accessible policy MUST be
  rejected rather than silently stored.
- **FR-004**: An admin MUST be able to configure, view, and remove a category-specific mapping from
  the same configuration surface where the org's existing on-call provider connection and default
  policy are already configured — not a new, separate configuration surface.
- **FR-005**: When an incident's escalation chain is resolved, the system MUST select which policy to
  resolve based on the incident's current category, using the category-specific mapping from FR-001
  when one exists for that category, before delegating to the existing, unchanged chain-resolution
  logic.
- **FR-006**: The system MUST treat an incident's category as eligible for category-specific routing
  only once a human has confirmed it (i.e. only when the incident's read state reports the category
  as confirmed) — an unreviewed, auto-suggested-only category MUST be treated identically to an
  unclassified incident for routing purposes.
- **FR-007**: An incident with no category, an unconfirmed category, or a confirmed category with no
  configured policy mapping MUST resolve its escalation chain exactly as it does today (the org's
  default policy, or the org-fallback list) — the system MUST NOT fail to page, or page nobody, as a
  result of anything this feature adds.
- **FR-008**: Escalation-chain resolution MUST re-evaluate the incident's current category and
  configured mappings on every occasion it resolves a next escalation step, not only once (e.g. at
  incident-open time) — so a category confirmed or changed after escalation has already begun can
  still affect which policy the next, not-yet-attempted escalation level targets.
- **FR-009**: An escalation page resolved against a category-specific policy MUST visibly state, in
  its content, which policy/team it targeted and the classification that led to that selection — a
  human reviewing or approving the page must not have to look anywhere else to understand why that
  team was chosen.
- **FR-010**: This feature MUST NOT change whether or how a human approves an escalation page before
  it sends. Every escalation page this feature's routing affects MUST still pass through exactly the
  same approval mechanism already required today (the per-message comms approval, or a pre-granted
  standing approval for the automated "notice silence" escalation path) — this feature changes only
  which policy a page targets.
- **FR-011**: The existing, pure chain-resolution logic that decides how a chosen policy's levels are
  walked MUST NOT be changed by this feature beyond accepting a category-selected policy as one of
  its inputs — this feature changes what is fed into that resolution, never the resolution behavior
  itself.
- **FR-012**: This feature MUST NOT change the resolution behavior of the initial/current-on-call
  page that pages whoever is presently on-call when an incident first opens — that path pages the
  live on-call roster, not a resolved escalation-policy chain, and is out of this feature's scope.
  **Reconciliation (senior design review S6)**: the epic's own motivation text ("so the right
  people get paged without anyone having to manually look up and supply a policy ID") reads as if
  it covers the very first page too. It does not: this feature's shipped outcome only routes
  escalation levels 2+ (once an initial, generic page has already gone unanswered) by category. A
  future feature routing the FIRST page by category would need to wire category-awareness into
  `OnCallService.pageResponders`'s own resolution path — distinct, not-yet-scoped work.
- **FR-013**: The existing PagerDuty docs-site setup guide (`apps/docs/src/pages/integrations/
  PagerDuty.tsx`) MUST gain a short section documenting the new `categoryEscalationPolicies`
  config field — its format, and that an org with no entry for a category keeps today's default-
  chain behavior for it. (Senior design review S5: not a new Integration Definition of Done gate —
  research.md R7 — but this FR gives the docs update a task to trace to.)

### Key Entities

- **Category-to-policy mapping**: Per-org configuration associating an incident category value with
  a specific escalation policy belonging to the org's connected on-call provider. Stored alongside,
  and never replacing, the org's existing single default policy reference. Absence of an entry for a
  given category is a valid, expected state, not an error.
- **Category-aware chain selection**: The caller-side decision, made immediately before the existing
  chain-resolution logic runs, of which policy (category-mapped, or the existing default) to hand
  that logic as input — re-derived fresh every time an escalation step is resolved.
- **Routed escalation page**: An escalation-level page whose content additionally states which
  policy/team it targeted and the classification reason for that choice, on top of everything an
  escalation page already contains today.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org can configure a distinct escalation policy for at least one incident category
  without making any change to, or observing any change in, its existing default-chain behavior for
  every other incident.
- **SC-002**: 100% of escalation attempts on an incident with a human-confirmed category that has a
  configured policy mapping resolve against that mapped policy's levels and responders, not the
  org's default chain.
- **SC-003**: 100% of escalation attempts on an incident with no category, an unconfirmed category,
  or a category with no configured mapping resolve exactly as they do today — zero incidents are
  ever left with no chain to escalate against as a result of this feature.
- **SC-004**: 100% of escalation pages resolved against a category-specific policy state, in their
  own content, which policy/team was targeted and why — a human never has to consult a separate
  source to understand the routing decision behind a page they are approving or receiving.
- **SC-005**: A human confirming or changing an incident's category while an unanswered escalation is
  already in progress can change which policy the next escalation level targets, without needing to
  wait for the incident to reopen or restart its escalation from the beginning.
- **SC-006**: Zero existing escalation-approval mechanics (who must approve, when, and how a standing
  approval is invalidated) change as an observable side effect of this feature shipping.

## Assumptions

- Category-specific routing is expressed as a mapping onto the on-call provider's own escalation
  policies (today, PagerDuty) — an org with only an org-fallback responder list configured (no
  on-call provider connected) has no policy to map a category onto, and every incident at such an
  org continues to use the org-fallback list regardless of category. This mirrors exactly how the
  existing single default policy already only applies when a provider is connected.
- The category values available to map against are whatever the classification feature (#639)
  currently defines (`security`, `infra`, `app`) plus any later addition — this feature does not
  itself define or constrain the set of valid category values; it only lets an admin attach a policy
  to any value the classification feature produces, including ones not yet invented.
- "The caller of `buildEscalationChain`" in scope for this feature is specifically the automated
  "notice silence" escalation sweep (`EscalationSweepService`) — the only real caller of that
  function in the current codebase. If a future feature adds another caller of `buildEscalationChain`
  (there is none today), wiring category-aware selection into it is that future feature's own
  responsibility, not retroactively in scope here.
- An org may configure a category-specific mapping whose policy resolves to zero usable levels (e.g.
  a policy PagerDuty reports as existing but with everyone removed from it) — this is treated the
  same way an unusable default policy is already treated today: not a usable chain, falling through
  to the org-fallback list, consistent with `buildEscalationChain`'s own existing "configured but
  resolves to nobody is not a chain" rule.
- This feature does not add, remove, or change any incident category value, any classification UI,
  or any classification auto-suggestion logic — all of that is #639's shipped scope, consumed here
  read-only.
- This feature does not change the approval-gate mechanism itself (per-message comms approval or the
  standing escalation approval) in any way — both are reused entirely as-is, per the epic's explicit
  "out of scope" note.
- Nothing in this codebase currently auto-suggests `category: 'security'` (or any other value) for
  any signal — `TRIGGER_SOURCE_CATEGORY_MAP` has no security-mapped source today; that is each
  individual security-vendor epic's own future job. Combined with FR-006's `categoryConfirmed`
  gate, User Story 2's flagship scenario requires a HUMAN to manually classify (or confirm an
  auto-suggestion for) the incident before an unanswered escalation fires — always, today, for
  every org — not an automatic consequence of a signal arriving (senior design review S7).
- A malformed `categoryEscalationPolicies` entry is handled differently at save time than at read
  time, intentionally: save-time validation is strict (a malformed entry, or one that doesn't
  resolve to a real policy, is rejected — FR-003) while the read used on every escalation-sweep
  tick is lenient (an unparseable stored value degrades to an empty mapping rather than throwing,
  so a sweep never crashes for an entire tenant over one bad stored value). These are different
  moments with different failure budgets, not an inconsistency (senior design review nit).
