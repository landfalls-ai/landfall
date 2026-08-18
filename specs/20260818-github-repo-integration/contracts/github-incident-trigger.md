# Contract: GitHub Incident Trigger (webhook → incident)

**Requirement**: FR-017–FR-020, SC-007, SC-008. Extends the existing multi-source trigger pipeline
(`libs/triggers`, feature 011; `apps/core-api/src/triggers`) with a `github` source, following the
same signature-guard + normalize + route shape already established for PagerDuty/Opsgenie.

## Endpoint

```
POST /o/{slug}/triggers/github
```

- Guarded by a new `GithubWebhookSignatureGuard` — verifies the `X-Hub-Signature-256` header (an
  HMAC-SHA256 over the raw request body, keyed by the connection's `webhookSecretRef`) before
  anything else runs, mirroring `pagerduty-signature.guard.ts`.
- A body-size guard mirrors `pagerduty-body-limit.ts` / `opsgenie-body-limit.ts` — an oversized
  delivery is rejected before parsing.
- Always returns `200` to GitHub once signature-verified, whether or not the event ended up
  creating an incident (GitHub retries on non-2xx; an ignored-but-valid event is not a delivery
  failure) — matching the existing "accepted and ignored" behavior other sources already have for
  a non-actionable event.

## Signature verification outcomes

| Given | Then |
|---|---|
| Valid signature, matches a connected tenant's `webhookSecretRef` | Proceeds to event-type routing. |
| Missing or non-matching signature | `401`; delivery recorded via the existing `webhook-rejection-audit.ts`; **no incident is ever created or modified** (FR-018, SC-008). |
| Signature valid, but no connection can be resolved for the delivery (e.g. installation was disconnected after GitHub queued the delivery) | `404`; same rejection-audit path — GitHub's own retry/backoff handles eventual delivery loss gracefully; this is not a security failure, so it is logged distinctly from a signature mismatch. |

## Event-type routing (FR-017)

| GitHub event | Routed when | Ignored when |
|---|---|---|
| `code_scanning_alert` (action: `created`/`reopened`) | `'code_scanning_alert'` is in the connection's `enabledEventTypes` and the alert's severity meets the tenant's configured floor (default: `critical`/`high`) | Event type not enabled, or below the severity floor |
| `secret_scanning_alert` (action: `created`/`reopened`) | `'secret_scanning_alert'` enabled | Not enabled |
| `dependabot_alert` (action: `created`/`reopened`) | `'dependabot_alert'` enabled and severity meets the floor | Not enabled, or below the floor |
| `workflow_run` (action: `completed`, `conclusion: 'failure'`) | `'workflow_run_failed'` enabled AND the `(owner, repo, workflow_file)` matches an entry in `deployCriticalWorkflows` | Workflow not marked deploy-critical, even if the event type is otherwise enabled |
| Anything else (`push`, `pull_request`, `issues`, `star`, …) | Never | Always — accepted (200) and dropped without further processing |

A routed event is normalized into a `CanonicalTrigger{ source: 'github', ... }` (`data-model.md`
§8) and handed to the existing `TriggersService` entity-resolution + severity + similarity +
incident-creation path unchanged — this contract governs only how a GitHub delivery becomes a
`CanonicalTrigger`, not what happens after (that part is already specified by the existing
multi-source trigger feature and is deliberately not re-specified here).

## Deduplication

Two deliveries for the same underlying issue (a re-delivered webhook, or several
`workflow_run_failed` events from repeated retries of the same failing workflow) MUST NOT create
two incidents. This is the existing similarity/dedup behavior (`libs/triggers/src/similarity.ts`)
applied unchanged to `source: 'github'` triggers — no GitHub-specific dedup logic is introduced;
the entity + signal + time-window heuristic that already prevents duplicate Datadog/PagerDuty
incidents applies identically here.

## Independence from code-browsing access

Enabling `enabledEventTypes` requires a `github` connection to exist (§1 of `data-model.md`), but
is otherwise independent of whether `source:read` code-browsing is granted to agents for that
connection — an admin may enable triggering without browsing, or browsing without triggering (spec
edge case). The webhook endpoint itself never calls back into the `SourcePlugin`/browsing path;
it only reads the payload GitHub already pushed.

## Read-only guarantee

Nothing in this contract ever calls a GitHub write endpoint. The endpoint receives pushed data; it
does not poll, does not acknowledge/resolve the alert on GitHub's side, and does not comment. This
holds even though the GitHub App additionally requests read scopes for security-alert and Actions
data beyond the code/contents scopes `github-signal-plugin.md` already covers — every added scope
is `*:read`, per this spec's Assumptions.
