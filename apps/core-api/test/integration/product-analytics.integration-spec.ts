// product-analytics.integration-spec.ts — feature 102, T033.
//
// The unit tests prove the FOLD (`mapTimelineEvent`) and the EMITTER
// (`analytics.service.spec.ts`) in isolation. Neither proves the thing this
// feature actually claims: that working an incident through the real HTTP API,
// with a real database and a real NATS bus and no browser anywhere, produces
// the recorded sequence.
//
// WHAT IS OVERRIDDEN, AND WHY IT MATTERS: the real `AnalyticsService` is kept,
// wired to a fake TRANSPORT. So everything under test is production code —
// including the allowlist chokepoint and the pseudonym derivation — and what
// this suite inspects is exactly the bytes that would have gone over the wire.
// Overriding the service instead would have asserted against its INPUTS, which
// is how a test can watch a raw account id go past and call it a pass.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { AnalyticsService } from '../../src/analytics/analytics.service';
import type { AnalyticsTransport } from '../../src/analytics/posthog.client';

interface Wire {
  distinctId: string | null;
  event: string;
  props: Record<string, unknown>;
}

const wire: Wire[] = [];
const transport: AnalyticsTransport = {
  send: (distinctId, event, props) => {
    wire.push({ distinctId, event, props });
  },
  shutdown: async () => undefined,
};

/** The real service, configured, sending to the fake transport. */
const analytics = new AnalyticsService(
  { analyticsIdSalt: 'integration-test-salt', productAnalytics: { key: 'phc_fake' } } as never,
  transport,
);

/** The bus is asynchronous, so a listener-derived event arrives after the HTTP
 * response returns. Polls rather than sleeping a fixed amount. */
async function waitFor(predicate: () => boolean, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out; sent so far: ${wire.map((w) => w.event).join(', ') || '(none)'}`);
}

const sent = (name: string): Wire[] => wire.filter((w) => w.event === name);

describe('product analytics (feature 102) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'analytics-org';
  const ownerEmail = 'analytics-owner@example.com';
  let token: string;
  let incidentId: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  /**
   * Append one timeline event.
   *
   * `expectedSeq` is read from the timeline each time rather than counted
   * locally: the server appends events of its own (a resolution, for one, has
   * downstream effects), so a local counter silently desynchronises and every
   * later append fails optimistic concurrency. Asking is cheap and correct.
   */
  const append = async (type: string, payload: Record<string, unknown>) => {
    const timeline = (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as unknown[];
    return request(server)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set(auth())
      .send({ type, expectedSeq: timeline.length, payload })
      .expect(201);
  };

  beforeAll(async () => {
    stack = await startStack([{ token: AnalyticsService, value: analytics }]);
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, ownerEmail);
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'Analytics Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  it('records org.created from the server, with no browser involved', () => {
    // Nothing in this suite runs a browser. Under the previous design this
    // event could only have come from one React component, so its presence here
    // IS the ad-blocker-immunity claim, demonstrated rather than argued.
    expect(sent('org.created')).toHaveLength(1);
    expect(sent('org.created')[0].props).toEqual({ source: 'onboarding' });
  });

  it('identifies people by pseudonym, never by account id', () => {
    const signup = sent('signup.completed')[0];
    expect(signup).toBeDefined();
    expect(signup.distinctId).toMatch(/^lf_[0-9a-f]{16}$/);
  });

  it('records incident.created with a real source, not a hardcoded one', async () => {
    incidentId = (
      (await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as {
        id: string;
      }
    ).id;
    // The org's own guided-demo incident is created first, with a truthful
    // `demo` source (feature 20260904-095747, D7 made the seeder say so); the
    // one this test just declared is the LAST capture.
    await waitFor(() => sent('incident.created').some((e) => e.props?.source === 'manual'));
    expect(sent('incident.created').at(-1)?.props).toEqual({ source: 'manual', is_demo: false });
  }, 60_000);

  it('records a message folded from the timeline, carrying author_kind and never the text', async () => {
    // NOTE: this arrives via the NATS listener, not from any call site in the
    // war room. No UI code was changed to make it work, and none is running.
    await append('chat.message', { text: 'the database is on fire' });

    await waitFor(() => sent('warroom.message_posted').length > 0);
    const posted = sent('warroom.message_posted')[0];
    expect(posted.props).toEqual({ author_kind: 'human', is_demo: false });
    // The single most important assertion in this file: content stays behind.
    expect(JSON.stringify(posted)).not.toContain('fire');
  }, 60_000);

  // Agent authorship is deliberately NOT exercised over HTTP: the append
  // endpoint always attributes to the caller's own session, which is correct
  // product behaviour (a client cannot claim to be an agent). The mapping from
  // `actorType` to `author_kind` is covered exhaustively by the pure fold's
  // unit tests, which is the right level for it.

  it('records a resolution with a banded duration, never exact timestamps', async () => {
    await append('status.changed', { status: 'resolved' });

    await waitFor(() => sent('incident.resolved').length > 0);
    const resolved = sent('incident.resolved')[0];
    expect(resolved.props).toEqual({ duration_band: 'under_15m', is_demo: false });
    expect(JSON.stringify(resolved)).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  }, 60_000);

  it('does not record a status change that leaves the incident open', async () => {
    const before = sent('incident.resolved').length;
    await append('status.changed', { status: 'investigating' });
    // Absence has to be waited for, or this passes by being early.
    await new Promise((r) => setTimeout(r, 3_000));
    expect(sent('incident.resolved')).toHaveLength(before);
  }, 60_000);

  it('counts two distinct messages twice, despite at-least-once delivery', async () => {
    // The dedupe is on `DomainEvent.id`. If it were over-broad we would be
    // undercounting — the very bug this feature exists to fix, reintroduced
    // from the other direction — so this asserts it is not.
    const before = sent('warroom.message_posted').length;
    await append('chat.message', { text: 'first' });
    await append('chat.message', { text: 'second' });
    await waitFor(() => sent('warroom.message_posted').length >= before + 2);
    await new Promise((r) => setTimeout(r, 2_000)); // let any redelivery land
    expect(sent('warroom.message_posted')).toHaveLength(before + 2);
  }, 60_000);

  it('never sends an email address, organization slug, incident id or any raw uuid', () => {
    // SC-006 in miniature, on the real wire content. The live-sample inspection
    // in quickstart.md is the full check; this is the version that runs in CI
    // on every change.
    const all = JSON.stringify(wire);
    expect(all).not.toContain(ownerEmail);
    expect(all).not.toContain(slug);
    expect(all).not.toContain(incidentId);
    expect(all).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});
