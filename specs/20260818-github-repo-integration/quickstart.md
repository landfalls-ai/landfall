# Quickstart: GitHub Source Control Integration

Manual/exploratory validation once implemented — mirrors the spec's acceptance scenarios.
Automated coverage lives in `tasks.md`'s test tasks; this is the fast, human-runnable check.

## Prerequisites

- A Landfall tenant with an org admin session.
- A GitHub organization you can install a GitHub App into (a disposable test org is fine).
- An incident (real or simulated, per the LocalStack scenario harness — PRODUCT_PLAN §13) whose
  alerting service you're prepared to map to a repo.

## 1. Connect GitHub (User Story 1)

1. As the org admin, open **Settings → Integrations → GitHub** and start "Connect to GitHub".
2. Complete GitHub's own App-install flow; choose "all repositories" or select a few test repos.
3. Back in Landfall, confirm the connection shows `connected` and lists exactly the repos you
   granted — not the whole org if you scoped it narrower.
4. Add a service→repo mapping, e.g. `checkout-service → your-org/checkout-service`.

**Expect**: connection completes in well under 5 minutes (SC-001); the repo list matches GitHub's
own grant exactly.

## 2. Agent browses code during an incident (User Story 2)

1. Open (or start) a war room on an incident referencing `checkout-service`.
2. Ask the investigator agent to look for a specific error string or function name from the
   alert's stack trace.
3. Confirm the agent's response cites real file paths from the mapped repo (and, as a follow-up
   step, the specific matching line within a file — code search itself returns file-level matches
   only, per research D12), not a generic "I don't have access to your code" answer.
4. Ask for recent commits or open PRs on that repo; confirm real, current data comes back
   (author, message, timestamp).

**Expect**: no manual GitHub lookup was needed to get this context into the room (SC-002).

## 3. Deploy-to-commit correlation (User Story 3)

1. Using a known deploy marker (a commit SHA or a timestamp window around a recent release of the
   mapped service), ask the agent what changed in that deploy.
2. Confirm it returns the actual commits/PRs in that window, and that requesting a diff on one of
   them returns real file-level changes.
3. Pick a file/line implicated by the incident's stack trace; ask for blame; confirm it returns a
   real commit/author/PR attribution.

**Expect**: the correlated commit list appears within about 2 minutes of asking (SC-005).

## 4. Findings link to GitHub (User Story 4)

1. Have the agent post a finding based on what it found above.
2. In the war room timeline, confirm the finding is visibly labeled as a source-control finding
   (distinct from infra findings) and carries a well-formed link pinned to the exact commit
   SHA/PR/file/line it's based on.
3. Have the agent propose a code fix; confirm it's recorded as a proposal (not executed) and names
   the exact file/line.

**Expect**: the link is specific and SHA-pinned — never a vague "see the code" reference (SC-003).

## 5. Governance and revocation (User Story 5)

1. As the admin, open the connection's detail page; confirm it shows the exact repo scope and
   confirms read-only access.
2. Open the audit log; confirm the searches/reads/diffs/blames from steps 2-3 are listed,
   attributed to the acting agent and the incident.
3. Disconnect the integration. Immediately try another agent code request against the same
   incident; confirm it now fails cleanly (not silently, not with stale data).

**Expect**: revocation is total and near-immediate (SC-006); across every step above, zero writes
of any kind appear in the audit trail (SC-004).

## 6. GitHub opens an incident on its own (User Story 6)

1. As the admin, on the connection's settings, enable incident-triggering for
   `code_scanning_alert` on your test repo (leave other event types off).
2. From GitHub, trigger a qualifying event (e.g. create a test code-scanning alert, or use
   GitHub's webhook redelivery tooling against the App's one platform-wide webhook endpoint,
   `POST /triggers/github` — not a per-tenant URL; the delivery's `installation.id` is what ties it
   back to your tenant).
3. Confirm a new incident appears in Landfall within about a minute, correctly attributed to the
   repo/service, with the original GitHub alert visible as its opening context — with no human
   having created it.
4. Redeliver the same event (or send a near-duplicate); confirm it does **not** create a second
   incident.
5. Send a request to the same webhook endpoint with a deliberately wrong signature (e.g. via
   `curl` with a bogus `X-Hub-Signature-256`); confirm it's rejected and appears in the rejection
   audit log, and confirm no incident was created from it.
6. Send a GitHub event type that isn't enabled (e.g. a plain `push`); confirm it's accepted (200)
   and silently ignored — no incident, no error.

**Expect**: SC-007 (opens within ~1 minute, zero human action) and SC-008 (zero incidents from a
failed-signature delivery) both hold.

## 7. Docs coverage (constitution v1.2.0 integration requirements)

1. On the public docs site, confirm `Integrations → GitHub` exists with a screenshot walkthrough
   of the connection flow (not text-only).
2. Confirm `Triggering Integrations → GitHub` exists as its own section, distinct from the
   connection guide, listing exactly the event types from step 6 above.
3. Confirm a single `Architecture → Integrations` page exists and mentions GitHub's connector,
   dynamic agent-access, and incident-triggering model as part of the shared description (not a
   forked, GitHub-only architecture page).

## 8. Regression check for tenants without GitHub connected

1. Open an incident in a tenant with no GitHub connection (or on a service with no repo mapping).
2. Confirm the agent still investigates normally using existing infra/telemetry tools, and states
   plainly that no code context is available rather than erroring or stalling.

**Expect**: zero behavior change for non-adopting tenants (FR-014).
