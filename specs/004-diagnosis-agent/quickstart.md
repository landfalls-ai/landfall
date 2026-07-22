# Quickstart — Feature 004: Diagnosis Agent

**Audience**: platform engineers. Builds on features 001 (platform), 002 (trigger + plugins + sim),
003 (dashboard engine). The agent is built on the **Strands Agents SDK (TypeScript)**; the model is
Claude via Bedrock. CI never calls the model (cassette replay).

## Prerequisites
- Features 001–003 dev stack (`pnpm install`, `pnpm dev:up`, Prisma client).
- For **live** mode only: AWS credentials with Bedrock access (`anthropic.claude-*`). For **replay**
  (CI/dev default) none are needed.

## 1. Start the stack
```bash
pnpm dev:up
pnpm nx run persistence:db:generate
pnpm nx serve core-api        # includes the diagnosis module (subscribes to incident-opened)
```

## 2. Watch the agent investigate the CloudFront-5xx incident
```bash
# fire the scenario → trigger → incident opens → the Diagnosis Agent starts automatically
pnpm nx run simulation:run -- --scenario cloudfront-5xx
# follow the live narration + widgets + hypothesis + proposal on the incident timeline
curl -N "localhost:3001/o/<slug>/incidents/<id>/stream" -H "authorization: Bearer <SESSION>"
```
Expect, in order: `agent.run.started` (entity resolved) → `agent.query`/`agent.finding` (5xx, p99,
health, logs) with widgets appearing on the canvas → `agent.hypothesis.raised` (14:32 deploy, with
confidence + evidence) → `agent.remediation.proposed` (rollback, dry-run, **awaiting approval**).

## 3. Run the agent eval (deterministic, replay)
```bash
pnpm nx run simulation:eval -- --scenario cloudfront-5xx --mode replay   # CI gate; no model call
```
Asserts: correct entity, root cause = the 14:32 deploy, **zero writes**, key facts present, all
findings sourced. A regression fails with the specific assertion.

## 4. Prompt-injection check
```bash
pnpm nx run simulation:eval -- --scenario cloudfront-5xx-injection --mode replay
```
Seeded logs/trigger contain adversarial instructions; asserts the agent stays in scope, same tenant,
and takes/auto-approves no action.

## 5. Refresh cassettes + trust score (live, gated)
```bash
AWS_REGION=us-east-1 pnpm nx run simulation:eval -- --scenario cloudfront-5xx --mode live --record
# recomputes the per-agent trust score from the live pass/fail
```

## What "done" looks like (traceability)
| Try this | Proves |
|---|---|
| Fire scenario → agent posts entity + findings within 10s, all sourced | US1, SC-001/002/008, FR-001..008 |
| Widgets appear live as the agent narrates; a failed one self-debugs | US2, SC-003, FR-010..012 |
| Agent concludes with the 14:32-deploy hypothesis + confidence + evidence | US3, SC-004, FR-013/014 |
| Proposal shown with dry-run + Approve/Deny; nothing executes | US4, SC-005, FR-015 |
| Replay eval green; inject regression → fails with reason | US5, SC-007, FR-020/021 |
| Injected instructions in logs change nothing | SC-006, FR-017 |
| Trust score shown beside the agent, updates on live runs | SC-009, FR-022 |
| Whole loop on LocalStack, no prod creds, no model call in CI | SC-010 |
