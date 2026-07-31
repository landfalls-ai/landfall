// selfmon-handshake.integration-spec.ts (T016) — the SubscriptionConfirmation
// handshake.
//
// Its own FILE, not just its own describe: `startStack()` can only be called
// once per test file. `AppConfigModule.forRoot()` snapshots process.env at the
// moment `app.module.ts` is first required, and Jest caches that module per
// file — so a second stack in the same file boots an app still pointed at the
// FIRST stack's (now stopped) NATS/Postgres.
//
// contracts/sns-ingest.md §8: auto-confirm ONLY on a signature-verified message
// for the pinned topic whose SubscribeURL passes the SAME anchored host check as
// SigningCertURL — an unchecked SubscribeURL is a second SSRF primitive. And
// NEVER act on an UnsubscribeConfirmation: Landfall must not be able to talk
// itself out of its own alert subscription.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import {
  TEST_CERT_PEM,
  TEST_CERT_URL,
  TEST_REGION,
  TEST_TOPIC_ARN,
  buildSignedSubscriptionConfirmation,
  signMessage,
} from '../../../../libs/self-monitoring/test/fixtures/sign';
import { SELFMON_CERT_FETCHER } from '../../src/selfmon/sns-signature.guard';

/** Posts a body the way SNS actually does: JSON under `text/plain`. */
function postSns(server: Server, body: unknown, headerType?: string) {
  const req = request(server)
    .post('/triggers/aws-sns')
    .set('Content-Type', 'text/plain');
  if (headerType !== undefined) {
    req.set('x-amz-sns-message-type', headerType);
  }
  return req.send(typeof body === 'string' ? body : JSON.stringify(body));
}

describe('feature 040 US2 — the SubscriptionConfirmation handshake (T016)', () => {
  let stack: IntegrationStack;
  let server: Server;
  const subscribeCalls: string[] = [];
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    process.env.SELFMON_ENABLED = 'true';
    process.env.SELFMON_SNS_TOPIC_ARN = TEST_TOPIC_ARN;
    process.env.SELFMON_ORG_SLUG = 'selfmon-handshake-org';
    process.env.SELFMON_AWS_REGION = TEST_REGION;
    process.env.SELFMON_RECONCILE_ENABLED = 'false';

    // The handshake's outbound GET goes through global fetch; intercept it so no
    // real request leaves the test process.
    globalThis.fetch = (async (input: unknown) => {
      const url = typeof input === 'string' ? input : String(input);
      subscribeCalls.push(url);
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    stack = await startStack([
      { token: SELFMON_CERT_FETCHER, value: async () => TEST_CERT_PEM },
    ]);
    server = stack.app.getHttpServer() as Server;

    const token = await onboardUser(stack.app, 'selfmon-handshake@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Selfmon Handshake Org', slug: 'selfmon-handshake-org' })
      .expect(201);
  }, 240_000);

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    delete process.env.SELFMON_ENABLED;
    delete process.env.SELFMON_SNS_TOPIC_ARN;
    delete process.env.SELFMON_ORG_SLUG;
    delete process.env.SELFMON_AWS_REGION;
    delete process.env.SELFMON_RECONCILE_ENABLED;
    await stack?.stop();
  });

  it('auto-confirms a validly-signed confirmation with exactly one allow-listed GET', async () => {
    const before = subscribeCalls.length;
    const res = await postSns(
      server,
      buildSignedSubscriptionConfirmation(),
      'SubscriptionConfirmation',
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'confirmed' });
    expect(subscribeCalls.length).toBe(before + 1);
    expect(subscribeCalls[before]).toContain('sns.test-region-1.amazonaws.com');

    const audited = await stack.prisma.auditLogEntry.findFirst({
      where: { action: 'selfmon.subscription.confirmed' },
    });
    expect(audited).not.toBeNull();
  });

  it('rejects a confirmation with an OFF-HOST SubscribeURL and makes NO outbound request', async () => {
    const before = subscribeCalls.length;
    const res = await postSns(
      server,
      buildSignedSubscriptionConfirmation({
        subscribeUrl: 'https://evil.tld/?Action=ConfirmSubscription',
      }),
      'SubscriptionConfirmation',
    );
    expect(res.status).toBe(401);
    expect(subscribeCalls.length).toBe(before);
  });

  it('NEVER acts on an UnsubscribeConfirmation — it only records it', async () => {
    const before = subscribeCalls.length;
    const unsub = signMessage({
      Type: 'UnsubscribeConfirmation',
      MessageId: '00000000-0000-4000-8000-0000000000e1',
      TopicArn: TEST_TOPIC_ARN,
      Message: 'You have chosen to deactivate…',
      Timestamp: new Date().toISOString(),
      SignatureVersion: '2',
      SigningCertURL: TEST_CERT_URL,
      Token: 'b'.repeat(64),
      SubscribeURL: `https://sns.${TEST_REGION}.amazonaws.com/?Action=ConfirmSubscription`,
    });
    const res = await postSns(server, unsub, 'UnsubscribeConfirmation');
    expect(res.status).toBe(200);
    expect(subscribeCalls.length).toBe(before);

    const audited = await stack.prisma.auditLogEntry.findFirst({
      where: { action: 'selfmon.unsubscribe.received' },
    });
    expect(audited).not.toBeNull();
  });
});
