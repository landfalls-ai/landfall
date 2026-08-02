# Feature Specification: Tenant IdP Federation — customer organizations authenticate against their own identity provider, directly

**Feature Branch**: `043-tenant-idp-federation`
**Created**: 2026-08-01
**Status**: Draft
**Input**: Operator correction, 2026-08-01:

> "Keycloak is just the IdP for **Landfall personnel**. It is not for external companies. External companies should be able to use SSO, or use another mechanism to authenticate."

---

## Why this feature exists: the code currently does the opposite

This is a correction, not a greenfield capability. Three facts were verified against the code on 2026-08-01 and are the entire justification for this spec.

1. **Keycloak is today the federation broker for customer identity providers.** `apps/core-api/src/sso/sso.service.ts` accepts an organization's `{issuer, clientId, clientSecret}`, writes it into `Organization.ssoConfig`, and then calls `KeycloakAdminService.upsertOrgIdentityProvider(...)`, which registers a realm-level OIDC identity provider aliased `org-<slug>` inside **Landfall's own Keycloak realm**. The customer's Okta / Entra / Ping sits *behind* Landfall's Keycloak. The token Landfall actually verifies is Keycloak-issued, not customer-issued.
2. **There is no per-tenant verification path at all.** `libs/auth/src/token-verifier.ts` recognises exactly two token families — `issuer: 'native' | 'keycloak'`. Nothing in the codebase resolves an issuer from an organization's own configuration.
3. **`Organization.ssoConfig` is written, and brokered, and never read for verification.** It is a write-only column. The one place an org's own IdP settings live has no effect on who is allowed in.

Three further facts make the correction urgent rather than cosmetic:

4. **`User.keycloakSub` is the unique identity column for every user, including users who have never touched Keycloak.** Feature 037 papers over this by writing the sentinel `native:<uuid>`; SCIM writes `scim:<uuid>`; the test factory writes `kc-<...>`. The column name is already a lie, and its uniqueness is **global**, not scoped by issuer.
5. **Subject resolution currently tries the Landfall primary key first.** `apps/core-api/src/onboarding/me.service.ts` resolves a token subject by `User.id === sub` and *then* by `keycloakSub === sub`. Today the only external issuer is Landfall's own Keycloak, so the blast radius is small. The moment a customer-controlled identity provider can mint subjects, an IdP that emits a subject equal to some Landfall `User.id` impersonates that user. This is a latent impersonation vector that this feature must close *before* opening the door.
6. **The customer's OAuth client secret is stored in a plaintext database column.** `ssoConfig` holds `clientSecret` as JSON in Postgres. Constitution Principle II requires secrets to live in a dedicated secret store, never in plaintext config. Feature 041 shipped exactly such a store (`SecretsBackend`), and this feature is where the SSO path starts using it.

**The target model** this feature delivers:

| Organization type | How its people authenticate |
|---|---|
| External company, no SSO | Native email + password (feature 037) — unchanged |
| External company, with SSO | **Their own identity provider, directly. Keycloak is not involved.** |
| Landfall's own personnel | Keycloak — and *only* Landfall personnel |

**Downstream dependency**: `specs/042-manager-incident-companion/` has an amendment (2026-08-01) declaring a dependency on this feature. Its `authorize()` step must delegate to three explicit branches (native / tenant IdP / Keycloak-for-staff); this feature owns and delivers that resolver. 042's US1–US5 remain verifiable on `dev` against native auth alone while this feature is in flight.

---

## Clarifications

### Session 2026-08-01

*Run unattended. Every question below was answered by the agent as the best-reasoned choice available, recorded here, and flagged in the delivery report under **DECISIONS NEEDING REVIEW**. None was escalated as a blocker; each is reversible before implementation begins.*

