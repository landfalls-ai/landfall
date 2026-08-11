# Counsel briefing pack

**Feature**: 099-analytics-privacy-compliance (FR-018)
**Prepared**: 2026-08-11
**Prepared by**: engineering, from the running system and the source, not from memory

## What this document is, and is not

This is a **factual record of what the system actually does**, assembled so counsel does
not have to discover it. Every statement was checked against the deployed configuration,
the database schema, or the source, and each section says how.

It is **not legal advice and contains no legal conclusions.** It deliberately does not
assert a lawful basis, does not claim the transfer arrangement is adequate, and does not
state whether a consent mechanism is required. Those are counsel's judgements, and the
questions we need answered are collected at the end.

**Three things are outstanding and depend on this review** (feature 099, FR-010 / FR-012 /
FR-017): a signed processor agreement with the analytics provider, a documented safeguard
for the transfer to the United States, and review of the privacy notice that is **already
published** (see "Status and honesty note" below).

---

## 1. Status and honesty note

The privacy notice went live at <https://docs.landfalls.ai/privacy> on 2026-08-11,
**before** this review, at the operator's direction. The reasoning recorded at the time was
that a truthful notice serves the two real external users better than no notice at all
while review is arranged.

Counsel should know that:

- Before that date **no privacy notice existed at all**, on any surface.
- The notice was written to describe only what the system verifiably does, and each claim
  is traceable to a configuration value or code path (section 5).
- **The review is still owed.** Publication did not discharge it, and the requirement was
  amended in place rather than marked satisfied.

If any statement in the notice is wrong or insufficient, it can be changed and redeployed
within minutes.

---

## 2. Who the data subjects are, and how many

Counted from the production database on 2026-08-11, not estimated.

| Category | Count | Notes |
|---|---|---|
| Rows in the users table | 15 | Includes automation and test accounts |
| **Distinct real people** | **4** | See breakdown |
| **External individuals** | **2** | Two employees of one company, each with their own organization |
| Organizations | 10 | 3 real, 7 demo/automation |
| Incidents | 29 | |

The breakdown matters: five organizations are created twice daily by an automated
onboarding check and are disposable, four accounts are the operator's own test addresses,
and two are demo fixtures. **The real population is four people, two of whom are external.**

This is a small population, but the two external individuals are identifiable natural
persons whose data is being processed now.

---

## 3. What personal data the product stores

From the database schema (26 models, 1,025 lines). Personal data appears in these:

| Where | Personal data | Notes |
|---|---|---|
| Users | Email address, display name, password hash, email-verified flag | Email is the login identifier |
| User identities | Issuer, subject, email asserted by an external identity provider | For organizations using their own sign-in |
| Memberships | Which person belongs to which organization, and their role | |
| Invitations | Invited email address | |
| Sessions | Session records tied to a user | |
| Password reset tokens | Tied to a user | |
| Timeline events | **Free-text content authored by users**, plus the actor | See warning below |
| Org memory | Facts extracted from closed incidents | Derived from timeline content |
| Audit log | Actor, action, target, tenant, outcome | Tamper-evident by design |
| Voice recordings | Metadata and, if enabled, stored audio | **Currently not enabled**; no audio is stored |

**The significant category is free-text incident content.** Landfall is a shared workspace
for handling incidents. Users type into it, paste logs into it, and upload files to it. We
do not control what they put there, and it may contain personal data about people who are
not our users at all (for example a customer named in an incident report). The privacy
notice says this plainly rather than implying we control the content.

**Incident timelines are append-only by design.** The product's core premise is that an
incident record which can be quietly rewritten is not worth having. Deletion of a person's
account removes their personal details; it does not rewrite history that other members of
their organization rely on. **Counsel should confirm this is acceptable, and if not, what
is required.** This is the single design decision most likely to conflict with an erasure
request, and it is deliberate rather than accidental.

---

## 4. Processors and where data goes

Both processors are in the **United States**. There are no others.

| Processor | Purpose | Location | What it receives |
|---|---|---|---|
| Amazon Web Services | Hosting: application, database, object storage, logs | `us-east-1` (N. Virginia) | **Everything.** All product data above |
| PostHog | Product analytics | US Cloud | Pseudonymous events only (section 5) |

**The material transfer is AWS, not analytics.** This is worth stating explicitly because an
earlier internal decision framed the residency question as being about the analytics
provider. That framing was wrong and has been corrected in the specification: analytics
holds page patterns and a one-way hash, while AWS holds every name, email address, incident
timeline and uploaded file.

Consequently, **relocating analytics would not materially change the transfer position.**
Relocating the application would, and is a substantial infrastructure project not currently
proposed.

No data is sold. No data is shared with advertisers. There is no advertising or marketing
technology on any surface beyond the analytics described below.

---

## 5. Exactly what analytics collects, and what it cannot

