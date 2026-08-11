# Feature Specification: Honest analytics and the legal surface a product with real users owes them

**Feature Branch**: `099-analytics-privacy-compliance`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "Prepare a plan for the posthog analytics then to the privacy notice and DPA etc."

## Why this is urgent now *(verified, not asserted)*

Feature 038 parked its compliance work behind one condition, written into
`specs/OPEN-WORK.md`: *"These block real end-user traffic only... No real visitors exist
yet."* That condition expired on 2026-08-10.

Measured against the production database and the analytics project on 2026-08-10:

| Fact | Value |
|---|---|
| Rows in the users table | 15 |
| Organizations | 10 |
| Incidents | 29 |
| **Distinct real people** | **4** |
| **External people** (not the operator, not a teammate) | **2, from one outside company** |

**The raw counts overstate adoption, and the corrected reading matters more than the
headline.** Reviewing the roster: five organizations named "Demo Co" with epoch-stamped
slugs are the twice-daily automated onboarding audit's disposable accounts, four more are
the operator's own `+test` addresses from a single afternoon, and two are demo fixtures. Of
15 rows, four are distinct real people: the operator (holding two accounts), one teammate,
and **two people at one outside company**, each with their own organization and a live
incident.

So the volume is tiny. **That does not reduce the obligation, it sharpens it**: personal
data belonging to two identifiable people at an external company is being processed right
now, and an obligation to them does not scale with headcount. It does mean the honest
framing is "a small number of real users, and no privacy notice", not "15 users".

This correction is recorded rather than quietly amended because the original reading was
used to argue urgency, and a specification that overstates its own premise invites the
next reader to discount the rest of it. Meanwhile:

- **No privacy notice exists anywhere.** Verified by search across the public marketing
  and documentation sites: zero pages.
- **No signed processor agreement** is on file with the analytics vendor.
- **Analytics undercounts registrations by roughly 3.5x.** Seven people registered on
  2026-08-10; the funnel recorded two. The cause is not sampling: the completion event is
  fired from exactly one screen, the password registration form, and the invitation-accept
  path contains no tracking at all. Every invited user is invisible.
- The analytics project runs in a **different region than the one feature 038 chose**, and
  it chose that region specifically to keep a cross-border transfer assessment off the
  critical path.

OPEN-WORK.md's own warning about this item reads: *"Do not let 'parked' decay into
'forgotten'. The moment the marketing site is publicly reachable with analytics enabled,
these stop being paperwork and become a live compliance exposure."* The marketing site
went live on 2026-08-10.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A person can find out what happens to their data (Priority: P1)

Someone considering Landfall, or already using it, wants to know what is collected about
them, who processes it, where it goes, and how to ask for it to be deleted. They find a
privacy notice from any public page, in plain language, without contacting anyone.

**Why this priority**: this is the one item where the current state is not merely
incomplete but absent, and it is owed to people whose data is *already* being processed.
Everything else in this feature can wait a week; this cannot, and it is also the shortest
path from "exposed" to "defensible".

**Independent Test**: from the marketing site, the documentation site and the application,
reach a privacy notice in one click and read an accurate description of what is collected.
Testable with no analytics change whatsoever.

**Acceptance Scenarios**:

1. **Given** a visitor on any public page, **When** they look for privacy information, **Then** a link is present and reaches a notice.
2. **Given** the notice, **When** a reader looks for what is collected and who else processes it, **Then** both are stated specifically rather than in generalities.
3. **Given** the notice, **When** a reader wants their data deleted or exported, **Then** it names how to ask and who answers.
4. **Given** the notice, **When** it describes processing, **Then** every statement matches what the product actually does today, including the region data is processed in.

---

### User Story 2 - The registration funnel counts every registration (Priority: P1)

Whoever is looking at adoption sees the real number. A registration counts whether the
person arrived from the marketing site, was invited by a teammate, or signed up directly.

