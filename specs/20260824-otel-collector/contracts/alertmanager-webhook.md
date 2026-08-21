# Contract: Alertmanager Incident-Trigger Webhook

> **Corrected 2026-08-21** (mandatory senior design review). The original version described an SSM
> `SecureString`-at-boot credential, dedup "via `multi-source.service.ts`", and a `401`/`202`
> response table that partly contradicted the precedent it cited. Corrected against
> `apps/core-api/src/triggers/opsgenie-webhook.{guard,controller}.ts`, `pagerduty-secrets.ts`,
> `triggers.service.ts` and `webhook-rejection-audit.ts`.

## Endpoint

`POST https://api-dev.landfalls.ai/triggers/alertmanager`

Publicly reachable (per spec.md FR-008a) — the same address a real external customer's own
Prometheus/Alertmanager deployment would call. Not gated by network location; gated by the
shared secret below.

**No `:slug` path segment**, unlike `POST /triggers/pagerduty/:slug`. The secret itself resolves
the organization (below), which is what makes a presented secret intrinsically bound to exactly one
tenant and unable to act cross-tenant.

## Authentication

A per-organization shared secret in a custom request header — Opsgenie's model
(`opsgenie-webhook.guard.ts`), **not** PagerDuty's HMAC model, which Alertmanager cannot produce.
Alertmanager sets the header through its receiver's `http_config`.

Header: `x-landfall-alertmanager-secret` (lower-case; Node normalizes header names, and the
existing guard indexes `request.headers` with the lower-case literal).

Order of checks, which is the contract and not an optimization:

1. Header present and non-empty — pure string work, no I/O.
2. Length within a hard cap (the Opsgenie guard uses 4096; issued secrets are 64 hex chars) — pure
   string work, no I/O.
3. SHA-256 of the presented value — pure CPU, no I/O.
4. `resolveOrgByAlertmanagerSecretHash(prisma, hash)` — **one** indexed read, through a
   `SECURITY DEFINER` helper. A bare `organization.findFirst` here is a pre-tenant read that
   matches zero rows under the FORCE-RLS `landfall_app` role and would reject every delivery.

Secret lifecycle: 32 random bytes, only the SHA-256 hex digest persisted on the organization row,
raw value returned exactly once by the issuing endpoint and never readable afterwards; re-issuing
overwrites with no dual-valid window. Audited as `trigger.alertmanager_webhook_secret.issued` —
the audit entry records that a secret was issued, never which one. This mirrors
`TriggersService.issueOpsgenieWebhookSecret` exactly.

**There is no SSM-at-boot trigger secret in this codebase.** The only two real patterns are this
one (secret hash on the organization row) and PagerDuty's (secret on a per-tenant integration
connection, read through `ConfigStore` / feature 041's `SecretsBackend`, cached 60s). Neither
reads SSM directly.

## Rejections

Every authentication failure returns the byte-identical, reason-free `401 {"error":"unauthorized"}`
— a missing header, a malformed one, and a well-formed secret matching no organization are
indistinguishable on the wire. Anything else makes this endpoint an oracle for which organizations
exist. The reason is recorded via
`WebhookRejectionAudit.record('alertmanager', reason, sourceIp, metadata)` and never returned.

Fails closed: an organization with a NULL secret hash refuses every delivery, which is also the
default state — the route is inert until someone issues a secret.

## Request body

Alertmanager's own standard `webhook_configs` payload (schema version `4`); see `data-model.md`'s
`AlertmanagerWebhookPayload`. This feature defines no custom schema.

A route-scoped JSON body parser must be registered in `apps/core-api/src/main.ts` ahead of the
global 12 MB one (see `apps/core-api/src/triggers/opsgenie-body-limit.ts` and
`webhook-body-limit.ts`'s `jsonWebhookRequestMatcher`). A guard can only refuse bytes Express has
already buffered; the route-scoped parser is what actually bounds them.

## Response table

Every **authenticated** answer is 2xx. Alertmanager retries a non-2xx with backoff, so a 4xx for
anything except a genuine credential failure turns a payload we simply don't act on into a retry
storm. This mirrors `opsgenie-webhook.controller.ts`'s own reasoning exactly.

| Status / body | Condition |
|---|---|
| `401 {"error":"unauthorized"}` | The guard, uniform for every rejection cause. The only non-2xx this route produces from a credential decision. |
| `202 {"outcome":"opened","incidentId":…,"workspaceUrl":…}` | `status: "firing"` and no open incident carries this `groupKey`. |
| `202 {"outcome":"attached","incidentId":…,"workspaceUrl":…}` | `status: "firing"` and an open incident already carries this `groupKey`. Writes no second incident. |
| `202 {"outcome":"ignored"}` | `status: "resolved"`; an unrecognized `version`; a body the normalizer refused; or a body with no usable `groupKey`. One constant, so the shapes cannot drift apart. |
| `503` | A genuine Landfall-side failure — the one case where "please send it again" is the honest answer. |

## Pipeline

`status: "firing"` reaches `TriggersService.ingestAlertmanager(normalized, org, externalRef)`,
which delegates to the same private `ingest()` core every other source uses: one
`incidents.create()`, then `incident.triggered` at seq 0 (carrying `source: 'alertmanager'`,
`ingest: 'alertmanager'`, and the `externalRef`) and `severity.proposed` at seq 1, then the audit
entry. Nothing new is created for this source — which is the point, and is also what gives it
Principle IV's provenance for free.

Severity comes from `resolveTrigger()` → `resolveSeverity()`, which **requires** an explicit
`if (trigger.source === 'alertmanager')` arm in `apps/core-api/src/triggers/resolve.ts`. That
function's fall-through is the CloudWatch branch, so omitting the arm does not fail loudly — it
silently resolves Alertmanager alerts with CloudWatch alarm semantics.

## Non-goals

- No remediation actions are triggered by this endpoint — it only ever opens/attaches an incident
  (Principle V: agents and automation propose, humans approve; this endpoint does not even
  propose).
- No incident status change on `resolved`. If a resolution signal should be visible, follow the
  Opsgenie precedent and append a distinct timeline event; that story's FR-008 explicitly forbids
  the status change.
