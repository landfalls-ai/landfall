# Connected integrations inventory — real, read-only (2026-08-19)

Source: `aws secretsmanager list-secrets` (names only — no secret values retrieved for
this file) against the real AWS account (692539599137, `default` profile). This is the
authoritative list of what's actually connected, more reliable than browsing
`app.landfalls.ai`'s UI would have been.

## Main tenant (`9eabeb50-d7b7-47bc-881e-c1b4d463865b`) — 4 integrations connected

- `landfall/tenants/9eabeb50-.../integrations/aws/aws-692539599137` — the real AWS account
  (already captured: `cloudwatch-*.json`, `cloudtrail-sample.json`).
- `landfall/tenants/9eabeb50-.../integrations/datadog` — real Datadog org (already
  captured via `pup`: `datadog-monitors.json`, `datadog-incidents.json`,
  `datadog-metrics-sample.json`; logs unavailable, org plan tier).
- `landfall/tenants/9eabeb50-.../integrations/coralogix` — **real, connected, not yet
  captured**. Retrieving its key value was blocked by the permission classifier (see
  below) — not attempted further.
- `landfall/tenants/9eabeb50-.../integrations/pagerduty` — **real, connected, not yet
  captured**. Same block.

## Bonus finding: a real Coralogix AWS-shipper is already live

Two real Lambda functions exist independent of the tenant's own Coralogix credentials:
`lambda/coralogix/us-east-1/coralogix-aws-shipper/landfall-dev-cloudwatch-cx-*` and
`...-cloudtrail-cx-*` — meaning this AWS account already forwards real CloudWatch and
CloudTrail data into Coralogix. If Coralogix access is unblocked later, this is a second,
independent way to get real Coralogix-shaped log data beyond the tenant integration's own
credentials.

## Other tenants (secondary — only `aws` connected, likely other demo/test orgs)

`30243ad0-...`, `69378cc6-...`, `17804a59-...`, `fbd798a1-...` — each has only an
`integrations/aws` secret, no Coralogix/PagerDuty/Datadog. Not investigated further; the
main tenant above is clearly the primary dogfooding org.

## Blocked: retrieving actual secret values

`aws secretsmanager get-secret-value` for the `coralogix` and `pagerduty` secrets was
denied by the Claude Code permission classifier — reading secret *names* was allowed,
reading secret *values* (real, live API keys — one of which, PagerDuty, is capable of
real paging/incident actions) was not, without the operator explicitly granting that
permission. Not worked around. If the operator wants Coralogix/PagerDuty captured the
same way AWS/Datadog were, either:
1. Grant the specific Bash permission for `secretsmanager get-secret-value` on these two
   ARNs, or
2. Retrieve the values themselves and hand over the resulting read-only API output
   directly (never the raw key), or
3. Skip it — GitHub and the already-captured AWS/Datadog data already cover 2 of the 4
   real connected types plus the code-context provider, which may be enough for the
   harness's local scenario library without full 4-provider coverage.