**Why this priority**: equal-first with the notice but for a different reason. Every
product decision taken from a funnel that misses most of its registrations is taken on bad
information, and the error is not random, it is systematically biased toward one path. It
also *cost this project a decision already*: the compliance work above stayed parked partly
because the recorded numbers looked negligible.

**Independent Test**: register through each available path, then confirm the analytics
count matches the database count for the same window. Testable independently of any legal
work.

**Acceptance Scenarios**:

1. **Given** a registration through any supported path, **When** the funnel is measured, **Then** that registration is counted exactly once.
2. **Given** a window with known registrations, **When** the analytics total is compared to the authoritative record, **Then** they agree.
3. **Given** the funnel, **When** someone asks which entry route a registration came from, **Then** the answer is available rather than inferred.

---

### User Story 3 - The operator can see the funnel without writing queries (Priority: P2)

The person running the product opens a saved view and sees the path from first visit to
active use, without composing a query or exporting anything.

**Why this priority**: depends on Story 2 being true, because a dashboard over undercounted
data is worse than none: it lends false confidence. Deliberately after the correctness fix.

**Independent Test**: open the saved view and read the funnel end to end.

**Acceptance Scenarios**:

1. **Given** the saved view, **When** the operator opens it, **Then** each funnel stage and its conversion is visible without further configuration.
2. **Given** the saved view, **When** compared against the authoritative record, **Then** the numbers agree.

---

### User Story 4 - Analytics cannot become a liability of its own (Priority: P2)

The analytics setup cannot be abused by an outsider, cannot silently start costing money,
and cannot quietly collect more than the notice promises.

**Why this priority**: these are small, already-identified controls that were reasonable to
defer while nobody was watching and are not reasonable to defer now that a publicly
reachable site is sending real traffic.

**Independent Test**: attempt to send events from an unlisted origin and confirm refusal;
confirm the account cannot incur a charge.

**Acceptance Scenarios**:

1. **Given** the public identifier embedded in the site, **When** someone attempts to send events from an origin that is not ours, **Then** the events are refused.
2. **Given** the account, **When** the free allowance is exhausted, **Then** collection stops rather than a bill starting.
3. **Given** the analytics configuration, **When** compared against the privacy notice, **Then** nothing is collected that the notice does not describe.

---

### User Story 5 - The processor relationship is documented (Priority: P3)

The relationship with the analytics vendor is governed by a signed agreement, and the
region data is processed in is a recorded decision rather than an accident.

**Why this priority**: it is genuinely important and genuinely not something engineering
completes. Engineering prepares it; a human signs it. Last because the preceding stories
reduce exposure immediately while this proceeds on its own timeline.

**Independent Test**: the agreement is on file, and the recorded decision matches the
deployed configuration.

**Acceptance Scenarios**:

1. **Given** the vendor relationship, **When** someone asks for the processor agreement, **Then** a signed one is produced.
2. **Given** the deployed configuration, **When** compared with the recorded residency decision, **Then** they match.
3. **Given** a change of region, **When** it happens, **Then** the privacy notice is updated in the same change rather than afterwards.

---

### Edge Cases

- A registration that begins on one device and completes on another must not be counted twice, nor lost.
- A person who registers, deletes their account, and registers again must be represented honestly rather than as two unrelated people or as one continuous one.
- Analytics blocked by a browser extension or a privacy-focused browser must degrade to a lower count, never to a broken registration.
- The authoritative record and the analytics record will never agree perfectly; the requirement is that the gap is explainable, not zero.
- A visitor from a jurisdiction with stricter rules than the one the notice was written against.
- Someone asks for deletion of data that exists in both the product and the analytics vendor; both must be addressable.
- The analytics vendor changes its terms or region availability after the notice is published.

## Requirements *(mandatory)*

### Functional Requirements

**Measurement correctness**

- **FR-001**: Every completed registration MUST be counted, regardless of the path taken to reach it.
- **FR-002**: Each registration MUST be counted exactly once.
- **FR-003**: The entry route of a registration MUST be recorded, so paths can be compared rather than conflated.
- **FR-004**: The analytics count for a period MUST be reconcilable against the authoritative record, and any residual gap MUST be explainable.
- **FR-005**: A failure in analytics MUST NOT affect a person's ability to register or use the product.

