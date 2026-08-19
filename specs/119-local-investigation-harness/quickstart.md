# Quickstart: Local Investigation & Validation Harness

## Prerequisites (the harness fails fast, per FR-016, if these aren't met)

1. Local dev stack up: `pnpm dev:up` (Postgres, Valkey, NATS, Keycloak, OpenFGA, MailHog,
   stripe-mock, LocalStack).
2. Local Ollama running with a pulled model, and `core-api` configured for it (`.env`:
   `OLLAMA_MODEL`, `OLLAMA_BASE_URL`; `LANDFALL_AGENT_PROVIDER` unset/`ollama`).
3. `core-api` serving (`pnpm nx serve core-api`) — the harness talks to its real HTTP API
   (research.md R2), it does not boot the service itself.
4. Prisma schema applied to local Postgres (`prisma db push`, or real migrations).

## Run one pass

```bash
# Run the default scenario rotation, all checks:
pnpm nx run diagnosis-agent:local-harness

# Run one specific scenario:
pnpm nx run diagnosis-agent:local-harness -- --scenario=db-pool-exhaustion

# List available scenarios:
pnpm nx run diagnosis-agent:local-harness -- --list-scenarios
```

## What happens

1. Preflight: confirms `core-api` health endpoint, confirms Ollama is reachable, confirms
   the requested scenario exists (FR-016).
2. Registers/reuses one throwaway local org + session (cached across runs under
   `.specify/local-investigation-harness/.session` — gitignored).
3. Materializes the scenario against LocalStack (R1), creates a fresh incident (FR-017 —
   each run gets its own incident, never reuses another run's).
4. Triggers the investigation, polls the timeline for a terminal state within 10 minutes
   (FR-005).
5. Checks the dashboard's widgets against the scenario's expected shape, then asks for a
   reshape and confirms a live update within 2 minutes (FR-006/007).
6. Posts a chat message and waits up to 2 minutes for a reply (FR-008).
7. Spawns one real Edge-Bridge investigator agent against the incident's ticket link,
   checks it can read prior findings and that its own contribution becomes visible back on
   the incident (FR-009/010/011).
8. For the org-memory story specifically (run as its own two-step sequence, not part of
   every single-scenario pass): runs the same scenario twice, contributing or waiting for an
   org-memory entry after the first, and checks the second investigation's citation record
   (FR-012/013).
9. Prints and saves a pass/fail report (FR-014); a failed check does not stop the remaining
   checks from running (FR-015).

## Reading a failure

Each failed check's report entry states what was expected vs. what was actually observed —
see `data-model.md`'s `Check` entity. No need to re-run with extra flags to get this detail;
it's in the report the first time.
