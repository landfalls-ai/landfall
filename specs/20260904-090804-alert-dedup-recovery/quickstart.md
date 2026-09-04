# Quickstart: verifying alert dedup and recovery

Worktree: `~/WorkSpace/landfall-worktrees/20260904-090804-alert-dedup-recovery`.

## Unit

```bash
pnpm nx run-many -t test,typecheck,lint -p core-api contracts scribe warroom-ui web docs
```

New cases: `normalize-datadog.spec.ts` (identity with and without `alert_id`, kind from
transition and from type, tags sorted), `normalize-cloudwatch.spec.ts` (ARN identity, fallback,
OK/ALARM/INSUFFICIENT_DATA kinds), `triggers.service.dedup.spec.ts` (decision table with a fake
incidents service), renderer cases for the two new system lines, scribe timeline kinds.

## Integration (Testcontainers)

```bash
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand apps/core-api/test/integration/trigger-dedup.integration-spec.ts
```

Drives `POST /triggers` (served in dev by the `trigger-ingest` process) with a real ingest token:
trigger → 201 opened; same body with the same `event_id` → 200 attached and nothing appended
(replay); a new `event_id` → one `trigger.repeated`; no `event_id`, unchanged body twice → two
repeats; recovery → 200 recorded and one `trigger.recovered`, status unchanged;
recovery for an unknown alert → 200 ignored; re-trigger → attached; resolve the room by a human,
trigger again → 201 opened as a new incident; CloudWatch ALARM/OK/ALARM cycle; two concurrent
first deliveries → one incident; other sources' existing specs untouched.

## Browser (stubbed bundle)

`apps/web/test/e2e/alert-recovery.e2e.ts`: a room whose timeline has a trigger, two repeats and a
recovery shows the three system lines in chat, the Status page header line and the recovery in the
live feed.

## On dev after merge

1. Send a Datadog-shaped body to `https://api-dev.landfalls.ai/triggers` twice with the operator
   organization's ingest token (issued from Settings) and confirm `opened` then `attached`; send
   the recovery shape and confirm `recorded`; open the room on `app.landfalls.ai` and read the
   three lines.
2. Run the cleanup: `pnpm exec ts-node tools/archive-duplicate-alert-incidents.ts --org landfall
   --dry-run` (token from `~/.config/landfall/credentials.json`, the Go CLI's cache, or
   `LANDFALL_TOKEN`), review, then without `--dry-run`; the overview's open count (which no longer
   counts archived rooms) drops to the distinct situations; run again and confirm nothing archives.
3. Read the three docs pages on `docs.landfalls.ai`.