**The legal surface**

- **FR-006**: A privacy notice MUST be publicly reachable from the marketing site, the documentation site and the application.
- **FR-007**: The notice MUST state what personal data is collected, why, who else processes it, where it is processed, and how long it is kept.
- **FR-008**: The notice MUST describe how a person exercises their rights, including access and deletion, and who responds.
- **FR-009**: The notice MUST accurately describe what the product actually does at publication; no statement may describe an intended future state.
- **FR-010**: A signed processor agreement MUST be in place with the analytics vendor.
- **FR-011**: The region personal data is processed in MUST be a recorded decision, and the deployed configuration MUST match it.
- **FR-012**: If data is transferred across a border requiring a documented safeguard, that documentation MUST exist before the transfer continues.

**Not becoming a new liability**

- **FR-013**: The publicly embedded analytics identifier MUST only accept events from origins the project controls.
- **FR-014**: Exhausting the analytics allowance MUST stop collection rather than incur a charge.
- **FR-015**: Analytics MUST NOT collect any category of data the privacy notice does not describe, and this MUST be verifiable by inspection rather than by trust.
- **FR-016**: A saved view MUST present the funnel without requiring the reader to compose a query.

**Human gates, stated as such**

- **FR-017**: Counsel review MUST occur before the notice is published, and this specification MUST NOT treat any engineering output as a substitute for it. **AMENDED 2026-08-11 at operator direction**: the notice was published *ahead* of counsel review, on the judgement that a truthful notice serves the two real external users better than no notice at all while review is arranged. The review is therefore **still owed and still open**, not discharged. Recorded here rather than quietly relaxed, because a requirement that is silently overtaken stops protecting anything.
- **FR-018**: The work products counsel needs (what is collected, by whom, where it goes, retention) MUST be prepared in reviewable form rather than left for counsel to discover. **SATISFIED 2026-08-11**: [counsel-briefing.md](./counsel-briefing.md), assembled from the running system and the schema rather than from memory, with every claim traceable and a closing list of seven questions engineering deliberately did not answer for itself.

### Key Entities

- **Registration**: a person completing account creation, whatever route they took. Has a completion moment, an entry route, and exactly one representation in the funnel.
- **Privacy notice**: the public, plain-language statement of what is collected and what rights a person has. Has a publication date and must match deployed reality.
- **Processor relationship**: a third party that processes personal data on Landfall's behalf. Has a signed agreement, a processing region, and a set of data categories.
- **Residency decision**: the recorded choice of where personal data is processed, and the safeguards that choice requires.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The analytics registration count for a given period matches the authoritative record within 10%, with any remainder attributable to a named cause. **Current: off by roughly 3.5x.**
- **SC-002**: 100% of registration paths are instrumented. **Current: 1 of at least 2.**
- **SC-003**: A privacy notice is reachable in one click from every public surface. **Current: it does not exist.**
- **SC-004**: 100% of the data categories the analytics setup collects are described in the notice, verified by comparing the two rather than assuming.
- **SC-005**: A signed processor agreement is on file. **Current: none.**
- **SC-006**: The deployed processing region matches the recorded decision, verified against the running configuration.
- **SC-007**: Events sent from an origin the project does not control are refused, verified by attempting it.
- **SC-008**: The account cannot incur a charge, verified against the billing configuration.
- **SC-009**: The operator can read the whole funnel from a saved view in under 1 minute without composing a query.
- **SC-010**: Time from a person asking "what do you hold about me?" to a complete answer is under 5 working days, with a named responder.

## Implementation record (console actions, 2026-08-11)

Several requirements are discharged in the analytics provider's console rather than in
code, so there is no diff to review. Recorded here so they are auditable and so a future
reader can tell what was actually done from what was merely intended.

