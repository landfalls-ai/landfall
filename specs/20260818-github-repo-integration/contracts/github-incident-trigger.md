# Contract: GitHub Incident Trigger (webhook → incident)

**Requirement**: FR-017–FR-020, SC-007, SC-008. Extends the existing multi-source trigger pipeline
(`libs/triggers`, feature 011; `apps/core-api/src/triggers`) with a `github` source, following the
same signature-guard + normalize + route shape already established for PagerDuty/Opsgenie.

**Revised 2026-08-18 post-review**: the original version of this contract specified a per-tenant
webhook route/secret, a 404-on-unresolvable-tenant response, and cited `similarity.ts` as the
dedup mechanism. All three were wrong against the live PagerDuty precedent this feature is supposed
to be following. Corrected below (research D8).

## Endpoint

```
POST /triggers/github
```

**One route, platform-wide** — not `/o/{slug}/triggers/github`. A GitHub App has exactly one
webhook URL and one webhook secret, configured once on the App itself; GitHub has no mechanism to
call a per-tenant URL. This matches the existing top-level `/triggers/pagerduty/:slug`-style prefix
in spirit, except there is no `:slug` segment at all here — GitHub never sends one, so the tenant is
resolved from the payload instead (below).

- Guarded by a new `GithubWebhookSignatureGuard` — verifies the `X-Hub-Signature-256` header (an
  HMAC-SHA256 over the raw request body, keyed by the **platform-level** App webhook secret in
  `SecretsBackend` — the same tier as the App's private key, research D2) before anything else
  runs, mirroring `pagerduty-signature.guard.ts`'s structure.
- A body-size guard mirrors `pagerduty-body-limit.ts` / `opsgenie-body-limit.ts` — an oversized
  delivery is rejected before parsing.
- **Tenant resolution happens after signature verification**, from `payload.installation.id`,
  looked up against the `installationId` stored on `github` connections (`data-model.md` §1) — an
  `installation.id` with no matching connection is a distinct internal case from a signature
  mismatch, but is surfaced to GitHub identically (see below).
- Always returns `200` to GitHub once signature-verified, whether or not the event ended up
  creating an incident (GitHub retries on non-2xx; an ignored-but-valid event is not a delivery
  failure) — matching the existing "accepted and ignored" behavior other sources already have for
  a non-actionable event. GitHub's own `ping` event (sent once when the webhook is first configured)
  is one such always-ignored, always-200 case.

## Signature verification outcomes

| Given | Then |
|---|---|
| Valid signature | Proceeds to `installation.id` lookup, then event-type routing. |
| Missing or non-matching signature | Uniform `401`; delivery recorded via the existing `webhook-rejection-audit.ts`; **no incident is ever created or modified** (FR-018, SC-008). |
| Valid signature, but `installation.id` matches no connected tenant (e.g. connection was disconnected in Landfall after GitHub queued the delivery) | The **same uniform `401`** as a bad signature — not a `404`. `pagerduty-signature.guard.ts` states this exact invariant explicitly and forbids "improving" it into a distinguishing code: returning a different status for "bad signature" vs. "unknown tenant" turns the endpoint into an oracle for enumerating which installations/orgs are connected. The distinct reason (`bad-signature` vs. `unknown-installation`) is recorded only in `webhook-rejection-audit.ts`, never in the HTTP response. |

## Event-type routing (FR-017)

| GitHub event | Routed when | Ignored when |
|---|---|---|
| `code_scanning_alert` (action: `created`/`reopened`) | `'code_scanning_alert'` is in the connection's `enabledEventTypes` and the alert's severity meets the tenant's configured floor (default: `critical`/`high`) | Event type not enabled, or below the severity floor |
| `secret_scanning_alert` (action: `created`/`reopened`) | `'secret_scanning_alert'` enabled | Not enabled |
| `dependabot_alert` (action: `created`/`reopened`) | `'dependabot_alert'` enabled and severity meets the floor | Not enabled, or below the floor |
| `workflow_run` (action: `completed`, `conclusion: 'failure'`) | `'workflow_run_failed'` enabled AND the `(owner, repo, workflow_file)` matches an entry in `deployCriticalWorkflows` | Workflow not marked deploy-critical, even if the event type is otherwise enabled |
| `installation` (action: `deleted`), `installation_repositories` (action: `removed`, covering all tenant-granted repos) | Always — but as a **connection-state transition**, never an incident trigger | Never ignored; transitions the connection to `disconnected` and evicts any cached token (closes the "next health check" gap the original contract left, satisfies SC-006 faster) |
| `ping` (webhook setup/test) | Never routed | Always — accepted (200), acknowledged, no incident, no connection-state change |
| Anything else (`push`, `pull_request`, `issues`, `star`, …) | Never | Always — accepted (200) and dropped without further processing |

A routed security/workflow event is normalized and handed to the existing
`TriggersService` entity-resolution + severity (`resolve.ts`, new `github` arm — research D8(b)) +
incident-creation path, stamped with `source: 'github'` on `TriggerSourceSchema`
(`libs/contracts/src/trigger-events.ts` — **not** `libs/triggers/src/types.ts`'s `TriggerSource`,
which is a separate vocabulary that does not type the actual `incident.triggered` payload; see
research D8(b)) — this contract governs only how a GitHub delivery becomes that normalized trigger,
not what happens after.

## Deduplication (corrected — `externalRef`, not `similarity.ts`)

The original version of this contract claimed `libs/triggers/src/similarity.ts` prevents duplicate
incidents from a redelivered webhook. Checked against source: `similarity.ts` is a pure **ranking**
function (`findSimilarIncidents`, surfaced at `GET /o/:slug/incidents/:id/similar` as a
human-facing suggestion) — it creates nothing and suppresses nothing. The actual mechanism, matching
what PagerDuty and Opsgenie each already do explicitly for their own source:

Every routed delivery is stamped `externalRef: { system: 'github', deliveryId: <the
X-GitHub-Delivery header>, id: <alert node_id | workflow_run id> }` on the resulting
`incident.triggered` event. Before creating an incident, the controller performs the same JSONB
`externalRef` lookup `PagerDutyWebhookService` already runs (`payload->'externalRef'->>'deliveryId'`
/ `->>'id'` over existing `incident.triggered` events) — a match means "already handled," and the
delivery is accepted (200) and ignored rather than creating a second incident. No new table; this
reuses the exact mechanism PagerDuty established, applied to GitHub's own delivery/alert
identifiers.

## Independence from code-browsing access

Enabling `enabledEventTypes` requires a `github` connection to exist (§1 of `data-model.md`), but
is otherwise independent of whether the agent's code-browsing access to that connection is actually
exercised — an admin may enable triggering without browsing, or browsing without triggering (spec
edge case); there is no separate grant to toggle either way, since both ride the same connection
existing (`offers(source)`, research D10). The webhook endpoint itself never calls back into the
`SourcePlugin`/browsing path;
it only reads the payload GitHub already pushed.

## Read-only guarantee

Nothing in this contract ever calls a GitHub write endpoint. The endpoint receives pushed data; it
does not poll, does not acknowledge/resolve the alert on GitHub's side, and does not comment. This
holds even though the GitHub App additionally requests read scopes for security-alert and Actions
data beyond the code/contents scopes `github-signal-plugin.md` already covers — every added scope
is `*:read`, requested as an install-time-optional permission set (research D6/W1) so a tenant can
decline security-alert read while still using code-browsing. A `secret_scanning_alert` payload is
redacted (secret type/repo/alert URL retained, matched-secret location/fragment dropped) before it
is persisted onto an incident timeline readable by every room participant (research D6/W1).
