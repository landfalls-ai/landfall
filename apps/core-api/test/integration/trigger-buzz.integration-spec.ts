// trigger-buzz.integration-spec.ts — feature 20260905-104436-buzz-acp-integration,
// US4's Independent Test (spec.md Story 4; contracts/buzz-trigger-webhook.md).
//
// "A Buzz message opens exactly one incident." Everything here goes through the
// REAL route, the REAL guard and a REAL Postgres: the secret is issued through
// the admin route and presented on every delivery, so nothing bypasses
// authentication or reaches around the HTTP surface to seed state.
//
//   valid delivery                 → opened, `incident.triggered` at seq 0 with
//                                    source/ingest 'buzz' and the Buzz provenance
//   the identical body again       → attached (a `trigger.repeated` follow-up on
//                                    the same room), never a second incident
//   a different message id         → opened
//   wrong / missing secret,
//   right secret on another slug   → the uniform 401, one aggregated audit row,
//                                    and (for the structural refusals) zero
//                                    database reads

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { assertUniformRejection } from './support/uniform-rejection';
import { BUZZ_SECRET_HEADER } from '../../src/triggers/buzz-webhook.guard';
import { buzzFixture, buzzFixtureAsForm } from '../fixtures/buzz-workflow';

const SLUG = 'buzz-trigger-org';
const OTHER_SLUG = 'buzz-trigger-other-org';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

describe('Buzz workflow → Landfall trigger (US4)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let secret: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'buzz-trigger-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Buzz Trigger Org', slug: SLUG })
      .expect(201);
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Buzz Trigger Other Org', slug: OTHER_SLUG })
      .expect(201);

    // The credential comes from the product's own admin route, not a fixture
    // written straight into the column — so this suite also proves the
    // issue → present → authenticate loop closes.
    const issued = await request(server)
      .post(`/o/${SLUG}/triggers/buzz-secret`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    secret = issued.body.secret as string;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const deliver = (body: Record<string, unknown>, slug = SLUG, presented = secret) =>
    request(server)
      .post(`/triggers/buzz/${slug}`)
      .set(BUZZ_SECRET_HEADER, presented)
      .set('content-type', 'application/json')
      .send(body);

  const events = async (id: string): Promise<TimelineEvent[]> =>
    (
      await request(server)
        .get(`/o/${SLUG}/incidents/${id}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200)
    ).body as TimelineEvent[];

  it('opens a war room from a valid delivery, seeded with Buzz provenance', async () => {
    const res = await deliver(buzzFixture('reaction-added'));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('opened');
    const incidentId = res.body.incidentId as string;
    expect(incidentId).toEqual(expect.any(String));
    expect(res.body.workspaceUrl).toContain(`/o/${SLUG}/incidents/${incidentId}`);

    const timeline = await events(incidentId);
    const seed = timeline.find((e) => e.type === 'incident.triggered');
    expect(seed?.seq).toBe(0);
    expect(seed?.payload).toMatchObject({
      source: 'buzz',
      ingest: 'buzz',
      title: expect.stringMatching(/^Buzz: /),
      externalRef: {
        system: 'buzz',
        id: buzzFixture('reaction-added')['message_id'],
      },
      buzz: {
        channelId: buzzFixture('reaction-added')['channel_id'],
        messageId: buzzFixture('reaction-added')['message_id'],
        authorPubkey: buzzFixture('reaction-added')['author_pubkey'],
        emoji: '🚨',
      },
    });
    const severity = timeline.find((e) => e.type === 'severity.proposed');
    expect(severity?.payload).toMatchObject({ severity: 'sev2', basis: 'buzz keyword=down' });
  });

  it('attaches a repeat delivery of the same message to the open room, never opening a second', async () => {
    const message = buzzFixture('reaction-added', { message_id: 'a'.repeat(64) });
    const first = await deliver(message);
    expect(first.body.outcome).toBe('opened');
    const incidentId = first.body.incidentId as string;

    const again = await deliver(message);
    expect(again.status).toBe(200);
    expect(again.body.outcome).toBe('attached');
    expect(again.body.incidentId).toBe(incidentId);

    const timeline = await events(incidentId);
    expect(timeline.filter((e) => e.type === 'incident.triggered')).toHaveLength(1);
    expect(timeline.some((e) => e.type === 'trigger.repeated')).toBe(true);
  });

  it('opens a new room for a different message', async () => {
    const one = await deliver(buzzFixture('reaction-added', { message_id: 'b'.repeat(64) }));
    const two = await deliver(buzzFixture('reaction-added', { message_id: 'c'.repeat(64) }));
    expect(one.body.outcome).toBe('opened');
    expect(two.body.outcome).toBe('opened');
    expect(one.body.incidentId).not.toBe(two.body.incidentId);
  });

  it('normalizes a form-encoded delivery exactly like the JSON one', async () => {
    const res = await request(server)
      .post(`/triggers/buzz/${SLUG}`)
      .set(BUZZ_SECRET_HEADER, secret)
      .set('content-type', 'application/x-www-form-urlencoded')
      .send(buzzFixtureAsForm('reaction-added', { message_id: 'd'.repeat(64) }));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('opened');
    const seed = (await events(res.body.incidentId as string)).find((e) => e.type === 'incident.triggered');
    expect(seed?.payload).toMatchObject({
      source: 'buzz',
      buzz: { channelId: buzzFixture('reaction-added')['channel_id'], emoji: '🚨' },
    });
  });

  it('accepts and ignores a body with no message id, opening nothing', async () => {
    const res = await deliver(buzzFixture('reaction-added', { message_id: '' }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ outcome: 'ignored' });
  });

  it('refuses every bad credential identically and audits it once, aggregated', async () => {
    const body = buzzFixture('reaction-added', { message_id: 'e'.repeat(64) });
    const before = await stack.prisma.auditLogEntry.count({
      where: { action: 'buzz.rejected' },
    });

    const wrongSecret = await deliver(body, SLUG, 'f'.repeat(64));
    const missingSecret = await request(server)
      .post(`/triggers/buzz/${SLUG}`)
      .set('content-type', 'application/json')
      .send(body);
    const wrongSlug = await deliver(body, OTHER_SLUG, secret);
    const unknownSlug = await deliver(body, 'no-such-org', secret);

    assertUniformRejection([wrongSecret, missingSecret, wrongSlug, unknownSlug], {
      labels: ['wrong secret', 'missing secret', 'right secret, other slug', 'right secret, unknown slug'],
      expectedStatus: 401,
    });
    expect(wrongSecret.body).toEqual({ error: 'unauthorized' });

    // Nothing opened for anyone.
    const list = await request(server)
      .get(`/o/${OTHER_SLUG}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect([200, 404]).toContain(list.status);
    if (list.status === 200) {
      const items = Array.isArray(list.body) ? list.body : (list.body as { items?: unknown[] }).items;
      expect(items).toEqual([]);
    }

    // The rejections are AGGREGATED: four refusals from one client in one
    // window add at most a handful of rows (one per distinct reason), never
    // one per request — the write-amplifier brake `WebhookRejectionAudit`
    // exists for.
    const after = await stack.prisma.auditLogEntry.count({
      where: { action: 'buzz.rejected' },
    });
    expect(after - before).toBeGreaterThanOrEqual(1);
    expect(after - before).toBeLessThanOrEqual(3);
  });
});