**Project hardening (FR-013, FR-015).** Before this, every privacy claim rested on our own
client configuration. That is a promise, not an enforcement: any other page, any future
client, or any mistake could send more than the notice describes. These are now set at the
project level, so they hold regardless of what a client sends:

| Setting | Was | Now | Which claim it backs |
|---|---|---|---|
| Anonymize IPs | off | **on** | "We do not record your IP address" |
| Autocapture | not opted out | **opted out** | "Nothing is collected automatically" |
| Console log capture | **on** | off | Nothing in the notice permitted it |
| Session recording | off | off (confirmed) | "No session recording and no heatmapping" |
| Authorized URLs | none | the three Landfall sites | Scopes the toolbar to our own origins |

Console log capture being ON is worth naming: it only applies to session recordings, which
are disabled, so nothing was actually captured. But it was a setting one flag away from
collecting data the notice does not describe, which is precisely the shape of problem
FR-015 exists to prevent.

**Billing guard (FR-014), verified rather than assumed.** The account has no active
subscription and no paid tier on any product; current usage is 208 events against a
1,000,000 free allowance. Exhausting the allowance therefore stops ingestion instead of
starting a bill.

**Saved funnel view (FR-016).** "Golden path: landing to first organization", five steps
from landing view to organization created, 14-day conversion window, saved and favourited.
Its description records that completion was only instrumented on one path before
2026-08-11, so earlier periods undercount and should not be read as a trend.

## Finding: the funnel reports 0% conversion, and that is a real defect

The saved view immediately surfaced something no summary count could: **41 people viewed
the landing page, 6 clicked through, 2 started signing up, and 0 completed** as the same
person in order, giving a 0.00% end-to-end conversion, on a day when registrations
demonstrably happened.

The registrations are real; the *linkage* is not. A visitor is identified on the marketing
site by an ephemeral per-visit id, which is passed into the application and is supposed to
merge with the account at signup. Some events do carry it, so the mechanism partly works,
but not reliably enough for a strict ordered funnel to hold together. Where the merge
misses, one person's journey is recorded as two unrelated people, and the funnel breaks at
that seam.

This does not change any count in this specification: totals were taken from the database,
which is why they were trustworthy. It does mean **FR-004's reconciliation is not yet
satisfiable end to end**, because a funnel that cannot follow one person from first visit
to registration cannot be reconciled against anything.

Recorded as a distinct finding rather than folded into FR-004, because it is a different
failure from the one this feature set out to fix. The original defect was *events that were
never sent*; this is *events that are sent but not attributed to the same person*. Fixing
the first does not fix the second, and reporting the funnel as repaired without saying so
would be the same kind of overstatement this specification already had to correct once.

## Assumptions

- **The database is the authoritative record of registrations**, and analytics is a lossy view of it. Reconciliation therefore means analytics approaching the database, never the reverse.
- **Some loss is permanent and acceptable.** Ad blockers and privacy browsers will always suppress some events. SC-001 uses a 10% tolerance rather than exact equality for that reason.
- **The existing privacy posture of the marketing site is sound and is kept**: it was deliberately built to write nothing to a visitor's device and to avoid collecting an address or session recording. This feature documents that posture rather than changing it.
- **The application, unlike the marketing site, identifies signed-in people** by a non-reversible pseudonym rather than by name or address. The notice describes that as it is.
- **Counsel is available to review.** If not, publishing an unreviewed notice is out of scope and the feature stops at "reviewable work products prepared".
- **No new third-party processor is introduced** by this feature.
- **Retention periods are stated as they actually are**, including the vendor's own defaults, rather than aspirational figures.
- **This specification is not legal advice**, and nothing in it substitutes for counsel's judgement. It defines what the product must be able to say truthfully; whether that is sufficient is counsel's call.

## Out of Scope