- **Q: Should a customer IdP's token be accepted directly as a bearer token on every Landfall API request (a literal "third issuer family" in the token verifier), or should Landfall act as an OIDC relying party and exchange a verified IdP assertion for its own session credential?**
  → **A: Landfall acts as a relying party. The only bearer credential the Landfall API accepts from a customer is a Landfall-issued session credential, which records *how* the person authenticated and is pinned to exactly one organization.** The third family is therefore a third **credential family at the front door**, not a third bearer-token family on the hot path.
  *Rationale*: three properties fall out of this that the direct-bearer design cannot have. (a) **Isolation**: the organization is decided *before* the IdP's token is trusted — it is fixed by server-side state created at redirect time — so no claim inside a customer-controlled token ever selects a tenant. Under direct-bearer, tenant selection would have to be driven by the token's own `iss`/`sub`, and two organizations that legitimately share an issuer (two Entra tenants under `login.microsoftonline.com`, two Okta orgs, or an attacker deliberately configuring a victim's issuer) become indistinguishable. (b) **Availability**: the customer IdP is not on the request path, so an IdP outage prevents *new* sign-ins rather than breaking every in-flight API call. (c) **Blast radius**: the ~140 existing call sites that use the session guard need no change, so this feature cannot accidentally leave a surface unauthenticated.
  *Tradeoff*: a sign-in is not instantly revocable by the IdP — a Landfall session issued a moment before an IdP-side deactivation stays valid for the remainder of its (1 hour) lifetime. Mitigated by the short lifetime, by SCIM deprovisioning (which is the supported real-time channel and revokes membership immediately), and by an explicit admin "revoke all sessions for this organization" action.
  *Agent-made decision pending human review.* **(This is a deliberate reinterpretation of the phrase "third issuer family" in the feature request. The requested outcome — per-tenant OIDC, issuer and keys resolved from the org's own configuration, Keycloak removed from the customer path — is delivered in full; where the assertion is verified moves from the hot path to the front door.)**

- **Q: How does Landfall know which identity provider to send a person to?**
  → **A: The organization is authoritative and explicit; email-domain discovery is an opt-in convenience that requires proven domain ownership.** Two entry points: (1) a person who arrives at an organization-scoped sign-in address is sent to that organization's provider with no guessing; (2) a person who arrives at the generic sign-in page and types an email address is routed by the domain part **only if** some organization has *verified ownership* of that domain. Ownership is proven by publishing a Landfall-issued nonce as a DNS TXT record on the domain, re-checked periodically; an unverified domain is never usable for discovery. A domain resolves to at most one organization, globally.
  *Rationale*: explicit organization selection has no enumeration surface at all and is the safe default. Domain discovery is what enterprise buyers actually expect, and the enumeration/takeover risk it carries is entirely a function of whether ownership is proven — so proving it is the requirement, not a nicety. Global uniqueness prevents an attacker from claiming `victim.com` on their own organization and harvesting redirects.
  *Tradeoff*: an accepted, bounded disclosure remains — submitting an email at the generic page reveals whether that domain has SSO, and to which provider host. This is how Google Workspace and Okta already behave, it is unavoidable for any domain-based discovery, and it is bounded by never disclosing the organization's name, slug, or membership, and by rate-limiting the lookup per source address.
  *Agent-made decision pending human review.*

- **Q: `User.keycloakSub` is globally unique and must now carry native, Keycloak, SCIM, and per-tenant-OIDC subjects. Rename it, or replace it?**
  → **A: Replace it with a separate identity table, keyed by (organization, provider, subject) — one person, many identities.** A subject value is only meaningful *within* the issuer that minted it, so global uniqueness on a bare subject string is wrong on its own terms. The migration is expand/contract: add the table, backfill every existing row from the old column, dual-write and dual-read for one release, then drop the old column in a later, separate migration. The old column is never the authority and the new table is never the sole authority at the same moment, so no release can lock anyone out.
  *Rationale*: renaming keeps the real defect — one global namespace shared by four kinds of subject, which is precisely how a customer-controlled subject collides with a Landfall identifier. It also cannot express "this person signs in both with a password and through their employer's IdP", which is the ordinary case during a migration.
  *Tradeoff*: one more table and a two-step migration instead of one `ALTER TABLE ... RENAME`. Accepted: this is the table the isolation invariant is enforced on.
  *Agent-made decision pending human review.*

- **Q: What happens to organizations already brokered through Keycloak?**
  → **A: A dual-accept window with an explicit end date, plus a re-configuration step the admin performs — and the population is empty today.** Verified: `dev` runs with no Keycloak at all (feature 035, `deploy_keycloak = false`); `prod` — the only environment that would have Keycloak — **has never been applied**. So no organization has ever actually been brokered in any environment that exists. The procedure is specified anyway, because correctness must not depend on that remaining true: during the window Landfall continues to accept a Keycloak-issued token for a customer organization, every such acceptance is audited and flagged as deprecated, and the admin is prompted to re-run the SSO wizard, which now performs a live verification round trip against their provider and only activates on success. Users are linked across the two worlds by **verified email address** — the one claim stable across both — with an explicit conflict path when it is not.
  *Rationale*: no one is ever locked out, at any point, because native email+password (feature 037) remains available to every external organization throughout, and an organization can only remove that fallback after a successful test sign-in through its own provider.
  *Tradeoff*: a deprecated code path lives for one release window. Accepted, and bounded by a hard removal task in this feature's own task list rather than a promise.
  *Agent-made decision pending human review.*

- **Q: Can an organization require SSO and switch off passwords?**
  → **A: Yes, but only after it has proven the provider works, and never for the organization's owner.** Requiring SSO is the enterprise ask and is supported. It can be switched on only when the organization's provider is in a verified-and-tested state *and* the admin performing the change has personally completed a successful sign-in through it. The organization owner always retains a password path as break-glass, and this cannot be turned off.
  *Rationale*: "we misconfigured our IdP and now nobody, including the person who could fix it, can get in" is the single most common way this feature fails in the field.
  *Tradeoff*: a security-maximalist would object that a break-glass password on the owner account is a permanent weaker path. Accepted, and mitigated by requiring the owner's password path to be audited on every use and surfaced in the organization's security settings.
  *Agent-made decision pending human review.*

- **Q: When someone authenticates successfully through a customer IdP but has no membership in that organization, are they provisioned?**
  → **A: Not by default. Just-in-time provisioning is an admin opt-in, default OFF, and when on it is restricted to the organization's verified email domains.**
  *Rationale*: default-deny (Principle II). An IdP that authenticates a wide population — a shared corporate directory, a consumer-federated tenant — would otherwise silently grant Landfall membership to everyone in it.
  *Tradeoff*: with it off, an SSO rollout needs SCIM or invitations to seed membership, which is more setup. That is the correct default for a security product.
  *Agent-made decision pending human review.*

- **Q: What happens to SCIM?**
  → **A: It survives essentially unchanged, and gets better.** SCIM in this codebase is already independent of Keycloak — a hand-rolled adapter authenticated by a per-organization bearer token, writing directly to `User`/`Membership`/`Role`. The one change: a SCIM-provisioned person may now carry the provider's own subject identifier, so that when that person later signs in through the organization's IdP they are matched **deterministically by subject** rather than heuristically by email.
  *Rationale*: SCIM is the deprovisioning channel that makes the relying-party design's session lifetime acceptable. It needed to become *more* load-bearing, not less.
  *Agent-made decision pending human review.*

- **Q: What remains of Keycloak?**
  → **A: Keycloak remains the identity provider for Landfall's own personnel, in `prod` only, reachable only by organizations explicitly marked as internal. Everything that made it a customer-facing broker is deprecated and removed within this feature.** Removed: the per-organization identity-provider brokering, the `keycloak_org_id` column, and the customer path through `ssoConfig`. Retained and narrowed: the Keycloak token family in the verifier, accepted only for organizations on the internal-staff allowlist. Handed over: the Dynamic Client Registration proxy that points at Keycloak (feature 030) is declared dead here and its replacement is feature 042's responsibility — it is default-OFF and has never been enabled in any environment, so nothing depends on it.
  *Agent-made decision pending human review.*

### Session 2026-08-01 — commercial packaging (**operator decision**)

*Added after the artifact set was approved. Unlike the session above, the three decisions below were **made by the operator**, not by the agent, and are not pending review. They are new scope: the spec as originally written treated per-tenant IdP federation as unconditionally available to every organization.*

**The requirement, as stated:** *"The IdP should be a premium feature. SCIM and IdP connection. In the freemium version, users just use the username, password, and creation of organization."*

- **Q: What exactly is premium, and what stays free?**
  → **A: Premium is exactly two capabilities — the per-tenant IdP connection, and SCIM. Everything else in the product stays free.** Organization creation, native email+password registration and login, password reset, invitations, incidents, agents, the war room, the edge bridge, and the mobile connector are all freemium and are **not** gated by this feature. The premium surface is deliberately small and enumerable: if a capability is not "configure an identity provider" or "provision users over SCIM", it is free.
  *Rationale*: SSO and directory sync are the two capabilities enterprise buyers already expect to pay for and already budget for; they are also the two that carry real per-tenant operational cost (validated discovery fetches, key-set caches, a DNS re-verification job, a provisioning surface). Gating anything on the incident-response path would make a paywall stand between a responder and an outage, which is the opposite of what the product is for.
  *Tradeoff*: revenue from this feature is therefore bounded to organizations that want SSO/SCIM specifically. Accepted.
  **Operator decision — confirmed, not pending review.**

- **Q: What happens when an organization's plan lapses while it is using SSO?**
  → **A: Existing SSO keeps working. Only *configuration changes* are blocked. No user is ever locked out by a billing event.** If the entitlement is removed — downgrade, trial expiry, failed payment — the organization's members continue to sign in through their identity provider exactly as before, with no interruption and no degradation. What the organization loses is the ability to *change* anything: it cannot alter its IdP configuration, rotate its client secret through the product, register a new provider, claim or verify a new domain, change its SSO policy, or enable SCIM, until the entitlement is restored. Existing SCIM provisioning traffic likewise continues to be accepted; only the SCIM *enablement and configuration* surface is closed.
  *Rationale*: **Landfall is an incident-response tool. Locking an organization out of its own war room, mid-incident, because a card expired is an unacceptable failure mode — and it is a failure mode that would arrive at exactly the worst moment, since a billing lapse is silent and an outage is not.** The commercial lever that matters is "you cannot grow or change your SSO setup without paying", not "your responders cannot get in". This is the same reasoning that produced the owner break-glass path in FR-043: no billing state, and no misconfiguration, may ever produce an organization that nobody can enter.
  *Tradeoff*: an organization that lapses retains the *benefit* of SSO indefinitely as long as it changes nothing. Accepted deliberately — the alternative trades a small amount of recoverable revenue for the possibility of a customer being locked out of an incident.
  *Consequence for the implementation, stated so it is testable rather than aspirational*: **the entitlement check lives on the admin configuration endpoints, and MUST NOT appear anywhere on the sign-in path.** Putting it on the sign-in path is precisely the mistake this decision forbids — it would convert a lapse into a lockout. That placement is the mechanism that makes this decision true.
  **Operator decision — confirmed, not pending review.**

- **Q: What does the freemium tier consist of?**
  → **A: Native email+password authentication, organization creation, and every other capability in the product.** A freemium organization is a fully working Landfall organization; it simply has no per-tenant IdP and no SCIM. This is already the shipped default: `TENANT_IDP_ENABLED` is off by default (FR-054), no organization has a provider configured, and feature 037's email+password is the working sign-in path. The premium tier adds to that baseline; it does not unlock a restricted one.
  **Operator decision — confirmed, not pending review.**

**Mechanism (no new machinery).** `libs/entitlements` already exists and already uses `'sso'` as its worked example of a feature key; plans `starter` (free, no flags) and `team` (`{ sso: true }`) are already seeded. This feature therefore adds **no new gating system** — it calls the existing `resolveEntitlements(plan)` / `hasFeature(entitlements, key)` with the keys `sso` and `scim`, and seeds `scim: true` onto the `team` plan alongside the `sso: true` that is already there.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An organization's people sign in through their own identity provider (Priority: P1)

An administrator at an external company configures their organization's own identity provider — Okta, Entra ID, Google Workspace, Ping, or any conformant OIDC provider — using a discovery URL and a client the company registered *in their own provider*. Their colleagues then reach Landfall, are sent to their company's familiar sign-in screen, authenticate there, and land in Landfall as themselves. At no point does anyone in the company have a credential in a Landfall-operated identity system, and at no point is Landfall's Keycloak involved.

**Why this priority**: it is the entire feature. It is also the only thing that makes the operator's correction true rather than aspirational.

**Independent Test**: configure an organization against a standalone conformant OIDC provider standing in for a customer's, complete a sign-in from a browser, and confirm the resulting Landfall session belongs to the right person in the right organization. Then confirm, by inspecting what the platform verified, that the assertion was validated against **the customer provider's** keys and that no Landfall-operated identity system participated.

**Acceptance Scenarios**:

1. **Given** an administrator with the organization's discovery URL, client identifier and client secret, **When** they submit the configuration, **Then** Landfall fetches and validates the provider's discovery document and key set before saving anything, and reports a specific, actionable failure if it cannot.
2. **Given** a saved configuration, **When** the administrator runs the "test sign-in" step, **Then** they complete a real round trip through the provider and Landfall reports which identity it saw — and until that test passes, the configuration is not usable for anyone else's sign-in.
3. **Given** a verified, active configuration, **When** a member of that organization begins sign-in, **Then** they are redirected to the organization's own provider, and after authenticating there they hold a working Landfall session.
4. **Given** a completed sign-in, **When** the platform records how the person authenticated, **Then** it records the organization's provider — not Keycloak, and not a password.
5. **Given** an organization with a configured provider, **When** the administrator inspects the configuration afterwards, **Then** the client secret is never returned, in any form, on any read path.
6. **Given** an administrator submits a configuration, **When** it is stored, **Then** the client secret is written to the platform's secret store and no database column contains it in any form.
7. **Given** a provider returns an assertion that fails any check — wrong audience, wrong issuer, expired, unknown signing key, replayed, or missing the nonce Landfall generated — **When** it reaches the callback, **Then** sign-in is refused and no session is issued.
8. **Given** an organization with no provider configured, **When** its people sign in, **Then** email+password continues to work exactly as before this feature.

---

### User Story 2 - One organization's identity provider can never authenticate anyone into another organization (Priority: P1)

The isolation property. Two customer organizations, each with its own identity provider, must be mutually unreachable — including in the awkward cases where their providers emit the same subject identifier, the same email address, or are literally the same issuer URL (two tenants of the same cloud provider, which is the common case for Entra ID and Google Workspace).

**Why this priority**: this is the property whose failure is catastrophic and unrecoverable. Constitution Principle II names zero cross-tenant leakage as the target. It is listed as its own user story rather than as a requirement of US1 because it is separately and adversarially testable, and because it must not be possible to ship US1 without it.

**Independent Test**: stand up two organizations whose providers deliberately collide — same issuer URL, same subject value, same email address — and run an adversarial battery attempting to reach organization B with anything obtained from organization A. Every attempt must be refused, and the refusal must not depend on row-level security in the database, because row-level security is currently inert on the `dev` environment.

**Acceptance Scenarios**:

1. **Given** organizations A and B whose providers emit the identical subject value for two different people, **When** A's person signs in, **Then** they are resolved to A's person and never to B's, and the reverse holds symmetrically.
2. **Given** organizations A and B configured with the identical issuer URL (two tenants of one cloud identity provider), **When** either signs in, **Then** each is resolved to their own organization, and a valid assertion minted for A can never be redeemed as a sign-in to B.
3. **Given** a sign-in begun for organization A, **When** the returning response is replayed against organization B's callback, **Then** it is refused — because the organization was fixed server-side when the sign-in began, not read from anything the provider returned.
4. **Given** a session issued through organization A's provider, **When** it is presented to any resource belonging to organization B, **Then** it is refused, and the refusal happens in the application regardless of whether the database is enforcing row-level security.
5. **Given** an identity provider that emits a subject identical to some Landfall internal user identifier, **When** a person authenticates with it, **Then** they are resolved only to the identity registered for *that* organization and *that* provider, and never to the Landfall user whose identifier collides.
6. **Given** a sign-in response returned after its window has closed, or reused a second time, **When** it reaches the callback, **Then** it is refused.
7. **Given** an assertion whose audience names a different application registered in the same customer provider, **When** it reaches Landfall, **Then** it is refused.
8. **Given** any refusal in this story, **When** it is recorded, **Then** an audit entry names the organization, the attempted subject, the reason, and the outcome — and the response returned to the caller is generic and identical across causes.

---

### User Story 3 - Configuring a provider cannot be turned into an attack on Landfall's own network (Priority: P1)

An organization administrator supplies a URL that Landfall's servers will fetch. That is a server-side request forgery surface and an availability surface, and it is reachable by any customer administrator. It must be closed by construction, not by trusting administrators.

**Why this priority**: the surface opens the instant US1 exists, it is reachable by every customer, and cloud metadata endpoints reachable from an application server are a standard, high-severity path to credential theft. It is separately testable and must not be deferred.

**Independent Test**: attempt to configure providers whose URLs point at loopback, private ranges, link-local (including the cloud metadata address), and hosts that redirect into those ranges or that resolve differently on a second lookup. Confirm every attempt is refused before any connection is made to the forbidden destination, and that oversized, slow, or malformed responses are refused without exhausting the server.

**Acceptance Scenarios**:

1. **Given** a configuration URL that is not `https`, **When** it is submitted, **Then** it is refused.
2. **Given** a URL resolving to loopback, a private range, a carrier-grade NAT range, a unique-local address, link-local, or the cloud instance metadata address, **When** it is submitted, **Then** it is refused and no connection to that destination is attempted.
3. **Given** a URL on a public host that redirects to a forbidden destination, **When** it is fetched, **Then** the redirect is refused — every hop is validated, not only the first.
4. **Given** a host that resolves to a permitted address when checked and a forbidden one when connected to, **When** it is fetched, **Then** the connection still does not reach the forbidden address.
5. **Given** a provider that never responds, or responds very slowly, **When** it is fetched, **Then** the attempt is abandoned within a bounded time and the caller receives a clear timeout failure.
6. **Given** a provider returning an unbounded or very large response, **When** it is fetched, **Then** reading stops at a fixed cap and the response is refused.
7. **Given** a provider offering only symmetric or undersized signing keys, or advertising an unsigned algorithm, **When** its key set is read, **Then** it is refused as unusable.
8. **Given** a provider whose keys have rotated, **When** an assertion arrives signed by a key Landfall has not seen, **Then** Landfall refreshes the key set at most once within a cooldown window and refuses if the key is still unknown — a stream of unknown-key assertions cannot be turned into a request flood against the provider or against Landfall.
9. **Given** an organization's provider is unreachable, **When** its people attempt to sign in, **Then** sign-in fails closed with a clear message, sessions already issued continue to work until they expire, and no other organization is affected.
10. **Given** repeated configuration or discovery attempts from one organization or one source, **When** they exceed a threshold, **Then** they are rate-limited.

---

### User Story 4 - A person is one person, however they signed in (Priority: P2)

Someone who registered with an email and password, was later provisioned by their employer's SCIM connector, and later still signed in through their employer's identity provider is one person in Landfall — one profile, one membership, one name in the war room — not three. And the mechanism that makes that true must not be the mechanism that lets one organization's provider claim someone else's account.

**Why this priority**: without it, an SSO rollout at an existing customer silently forks every account, and incident attribution — who said what, who approved what — breaks. It is second only to the isolation property because getting it wrong in the *permissive* direction is an account-takeover primitive.

**Independent Test**: take one person through all three credential paths in sequence and confirm a single profile, a single membership, and one consistent display name throughout; then confirm that a provider asserting an email address it has not verified, or an email in a domain the organization has not proven it owns, does not attach to the existing account.

**Acceptance Scenarios**:

1. **Given** a person with an existing password account, **When** they sign in through their organization's provider with an email the provider marks verified and whose domain that organization has proven it owns, **Then** they reach their existing account and their existing membership, and a new identity is recorded alongside their password one.
2. **Given** the same situation but the provider does **not** mark the email verified, **When** they sign in, **Then** the accounts are not linked automatically, and the person is told how to link them deliberately.
3. **Given** the same situation but the email's domain is not one the organization has proven it owns, **When** they sign in, **Then** the accounts are not linked automatically.
4. **Given** a person linked to an organization's provider, **When** they are removed from that provider and deprovisioned through SCIM, **Then** their membership ends immediately and their identity link is removed.
5. **Given** a person with identities from two different organizations' providers, **When** they use either, **Then** each sign-in resolves only within its own organization and grants only that organization's membership.
6. **Given** a person's display name, **When** their provider supplies one, **Then** it is used, and no raw identifier of any kind — subject, internal identifier, or hash — is ever displayed to a human, consistent with the platform's existing identity guardrail.

---

### User Story 5 - The command-line tool and the hosted connector use the same rules (Priority: P2)

A member of an organization that uses its own identity provider runs `landfall` on their laptop to bring their coding agent into a war room, and — separately — a manager adds Landfall to their assistant app. Both must authenticate the way *their organization* authenticates. Today the command-line tool talks only to Keycloak, hard-coded, which for an external company is now simply wrong.

**Why this priority**: this feature changes authentication for the web application, the command-line tool, and the hosted connector at the same time. Leaving the other two behind means an external company can sign in to the website but not use the tooling — and the tooling is the product's differentiator. It is P2 only because the web path must land first.

**Independent Test**: from an organization configured with its own provider, authenticate the command-line tool end to end and join a war room; confirm the tool never contacts Keycloak. Independently, confirm the hosted connector's sign-in step resolves the same three branches.

**Acceptance Scenarios**:

1. **Given** a member of an organization with its own provider, **When** they authenticate the command-line tool, **Then** they authenticate through their organization's provider and the tool contacts no Landfall-operated identity system.
2. **Given** a member of an organization with no provider, **When** they authenticate the command-line tool, **Then** they authenticate with email and password and it works.
3. **Given** Landfall personnel, **When** they authenticate the command-line tool, **Then** they authenticate through Keycloak.
4. **Given** a credential obtained by the command-line tool, **When** it is presented to the platform, **Then** it is subject to exactly the same organization pinning and refusal rules as a browser session.
5. **Given** the hosted connector's sign-in step, **When** it delegates authentication, **Then** it resolves the same three branches, by the same rules, from the same shared component — there is not a second implementation.
6. **Given** the command-line tool's previously cached credential from before this feature, **When** it is used afterwards, **Then** it either continues to work for its remaining lifetime or produces a clear instruction to re-authenticate — never a silent failure.

---

### User Story 6 - Keycloak stops being a customer-facing system (Priority: P2)

The operator's correction, made literal in the code: the brokering path is removed, the customer-facing settings that fed it are removed, and what remains of Keycloak is reachable only by Landfall's own personnel.

**Why this priority**: without it the wrong path survives beside the right one, and the next person to read the code learns the wrong model. It is deliberately sequenced last so that nothing is removed until its replacement has been demonstrated.

**Independent Test**: confirm the brokering code path no longer exists, that a customer organization cannot cause any write to Keycloak, that a Keycloak-issued token presented for a customer organization is refused, and that Landfall personnel can still sign in.

**Acceptance Scenarios**:

1. **Given** any customer organization's administrator, **When** they save an SSO configuration, **Then** no request whatsoever is made to Keycloak.
2. **Given** a Keycloak-issued credential, **When** it is presented for a customer organization, **Then** it is refused — Keycloak credentials are accepted only for organizations marked as internal Landfall personnel.
3. **Given** Landfall personnel, **When** they sign in, **Then** Keycloak continues to work for them, in the environment where it is deployed.
4. **Given** the `dev` environment, which has no Keycloak, **When** the whole feature runs there, **Then** everything except the personnel branch works, and the personnel branch is cleanly absent rather than broken.
5. **Given** the deprecated brokering identifier stored on organizations, **When** the removal step completes, **Then** it is gone from the schema and from every read path.
6. **Given** the connector's Keycloak-pointed dynamic registration proxy, **When** this feature completes, **Then** it is explicitly marked dead with its replacement named, rather than left as unreachable code.

---

### Edge Cases

- **Two organizations claim the same email domain.** The first to complete verification holds it. A second attempt reports the conflict without naming the holder, and is resolvable only by an operator.
- **A verified domain's DNS record is later removed.** Periodic re-verification notices, the claim moves to a lapsed state, domain-based discovery for it stops, and administrators are notified — but sign-in through the explicit organization address keeps working, because discovery convenience and authentication authority are separate things.
- **A provider stops returning an email address at all.** Sign-in still succeeds for a person whose identity is already linked by subject; it cannot auto-link or auto-provision anyone new.
- **A provider re-uses a subject for a different person** (rare, but real in providers that recycle identifiers). Detected as a subject already linked to a different verified email; treated as a conflict requiring an administrator, never resolved by silently moving the link.
- **An administrator misconfigures the provider and has required SSO.** The owner's break-glass password path remains, and using it is audited and surfaced.
- **An organization's provider is reachable but slow, during an incident.** Sessions already issued keep working; new sign-ins during the outage fail closed with a clear message. Landfall's own availability does not depend on any customer's identity provider.
- **A person's membership is revoked while they hold a valid session.** Authorization checks already run per request against membership, so revocation takes effect on the next request even though the credential has not expired.
- **The same person is a member of two organizations, one with SSO and one without.** They hold two identities and can hold a session for either; a session obtained through one organization's provider is usable only for that organization.
- **Row-level security is inert on `dev`.** Every isolation check specified here must hold with the database enforcing nothing, because that is the environment the feature will actually be demonstrated in.
- **An organization is deleted while a sign-in is in flight.** The callback finds no organization and refuses generically.

## Requirements *(mandatory)*

### Functional Requirements

#### Configuring an organization's identity provider

- **FR-001**: An organization administrator MUST be able to register their organization's own OIDC identity provider by supplying a discovery URL (or an issuer from which it is derived), a client identifier, and a client secret.
- **FR-002**: The platform MUST validate the provider before storing an activated configuration: fetch and parse its discovery document, confirm the issuer matches, and fetch and validate its signing key set. A configuration that fails validation MUST NOT become active.
- **FR-003**: The client secret MUST be written to the platform's dedicated secret store and MUST NOT be persisted in any database column, in any form. Only a reference to the stored secret may be persisted.
- **FR-004**: No read path MUST ever return the client secret, redacted or otherwise.
- **FR-005**: A newly saved configuration MUST begin in a non-activating state and MUST become usable for other people's sign-in only after an administrator completes a successful end-to-end test sign-in through it.
- **FR-006**: Every configuration change (create, activate, disable, delete, secret rotation) MUST produce an audit entry recording actor, organization, action, and outcome, and MUST NOT include the secret.
- **FR-007**: An organization MUST be able to disable or delete its provider configuration, after which its people fall back to whatever other method remains available to them.
- **FR-008**: The platform MUST support at most one active identity provider per organization in this feature; supporting several is explicitly out of scope and recorded as a follow-up.

#### Discovery — routing a person to the right provider

- **FR-009**: The platform MUST support an organization-scoped sign-in entry point at which the organization is explicit and no guessing occurs.
- **FR-010**: The platform MUST support optional email-domain routing at the generic sign-in entry point, and MUST route by domain **only** to organizations that have proven ownership of that domain.
- **FR-011**: Domain ownership MUST be proven by publishing a platform-issued, per-organization, unguessable value in the domain's DNS records, and MUST be re-verified on a recurring schedule.
- **FR-012**: A domain MUST resolve to at most one organization platform-wide. A conflicting claim MUST be refused without disclosing the holder.
- **FR-013**: The domain-routing lookup MUST be rate-limited per source, MUST NOT disclose an organization's name, slug, membership, or existence beyond the fact that the domain has a provider, and MUST return an identical response shape whether or not a match was found beyond the redirect itself.
- **FR-014**: When a domain claim lapses (its DNS record disappears), domain routing for it MUST stop, administrators MUST be notified, and organization-scoped sign-in MUST continue to work.

#### Authenticating

- **FR-015**: The organization a sign-in belongs to MUST be fixed on the server when the sign-in begins, MUST be carried in server-side state that the person cannot alter, and MUST NOT be derived from any value the identity provider returns.
- **FR-016**: The state carried across the round trip MUST be single-use, MUST expire within a short bounded window, and MUST bind the organization, the provider, the requested return destination, and a nonce.
- **FR-017**: The returned assertion MUST be verified against the *organization's own provider's* keys, with issuer, audience, expiry, and nonce all checked, and with the signing algorithm constrained to asymmetric algorithms the provider advertises.
- **FR-018**: On successful verification, the platform MUST issue its own session credential. That credential — not the provider's — MUST be the only credential the platform's interfaces accept.
- **FR-019**: A session credential issued through an organization's provider MUST be pinned to exactly that organization and MUST be refused on any resource belonging to another organization.
- **FR-020**: The session credential MUST record which of the three methods authenticated the person, so that later decisions (including an organization's requirement that SSO be used) can be enforced.
- **FR-021**: Sign-in MUST require an active membership in the organization, unless just-in-time provisioning is enabled for it.
- **FR-022**: Just-in-time provisioning MUST default to off, MUST be an explicit administrator choice, MUST apply only to people whose verified email is in one of the organization's verified domains, and MUST grant only the organization's configured default role.
- **FR-023**: The platform MUST NOT contact an organization's identity provider on a normal, already-authenticated request. Provider contact is limited to configuration, testing, beginning a sign-in, and completing one.

#### Identity resolution and isolation

- **FR-024**: An external subject MUST be resolved only through a record that is keyed jointly by the organization, the provider, and the subject. A subject value MUST NEVER be interpreted as a Landfall internal identifier.
- **FR-025**: Subject uniqueness MUST be scoped to the issuing provider and organization, never global.
- **FR-026**: A person MAY hold several identities — a password, an organization's provider, a provisioning connector, and, for personnel, Keycloak — all resolving to one profile.
- **FR-027**: Automatic linking of a provider identity to an existing account MUST require the provider to assert the email as verified **and** the email's domain to be one the organization has proven it owns. Otherwise linking MUST be a deliberate, authenticated act.
- **FR-028**: A subject already linked to a different person MUST be treated as a conflict requiring administrator resolution and MUST NEVER be silently relinked.
- **FR-029**: Every refusal on the authentication path MUST return a generic, uniform response that does not reveal which condition failed, while the audit record retains the specific reason.
- **FR-030**: Isolation MUST be enforced in the application layer independently of database row-level security, because row-level security is inert on the environment this feature is demonstrated in.

#### Fetching from an organization-supplied URL

- **FR-031**: Only `https` URLs MUST be accepted. A plain-text override MUST exist only for local development, MUST be off by default, and MUST be impossible to enable in a deployed environment.
- **FR-032**: Every outbound fetch to an organization-supplied URL MUST refuse destinations that resolve to loopback, private, carrier-grade NAT, unique-local, link-local (including cloud instance metadata), multicast, or reserved address space.
- **FR-033**: Redirects MUST be bounded in number and every hop MUST be re-validated against the same rules.
- **FR-034**: The address validated MUST be the address connected to, so that a host resolving differently between check and connect cannot reach a forbidden destination.
- **FR-035**: Every such fetch MUST have a bounded connect timeout and a bounded total timeout.
- **FR-036**: Every such response MUST be read under a fixed size cap and MUST be refused if it exceeds it or is not the expected content type.
- **FR-037**: Signing key sets MUST be cached per provider with a minimum and maximum lifetime, and an unknown signing key MUST trigger at most one refresh per provider within a cooldown window.
- **FR-038**: Key sets MUST be refused if they advertise unsigned or symmetric algorithms, or asymmetric keys below the platform's minimum strength.
- **FR-039**: When an organization's provider is unreachable, sign-ins for that organization MUST fail closed; already-issued sessions MUST continue until they expire; and no other organization MUST be affected.
- **FR-040**: Configuration, testing, and discovery endpoints MUST be rate-limited per organization and per source.

#### Requiring SSO, and never locking anyone out

- **FR-041**: An organization MUST be able to require that its members authenticate through its provider, disabling password sign-in for them.
- **FR-042**: That requirement MUST be settable only when the organization's provider is verified and tested, and only by an administrator who has themselves completed a successful sign-in through it.
- **FR-043**: ~~The organization owner MUST always retain a password path as break-glass; it MUST NOT be possible to disable~~ — **AMENDED 2026-08-02 by feature 045 (operator decision).** An organization that has broken its identity provider is recovered by **operator-assisted restoration**, not by a self-service password path. Every such restoration MUST still be audited and surfaced in the organization's security settings.

  *Why this changed*: FR-043 was written assuming the person is already identified when the branch is chosen. Feature 045 makes sign-in **organization-first** — the branch is resolved before anyone authenticates — so `resolveAuthBranch` has no `userId` to compare against `ownerUserId` and structurally cannot grant the owner a password path at that moment. The alternatives all cost more than they buy: asking for an email first turns the screen into an owner-identity oracle probeable with no credential, and an unlisted recovery URL fails on discoverability precisely during an outage.

  *What this costs, stated plainly*: recovery is no longer possible without Landfall. **This is acceptable only while Landfall is pre-customer** — at amendment time no organization has `sso_required = true`, one organization exists, and "operator intervention" means the operator assisting themselves. **It MUST be revisited before the first customer organization sets `sso_required`**, because from that point a broken IdP means a paying customer cannot reach their own incident-response tool and the operator becomes a single point of failure during someone else's outage. See feature 045's FR-006.

  *Unchanged*: FR-060's billing invariant. No billing state may deny access — that is a separate mechanism and is not affected by this amendment.
- **FR-044**: An administrator MUST be able to revoke all active sessions for their organization in one action.

#### Provisioning

- **FR-045**: Provisioning MUST continue to work exactly as it does today, independently of Keycloak.
- **FR-046**: A provisioned person MAY carry the provider's own subject identifier, and when they do, a later sign-in through that provider MUST match them by subject rather than by email.
- **FR-047**: Deprovisioning MUST end membership immediately and MUST remove the corresponding provider identity link.

#### Migration and the fate of Keycloak

- **FR-048**: Existing identity records MUST be migrated into the new identity model without any period in which a person cannot sign in.
- **FR-049**: During a bounded transition window, a Keycloak credential presented for an organization that was previously brokered MUST continue to be accepted, MUST be audited as deprecated on every use, and MUST surface a re-configuration prompt to that organization's administrators.
- **FR-050**: After the transition window, a Keycloak credential MUST be accepted only for organizations explicitly designated as internal Landfall personnel.
- **FR-051**: The per-organization identity-provider brokering path MUST be removed — not disabled — along with the organization-level brokering identifier it maintained.
- **FR-052**: The connector's Keycloak-pointed dynamic client registration proxy MUST be explicitly declared dead, with its replacement named, rather than left in place unreachable.
- **FR-053**: Native email and password MUST remain available to every external organization throughout the entire transition, and an organization MUST NOT be able to remove it before FR-042's conditions are met.

#### Rollout

- **FR-054**: The tenant-provider capability MUST ship behind a platform-level switch that is **off** by default, and MUST additionally be per-organization opt-in.
- **FR-055**: No step of this feature's rollout MUST leave any interface — web, command-line, or connector — able to be reached without authentication, and each step MUST be independently revertible.
- **FR-056**: All three interfaces MUST resolve the three authentication branches through one shared component; a second implementation MUST NOT exist.

#### Commercial packaging — premium gating *(operator decision, 2026-08-01)*

- **FR-057**: The per-tenant identity-provider connection and SCIM provisioning MUST be premium capabilities, gated on the organization's plan entitlements. The entitlement keys are `sso` (the identity-provider connection, its domain claims, and its SSO policy) and `scim` (provisioning). These two capabilities are the **complete** premium surface introduced by this feature.
- **FR-058**: Every other capability MUST remain available on the free tier and MUST NOT be gated by this feature — specifically: organization creation, native email+password registration, login and password reset, invitations, incidents, agents, the war room, the edge bridge, and the mobile connector. A change that gates any of these is a defect against this requirement.
- **FR-059**: The entitlement check MUST be enforced **only on the administrative configuration endpoints** — registering, replacing, revalidating, rotating the secret of, activating, disabling or deleting a provider; claiming, verifying or revoking a domain; changing the organization's SSO policy; and enabling SCIM. It MUST NOT be enforced on the sign-in path (`/auth/discover`, sign-in start, sign-in callback, session issuance, session verification, the CLI handoff), nor on the acceptance of provisioning traffic for an already-enabled connector.
- **FR-060**: When an organization's entitlement lapses, its members MUST continue to be able to complete sign-in through its already-configured identity provider, with no interruption, for as long as that configuration remains unchanged. **No billing state MUST ever be capable of denying a person access to their organization.** This is a hard invariant of the same class as FR-043's break-glass path, and for the same reason: this is an incident-response product, and a lockout arrives at the worst possible moment.
- **FR-061**: A configuration attempt by an organization lacking the entitlement MUST be refused with a clear, actionable, non-5xx response that names the missing capability and the fact that it requires a plan upgrade. It MUST NOT be an authentication failure, MUST NOT be generic, and MUST NOT be an unhandled error — the caller is an authenticated organization administrator for whom specificity is helpful, exactly as in FR-002's validation failures.
- **FR-062**: The gate MUST reuse the platform's existing entitlements component (`libs/entitlements`) and the existing seeded plans. A second gating mechanism MUST NOT be introduced.

### Key Entities

- **Tenant Identity Provider**: an organization's own OIDC provider. Holds the discovery/issuer location, the client identifier, a reference to the client secret in the secret store, the requested scopes, the lifecycle state (draft → verified → active → disabled), when it was last verified, and who configured it. Tenant-scoped. At most one active per organization.
- **Domain Claim**: an organization's assertion of ownership of an email domain, the platform-issued verification value, the verification state, and when it was last confirmed. Globally unique on the domain. Exists only to make domain-based routing safe.
- **User Identity**: the link between one person and one way of proving who they are — a password, an organization's provider, a provisioning connector, or Keycloak. Carries the provider kind, the issuing provider, the subject as that provider stated it, and the organization when the identity is organization-scoped. Unique on the combination, never on the subject alone. **This is the record on which the isolation invariant is enforced.**
- **Sign-in Request State**: the short-lived, single-use, server-side record created when a sign-in begins. Binds the organization, the provider, the return destination, and the nonce. It is what makes the organization un-influenceable by anything the provider returns.
- **Organization** (extended): gains a requirement that SSO be used, a just-in-time provisioning switch, a default role for provisioned people, and a designation of whether it is an internal Landfall personnel organization. Loses its brokering identifier and its write-only provider configuration blob.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator at an external company can take their organization from no SSO to working SSO — configure, validate, test, activate — in under 15 minutes, without contacting Landfall, and without anyone at their company holding a credential in a Landfall-operated identity system.
- **SC-002**: **Zero cross-organization authentications.** Across an adversarial battery of at least twelve collision, replay and confusion cases — covering every case in User Story 2 plus the subject-collides-with-an-internal-identifier and inactive-provider cases — run with the database enforcing no row-level security, the number of cases in which a credential or assertion originating with one organization yields any access to another is **zero**.
- **SC-003**: Every one of the server-side-request-forgery cases in User Story 3 — forbidden address ranges, redirect chains into them, resolution changing between check and connect, oversized responses, absent responses — is refused, with no connection completed to a forbidden destination in any case.
- **SC-004**: A customer identity provider being completely unavailable prevents new sign-ins for that one organization only, and changes nothing about the availability of any other organization or of already-authenticated requests.
- **SC-005**: Zero occurrences of a customer's client secret in any database column, log line, audit record, error message, or API response, verified by direct inspection of each.
- **SC-006**: A person who has used all three credential paths has exactly one profile, one membership per organization, and one display name.
- **SC-007**: After the removal step, zero requests are made to Keycloak on behalf of any customer organization, and zero Keycloak credentials are accepted for one.
- **SC-008**: Every interface — web, command-line, connector — authenticates every request at every step of the rollout; the count of interfaces reachable without authentication at any intermediate step is zero.
- **SC-009**: ~~An organization that has required SSO and then broken its provider configuration can always be recovered by its owner, without operator intervention, in under 5 minutes.~~ — **AMENDED 2026-08-02 by feature 045.** Such an organization is recovered by operator-assisted restoration, which MUST be audited. The sign-in screen MUST show a clear "sign-in unavailable, contact support" state rather than a dead end, a raw error, or a password field that cannot work. See FR-043's amendment note for why, what it costs, and when it must be revisited.
- **SC-010**: The three branches are resolved by exactly one shared component, verified by there being exactly one place in the codebase that decides which branch applies.
- **SC-011**: **A billing lapse never locks anyone out.** For an organization whose `sso` entitlement is removed while it has an active identity provider: the number of its members who can no longer complete a sign-in is **zero**, and the number of its administrative configuration attempts that succeed is **zero** — each refused with a specific, non-5xx, upgrade-actionable response. Verified by a test that performs both halves against the same organization, in that order.

## Assumptions

- **No organization has ever actually been brokered through Keycloak.** `dev` is deployed without Keycloak; `prod` — the only environment that would have it — has never been applied. The migration procedure is specified for correctness, but its expected population is zero, and it should be executed as a verification that this remains true rather than as a data migration.
- **Customer identity providers are OIDC-conformant** and publish a discovery document and a JSON Web Key Set. SAML-only providers are out of scope for this feature and are recorded as a follow-up; an organization with a SAML-only provider uses email and password until then.
- **Native email and password (feature 037) is shipped and is the working default** for external organizations, and remains so.
- **Provisioning (SCIM) is already independent of Keycloak** — a per-organization bearer token and a hand-rolled adapter — and stays that way.
- **Row-level security is inert on `dev`** because that environment connects as a database superuser. Every isolation guarantee here is therefore specified as an application-layer guarantee, with row-level security as defence in depth rather than as the boundary.
- **The platform's secret store exists** (feature 041) and is the correct home for a customer's client secret.
- **Session lifetime remains short** (currently one hour). The relying-party design's revocation delay is bounded by this, and the assumption is load-bearing.
- **Feature 042 owns Landfall-as-an-authorization-server** for the hosted connector. This feature owns the branch resolver 042 delegates to, and does not build an authorization server.
- **Display of raw identifiers remains forbidden** (feature 024/031 identity guardrail); nothing in this feature may surface a subject, an internal identifier, or a hash to a human.

## Out of Scope

- SAML 2.0 federation. OIDC only.
- More than one active identity provider per organization.
- Landfall acting as an OAuth authorization server for third-party applications — that is feature 042.
- Group/role mapping from provider claims into Landfall roles. Roles continue to come from invitations and provisioning.
- Replacing Keycloak for Landfall's own personnel.
- Session revocation driven in real time by the provider (back-channel logout). Revocation is via provisioning and via the organization-wide revoke action.
- Changing the native password mechanism itself.
