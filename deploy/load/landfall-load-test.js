// Landfall load / scale harness (T090, SC-011/SC-014) — k6.
//
// Exercises a representative Landfall flow against a target deployment:
//   1. GET  /health/ready            — liveness/readiness of the replica set
//   2. POST /onboarding/magic-link   — onboarding write path (magic-link request)
//   3. GET  /o/{slug}/organization   — an authenticated tenant read
//
// It ramps virtual users through stages and enforces thresholds on p95 latency
// and error rate so a run FAILS (non-zero exit) if the service breaches the
// budget under baseline concurrency. See README.md for how to run it.
//
// This harness is authored for the resilience/scale story; it is NOT executed at
// scale in CI here. Point it at a real target with the env vars below.

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

// ---- Configuration (all overridable via `-e KEY=value`) ---------------------
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const ORG_SLUG = __ENV.ORG_SLUG || 'load-test-org';
// A pre-provisioned native session token for the authenticated read. Onboarding
// verify requires reading a magic-link email, which is impractical per-VU, so we
// inject a valid token here for the read leg. Leave empty to skip the read.
const SESSION_TOKEN = __ENV.SESSION_TOKEN || '';

const errorRate = new Rate('landfall_errors');
const readLatency = new Trend('landfall_read_latency', true);

export const options = {
  scenarios: {
    baseline: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 20 }, // ramp up to baseline concurrency
        { duration: '1m', target: 20 }, // hold at baseline
        { duration: '30s', target: 50 }, // spike toward scale threshold
        { duration: '1m', target: 50 }, // hold at scale
        { duration: '30s', target: 0 }, // ramp down
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    // SC-011/SC-014: p95 request latency budget and a low error ceiling.
    http_req_duration: ['p(95)<500'],
    landfall_read_latency: ['p(95)<500'],
    landfall_errors: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

export default function () {
  // 1. Health — must always be fast and up.
  const health = http.get(`${BASE_URL}/health/ready`);
  const healthOk = check(health, {
    'health 200': (r) => r.status === 200,
    'health ready': (r) => (r.json('status') || '') === 'ok',
  });
  errorRate.add(!healthOk);

  // 2. Onboarding magic-link request (write path). 202 Accepted is success.
  const email = `load-${__VU}-${__ITER}@example.com`;
  const magic = http.post(
    `${BASE_URL}/onboarding/magic-link`,
    JSON.stringify({ email }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  errorRate.add(!check(magic, { 'magic-link 202': (r) => r.status === 202 }));

  // 3. Authenticated tenant read (only if a session token was supplied).
  if (SESSION_TOKEN) {
    const read = http.get(`${BASE_URL}/o/${ORG_SLUG}/organization`, {
      headers: { Authorization: `Bearer ${SESSION_TOKEN}` },
    });
    readLatency.add(read.timings.duration);
    errorRate.add(!check(read, { 'org read 200': (r) => r.status === 200 }));
  }

  sleep(1);
}