- A consent banner. The current posture was designed specifically so one is not required; if counsel disagrees, that is a separate feature, and this specification deliberately does not pre-judge it.
- Terms of service, subprocessor listings beyond the analytics vendor, and any certification programme.
- Analytics beyond the registration funnel, including retention and feature-usage analysis.
- Automating rights requests. A documented manual process with a named responder satisfies the requirement at this scale.
- Changing what the product itself stores about users.

## Open Question

One decision materially changes scope and belongs to the operator, because it trades
engineering effort against legal effort and only the operator knows which is scarcer.

### Q1 (RESOLVED 2026-08-11, operator chose B): Move analytics to the region originally specified, or keep the current region and document the transfer?

**Context**: feature 038 chose a region specifically so that a cross-border transfer
assessment would stay off the critical path. The deployed project is in a different region,
and its own research notes record the move as reversible at the cost of one configuration
value, a new project identifier, and a rebuild. Now that real external users exist, the
choice has consequences either way.

| Option | Answer | Implications |
|--------|--------|--------------|
| A | Move to the originally specified region | Discharges the transfer assessment entirely rather than documenting it. Costs a configuration change, a new project, and **loses the existing history**, which is small (weeks) and already known to be unreliable. Restores the design's own intent. |
| B | Keep the current region and document the transfer | No engineering change and no data loss. Requires a documented transfer safeguard and a notice that discloses the region, both of which are counsel-dependent and recur whenever the arrangement is reviewed. |
| Custom | Something else | For example, keeping the current region for existing history while sending new events to the specified region, accepting a seam in the data. |

**Decision: Option B. Do not move.** The analytics project stays where it is; the
cross-border transfer is documented rather than eliminated.

**Correction 2026-08-11: the question as originally posed was based on a false premise, and
Option A could never have delivered what it promised.**

Option A was written as "discharges the transfer assessment entirely rather than documenting
it". That is wrong, and feature 038's original reasoning carries the same error. The
transfer assessment exists because personal data reaches the United States. The analytics
provider holds *pseudonymous events*: page patterns, button clicks, a one-way hash that
cannot be reversed to a person. **The application itself, including every name, email
address, organization, incident timeline, chat message and uploaded file, is hosted on AWS
in `us-east-1`.**

Moving analytics to another region would therefore have removed the smaller processor from
the US transfer and left the larger one untouched. The safeguard would still be required,
the notice would still have to disclose US processing, and the region table would still read
"United States" for hosting. The cost would have been real (a new project, two configuration
values, a rebuild, and the loss of the existing history) and the legal benefit would have
been zero.

Genuinely discharging the transfer would mean relocating the AWS environment itself: a new
network, instance and database, a real data migration, new DNS and certificates, and a full
redeploy of an environment that now serves external users under a fixed evaluation budget.
That is a project, not a configuration change, and it is not proposed here.

**So Option B is not merely the cheaper choice, it is the only one of the two that was ever
coherent.** Recorded at this length so a future reader does not rediscover "we could just
move analytics to the EU" and mistake it for a quick win. If the residency question is
reopened, the subject is where the *application* is hosted, and analytics is a rounding
error beside it.

**What this settles:**

- **No engineering change to analytics hosting.** No new project, no token swap, no
  rebuild, and the existing history is kept intact.
- **The privacy notice MUST name the actual processing region**, because FR-009 forbids
  describing an intended state. A notice that implies the originally-specified region
  would be false on the day it is published.
- **A documented transfer safeguard becomes a hard prerequisite** rather than an avoidable
  one (FR-012). This is counsel's instrument to choose and approve; engineering's job is to
  hand over an accurate description of what is transferred, to whom, and where.
- **This obligation recurs.** Unlike moving, which discharges the question once, documenting
  it means the arrangement is re-examined whenever the vendor's terms or the legal basis
  change. Recorded here so a future reader knows it is a standing item rather than a
  closed one.
- **Feature 038's stated intent is now formally superseded**, not quietly ignored. 038 chose
  its region specifically to keep this assessment off the critical path; the operator has
  accepted the assessment instead. 038's research note on that decision should be updated
  to point here rather than left reading as though the choice were still open.
