# Quickstart: Verifying Real-Account Investigation Fidelity

This feature has no user-facing UI or config to exercise — it's an internal investigation-
quality fix. Verification is behavioral, at three points:

## 1. Sandbox behavior is unchanged (regression check)

1. `pnpm dev:up` (brings up LocalStack + the seeded starter sandbox AWS connection).
2. Run the built-in CloudFront-5xx demo scenario end to end (via the local harness:
   `pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx`, or the real UI
   flow — declare an incident against the seeded sandbox org).
3. Confirm: the investigation still resolves `cloudfront/5xxErrorRate`,
   `cloudfront/errorlogs`, etc. exactly as before — same widgets, same data source, no
   regression. This is SC-004.

## 2. Real-account canonical-key gating

1. Connect a test org to a real (non-LocalStack) AWS account — i.e. a connection whose
   `endpoint` field is left blank in the AWS integration wizard.
2. Trigger an investigation whose opening scope would previously have offered one of the
   six `LIVE_RESOURCES` keys (or the `live-resource-catalog.ts` equivalents).
3. Confirm: the diagnosis agent's opening prompt lists no canonical demo-scenario resource
   handles for this org (already true today per `specs/20260822-beacon-core-loop-hardening`
   R1 — confirm no regression). Additionally, exercise a direct claim-verification /
   chat-reaction re-read and an `add_widget` build naming one of the canonical keys
   explicitly, and confirm neither silently resolves against sandbox-shaped defaults — both
   degrade to the same "no such resource"/unresolved outcome any other unrecognized key gets
   (SC-001).
4. Force a not-found response from a real, named log-group read (e.g. name a log group that
   doesn't exist) and confirm the agent's next relevant tool call is `discover_log_groups`
   rather than an identical repeat of the same read (SC-002).

## 3. Coralogix query example

1. Connect a test org to a real Coralogix account.
2. Confirm the diagnosis agent's opening prompt (or a direct read of
   `CoralogixPlugin.operations()`) shows a complete example query string under the `query`
   capability, not just per-field hints.
3. Send that exact example query to the real Coralogix account (directly, or via a live
   investigation) and confirm a 2xx response, not a 400 (SC-003).

## Rollback

Every change in this feature is additive/narrowing (a new read-only check, one descriptor
string, one prompt sentence) — reverting any single commit independently restores prior
behavior with no data migration involved.
