# Quickstart: Service Extraction Roadmap (local)

Prereqs: `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate` (unchanged).

## Legacy mode (default — everything as today)

`pnpm nx serve core-api` with no new env vars: gateway in-process, sweeps+relay in-process, diagnosis inline, base64 uploads. Nothing changes until you opt in.

## Extracted mode (all four processes)

```bash
# terminal 1 — API without background roles, remote realtime, queued diagnosis
BACKGROUND_ROLES=none REALTIME_MODE=remote DIAGNOSIS_EXECUTION=queue \
ARTIFACT_DIRECT_UPLOAD_ENABLED=true pnpm nx serve core-api

# terminal 2 — worker owning diagnosis + relay + sweeps (core-api entrypoint, F13)
BACKGROUND_ROLES=diagnosis,relay,sweeps,reactors pnpm nx run core-api:serve-background-worker

# terminal 3 — public webhook surface
pnpm nx run core-api:serve-trigger-ingest

# terminal 4 — realtime gateway
REALTIME_MODE=remote pnpm nx run core-api:serve-realtime-gateway
```

Verification tour:
1. `curl localhost:<each>/health/ready` → all four ready.
2. Open the app, declare an incident → investigation starts via the queue (watch background-worker logs), steps stream to the war room through the gateway.
3. Kill core-api mid-run (Ctrl-C, restart) → run concludes anyway; war-room socket stays connected (it's on the gateway).
4. POST a signed webhook to trigger-ingest's port while core-api is down → incident opens on core-api restart-free (ingest writes directly).
5. Share an artifact from the web UI → grant + direct PUT + finalize; timeline event identical to the base64 path.
6. Local harness still passes: `pnpm nx run diagnosis-agent:local-harness -- --scenario=<key>` (runs against whichever mode env selects; one invocation at a time per the Ollama constraint).

Rollback drill (SC-008): unset the env vars, restart core-api only → today's behavior, other three processes idle harmlessly.