Each row was verified against both the client configuration and the provider's
project-level settings, which were tightened on 2026-08-11 so these hold regardless of what
any client sends.

| Property | Setting | Effect |
|---|---|---|
| IP address | Anonymized at ingestion, and denied client-side | Not recorded |
| Full page URLs and referrers | Denied client-side | Not recorded; only a route pattern |
| Automatic event capture | Opted out at project level, disabled in client | Only an enumerated list of events is sent |
| Session recording / replay | Disabled at project and client level | No replay, no heatmaps |
| Console log capture | Disabled at project level | Was previously enabled; nothing was captured because it applies only to recordings |
| Storage on the visitor's device | In-memory only | No cookies, no local storage, no session storage |
| Query-string parameters | Three campaign keys only, allowlisted | Nothing else is read |

**Identifiers used:**

- **Marketing site**: a random per-visit identifier held in memory, discarded when the tab
  closes. Not linked to a person.
- **Signed-in application**: a **one-way HMAC of the internal account id**. It cannot be
  reversed to identify a person, and the analytics provider never receives an email address
  or name.

**Billing posture**: the analytics account has no active subscription and no paid tier.
Exhausting the free allowance stops data collection rather than incurring a charge.

---

## 6. Retention

| Data | Retained |
|---|---|
| Account and organization records | For the life of the account |
| Incident timelines | For the life of the organization; append-only (section 3) |
| Analytics events | The provider's standard retention; not linked to name or email |
| Marketing-site visit identifier | Discarded when the browser tab closes |
| Audit log | Retained; tamper-evident by design |

**We do not currently operate a scheduled deletion routine for closed accounts.** Counsel
should advise whether a defined retention period is required, and if so what it should be.

---

## 7. Security measures

Stated factually, so counsel can judge sufficiency rather than take assurances.

- **Tenant isolation is enforced by the database**, not only by application code:
  row-level security policies with `FORCE ROW LEVEL SECURITY` across 15 migrations, with
  the application connecting as a least-privilege role that cannot bypass them.
- **Encryption at rest** on the instance's root volume and the persistent data volume,
  using managed keys.
- **Encryption in transit**: HTTPS everywhere, certificates issued automatically.
- **No SSH access to any host.** Administrative access is via AWS Systems Manager only,
  so no inbound administrative port is open.
- **Audit trail** of security-relevant and state-changing actions, hash-chained.
- **Passwords** stored as adaptive hashes, never in plain text.
- Secrets in a managed parameter store, never in source control.

**Known limitations, stated rather than omitted:**

- The environment is a **single instance with a containerized database**, no managed
  database service, no redundancy, and no automated off-instance backup routine. It was
  built as a budget-capped evaluation environment and was recently promoted to serve real
  users. **Loss of the instance would mean loss of data.**
- There is no formal security certification (SOC 2, ISO 27001) and none is claimed.
- Deployment is automated on merge, including unattended merges from an automated pipeline.

---

## 8. Rights requests

The published notice commits to: acknowledge within **5 working days**, complete within
**30 days**, with a named human responder (`jhonny@landfalls.ai`).

**The process today is manual.** There is no self-service export or deletion. At four real
users this is workable; counsel should say whether the commitment is appropriate and
whether a documented internal procedure is required.

An erasure request can be honoured for account data. Free-text incident content authored by
the requester sits inside an organization's own append-only record; see section 3.

---

## 9. What we need from counsel

1. **Is the published notice accurate and sufficient?** Anything wrong can be corrected and
   redeployed in minutes.
2. **What safeguard should document the US transfer**, given both processors are US-based
   and the application itself is hosted there? This is a **recurring** obligation under the
   operator's decision not to relocate.
3. **Is a signed processor agreement with the analytics provider required**, and is the
   provider's standard agreement acceptable, or must terms be negotiated?
4. **Is a consent mechanism required?** The marketing site writes nothing to a visitor's
   device and collects no identifier that persists beyond the tab. The current position is
   that no banner is needed. **We have deliberately not concluded this ourselves.**
5. **Is append-only incident history compatible with erasure obligations?** This is the
   design decision most likely to conflict, and it is load-bearing to the product.
6. **Is a defined retention period required** for closed accounts, and what should it be?
7. **Does the two-external-user scale change any answer**, or should we operate as though
   at scale from the outset?

---

## 10. Where to check anything here

| Claim | Where it can be verified |
|---|---|
| Published notice | <https://docs.landfalls.ai/privacy> |
| Analytics client configuration | `apps/marketing/src/analytics/client.ts`, `apps/web/src/analytics/client.ts` |
| What is stored | `libs/persistence/prisma/schema.prisma` |
| Tenant isolation | Migrations under `libs/persistence/prisma/migrations` |
| Hosting and encryption | `deploy/aws/` |
| Population counts | Production database, 2026-08-11 |

Anything in this document can be re-derived on request.
