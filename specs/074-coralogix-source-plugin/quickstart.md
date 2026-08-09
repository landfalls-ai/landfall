# Quickstart: Coralogix Source Plugin

## Prerequisites

- `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate` (standard repo setup).
- An organization with a configured, verified Coralogix connection (existing feature 018g wizard)
  — against a real Coralogix account, or a local mock HTTP server standing in for
  `https://api.<domain>` for offline verification.

## Manual verification

1. Configure Coralogix for a test organization via the existing integrations wizard (API key +
   region domain) and confirm it verifies successfully — unchanged from today.
2. As that organization, ask the diagnosis agent's discovery port what telemetry sources are
   available. Confirm `coralogix` is listed, and that (if no other provider is configured)
   nothing else is.
3. Invoke the `discover` operation against `coralogix` (directly via the signals proxy, or through
   the agent). Confirm the response is Coralogix's own raw DataPrime query result — a set of
   recent application/subsystem activity — not an empty or fabricated shape.
4. Invoke the `query` operation with a real DataPrime or Lucene query string. Confirm the raw
   Coralogix response comes back untouched inside the `RawResult` envelope
   (`source: 'coralogix'`, `operation: 'query'`, the exact `params` passed, a `fetchedAt`
   timestamp, and `raw` holding Coralogix's JSON body verbatim).
5. Point the same connection at an unreachable host (or revoke the key) and re-run step 4.
   Confirm the result comes back `partial: true` with a non-empty `error`, never an empty
   `raw` presented as healthy.
6. Configure a second organization with a *different* Coralogix API key. Confirm (via an injected
   `fetchImpl` or a request-capturing proxy) that each organization's `query`/`discover` calls
   reach Coralogix using only that organization's own key — never the other's.
7. Confirm story #276's standing check now passes: run
   `specs/073-telemetry-readable-check`'s `telemetry-readable.spec.ts` and confirm `coralogix` no
   longer causes it to fail.

## Automated verification

- `pnpm nx run-many -t test:integration --projects=core-api` — extended
  `apps/core-api/test/integration/signals.integration-spec.ts` with a new "Coralogix plugin (mock
  endpoint)" describe block (via a new `startCoralogixStub()` local mock server, mirroring the
  existing `startDatadogStub()`) covering `discover`/`query` dispatch, raw-passthrough, and
  graceful degradation against a dead/401-ing stub — `libs/signals` has no separate unit-test
  directory today, so this is the correct, existing location for plugin-dispatch coverage.
- `pnpm nx test core-api` — extended `apps/core-api/src/signals/tenant-isolation.spec.ts` (a
  `coralogix` two-organization outbound-boundary case) and the extended
  `signals-readonly.integration-spec.ts` (`coralogix` folded into its `buildRegistry()` fixture).
- Existing suites that must continue passing **unmodified in assertion shape** (only their shared
  fixtures gain a `coralogix` entry, per research.md R5): `sc010-no-bespoke-wiring.spec.ts`,
  `no-env-credentials.spec.ts`.
- `specs/073-telemetry-readable-check/tasks.md`'s `telemetry-readable.spec.ts` (from the sibling
  story) — confirm it passes once this feature's `SOURCE_TO_INTEGRATION` entry lands, regardless
  of merge order between the two stories.

## What "done" looks like

- An organization that has configured Coralogix can have the diagnosis agent discover and query
  its real log data — the actual point of connecting Coralogix in the first place.
- A Coralogix outage or bad credential degrades gracefully and visibly, never silently.
- Two organizations' Coralogix reads never cross credentials.
- Coralogix is no longer the odd one out among providers that declare `telemetry` but cannot be
  read.
