# Landfall load / scale harness (T090)

A [k6](https://k6.io) script (`landfall-load-test.js`) that drives a representative
Landfall flow — health check, onboarding magic-link request, and an authenticated
tenant read — with ramping virtual users and pass/fail thresholds on p95 latency
and error rate. It backs the scale story (SC-011 realtime latency budget,
SC-014 baseline concurrency) alongside the HPA config in `deploy/helm/`.

> This harness is authored for the resilience/scale story and documented here;
> it is **not** run at scale in CI. Point it at a real target when you want
> numbers.

## Prerequisites

- k6 installed (`brew install k6`, or see https://k6.io/docs/get-started/installation/).
- A reachable Landfall target (core-api, or the gateway in front of it).

## Run

Against local dev (core-api on :3001):

```bash
k6 run deploy/load/landfall-load-test.js
```

Against a deployed target, with an authenticated read leg:

```bash
k6 run \
  -e BASE_URL=https://api.landfall.example.com \
  -e ORG_SLUG=acme \
  -e SESSION_TOKEN="$LANDFALL_SESSION_TOKEN" \
  deploy/load/landfall-load-test.js
```

### Environment variables

| Var             | Default                 | Purpose                                                        |
| --------------- | ----------------------- | -------------------------------------------------------------- |
| `BASE_URL`      | `http://localhost:3001` | Target base URL.                                               |
| `ORG_SLUG`      | `load-test-org`         | Tenant slug for the authenticated read.                        |
| `SESSION_TOKEN` | _(empty)_               | A valid native session JWT; if unset, the read leg is skipped. |

The magic-link **verify** step requires reading a one-time token from an email
inbox, which is impractical per-VU, so the authenticated read uses a
pre-provisioned `SESSION_TOKEN` instead. Mint one out-of-band (e.g. drive the
magic-link flow once and capture the `accessToken`) and pass it in.

## Thresholds (run fails if breached)

- `http_req_duration` p95 < 500 ms
- `landfall_read_latency` p95 < 500 ms (authenticated read)
- `landfall_errors` rate < 1%
- `checks` pass rate > 99%

## Scaling notes

Under sustained load the Helm-managed HPAs (`deploy/helm/landfall`, CPU target 70%)
scale each backend service between its min/max replicas. Because the services
are stateless (state externalized to Postgres/Redis/NATS — proven by
`apps/core-api/test/integration/resilience.integration-spec.ts`), added replicas
serve traffic immediately with no warm-up or session migration.
