// selfmon-security.integration-spec.ts (T015-T017) — US2's Independent Test,
// end-to-end over real HTTP against the real app.
//
// SC-004 requires each rejection class to be VERIFIED BY ATTEMPTING IT. The unit
// battery in `libs/self-monitoring/test/verify.spec.ts` proves the verifier
// rejects them; this file proves the WIRING does — the right status code, the
// uniform reason-free body, the audit entry, and above all ZERO INCIDENTS
// CREATED in every single rejection case.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import {
  TEST_CERT_PEM,
  TEST_CERT_URL,
  TEST_REGION,
  TEST_TOPIC_ARN,
  buildSignedNotification,
  buildSignedSubscriptionConfirmation,
  signMessage,
  ATTACKER_PRIVATE_KEY,
} from '../../../../libs/self-monitoring/test/fixtures/sign';
import { SELFMON_CERT_FETCHER } from '../../src/selfmon/sns-signature.guard';

const SLUG = 'selfmon-security-org';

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

describe('feature 040 US2 — the ingest path cannot be used to forge incidents', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const certFetches: string[] = [];

  beforeAll(async () => {
    // Set BEFORE startStack: `SelfMonitoringModule.register()` reads
    // SELFMON_ENABLED at module-construction time, and AppConfigModule snapshots
    // process.env synchronously.
    process.env.SELFMON_ENABLED = 'true';
    process.env.SELFMON_SNS_TOPIC_ARN = TEST_TOPIC_ARN;
    process.env.SELFMON_ORG_SLUG = SLUG;
    process.env.SELFMON_AWS_REGION = TEST_REGION;
    process.env.SELFMON_RECONCILE_ENABLED = 'false';

    stack = await startStack([
      {
        token: SELFMON_CERT_FETCHER,
        // Only the TRANSPORT is swapped. Every check — canonical string, host
        // allow-list, ARN pin, freshness, RSA-SHA256 — runs for real.
        value: async (url: string) => {
          certFetches.push(url);
          return TEST_CERT_PEM;
        },
      },
    ]);
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'selfmon-security-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Selfmon Security Org', slug: SLUG })
      .expect(201);
  }, 240_000);

  afterAll(async () => {
    delete process.env.SELFMON_ENABLED;
    delete process.env.SELFMON_SNS_TOPIC_ARN;
    delete process.env.SELFMON_ORG_SLUG;
    delete process.env.SELFMON_AWS_REGION;
    delete process.env.SELFMON_RECONCILE_ENABLED;
    await stack?.stop();
  });

  async function incidentCount(): Promise<number> {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    // feature 047: GET /o/:slug/incidents returns { items, nextCursor }, not a
    // bare array. This suite's counts stay well under the default page size.
    return (res.body as { items: unknown[] }).items.length;
  }

  // --- FR-008: malformed input -------------------------------------------

  it('rejects a request with NO x-amz-sns-message-type header with 400', async () => {
    const before = await incidentCount();
    const res = await postSns(server, { Type: 'Notification' });
    expect(res.status).toBe(400);
    expect(await incidentCount()).toBe(before);
  });

  it('rejects an unknown x-amz-sns-message-type value with 400', async () => {
    const res = await postSns(server, { Type: 'Notification' }, 'SomethingElse');
    expect(res.status).toBe(400);
  });

  it.each([
    ['a non-JSON body', 'not json at all'],
    ['an empty object', '{}'],
    ['an array', '[]'],
    ['a truncated envelope', '{"Type":"Notification","MessageId":"1"}'],
  ])('rejects %s with 400 and creates no incident (FR-008)', async (_label, body) => {
    const before = await incidentCount();
    const res = await postSns(server, body, 'Notification');
    expect(res.status).toBe(400);
    expect(await incidentCount()).toBe(before);
  });

  it('rejects a body whose Type disagrees with the header', async () => {
    const res = await postSns(server, buildSignedNotification(), 'SubscriptionConfirmation');
    expect(res.status).toBe(400);
  });

  // --- FR-005: authentication ---------------------------------------------

  it('rejects an UNSIGNED message with 401 and creates no incident', async () => {
    const before = await incidentCount();
    const message = { ...buildSignedNotification(), Signature: 'AAAA' };
    const res = await postSns(server, message, 'Notification');
    expect(res.status).toBe(401);
    expect(await incidentCount()).toBe(before);
  });

  it('rejects a message signed with the ATTACKER\'s key with 401', async () => {
    const before = await incidentCount();
    const forged = signMessage(
      {
        Type: 'Notification',
        MessageId: '00000000-0000-4000-8000-0000000000f1',
        TopicArn: TEST_TOPIC_ARN,
        Message: '{"AlarmName":"landfall-dev-log-ingest-daily","NewStateValue":"ALARM"}',
        Timestamp: new Date().toISOString(),
        SignatureVersion: '2',
        SigningCertURL: TEST_CERT_URL,
      },
      ATTACKER_PRIVATE_KEY,
    );
    const res = await postSns(server, forged, 'Notification');
    expect(res.status).toBe(401);
    expect(await incidentCount()).toBe(before);
  });

  it('rejects a validly-signed message on the WRONG TOPIC with 401, without fetching a cert', async () => {
    const fetchesBefore = certFetches.length;
    const before = await incidentCount();
    const message = buildSignedNotification({
      topicArn: 'arn:aws:sns:test-region-1:999999999999:someone-elses-topic',
    });
    const res = await postSns(server, message, 'Notification');
    expect(res.status).toBe(401);
    expect(certFetches).toHaveLength(fetchesBefore);
    expect(await incidentCount()).toBe(before);
  });

  it('rejects SignatureVersion 1 with 401', async () => {
    const res = await postSns(
      server,
      buildSignedNotification({ signatureVersion: '1' }),
      'Notification',
    );
    expect(res.status).toBe(401);
  });

  it('rejects a stale timestamp with 401', async () => {
    const res = await postSns(
      server,
      buildSignedNotification({ timestamp: '2020-01-01T00:00:00.000Z' }),
      'Notification',
    );
    expect(res.status).toBe(401);
  });

  it.each([
    'https://sns.test-region-1.amazonaws.com.evil.tld/x.pem',
    'https://evil.tld/?u=sns.test-region-1.amazonaws.com',
    'https://user:pass@evil.tld/x.pem',
    'http://sns.test-region-1.amazonaws.com/x.pem',
    'https://sns.eu-west-1.amazonaws.com/x.pem',
    'https://sns.test-region-1.amazonaws.com.cn/x.pem',
    'https://sns.test-region-1.amazonaws.com/evil.txt',
  ])('rejects hostile SigningCertURL %s with 401 and no outbound request', async (certUrl) => {
    const fetchesBefore = certFetches.length;
    const res = await postSns(
      server,
      buildSignedNotification({ signingCertUrl: certUrl }),
      'Notification',
    );
    expect(res.status).toBe(401);
    expect(certFetches).toHaveLength(fetchesBefore);
  });

  // --- The oracle property -------------------------------------------------

  it('returns a BYTE-IDENTICAL 401 body for every authentication failure', async () => {
    const bodies = await Promise.all(
      [
        { ...buildSignedNotification(), Signature: 'AAAA' },
        buildSignedNotification({ topicArn: 'arn:aws:sns:test-region-1:9:other' }),
        buildSignedNotification({ signingCertUrl: 'https://evil.tld/x.pem' }),
        buildSignedNotification({ signatureVersion: '1' }),
        buildSignedNotification({ timestamp: '2020-01-01T00:00:00.000Z' }),
      ].map(async (message) => {
        const res = await postSns(server, message, 'Notification');
        expect(res.status).toBe(401);
        return JSON.stringify(res.body);
      }),
    );
    // A differing body would tell an attacker WHICH check they failed, letting
    // them probe our configuration one bit at a time.
    expect(new Set(bodies).size).toBe(1);
  });

  // --- FR-009: rejections are recorded ------------------------------------

  it('records rejections in the audit log (aggregated + individual)', async () => {
    await postSns(server, '{}', 'Notification');
    await postSns(server, buildSignedNotification({ signingCertUrl: 'https://evil.tld/x.pem' }), 'Notification');

    const audit = await request(server)
      .get(`/o/${SLUG}/audit`)
      .set('Authorization', `Bearer ${ownerToken}`);
    // The audit query is tenant-scoped; pre-tenant rejections are written to the
    // PLATFORM chain (tenantId null), so assert on the DB rather than the API.
    const entries = await stack.prisma.auditLogEntry.findMany({
      where: { action: { startsWith: 'selfmon.rejected' } },
    });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.action === 'selfmon.rejected.signature')).toBe(true);
    expect(entries.some((e) => e.action === 'selfmon.rejected')).toBe(true);
    expect(audit.status).toBeLessThan(500);
  });

  // --- FR-007: rate limiting ----------------------------------------------

  it('rate-limits at 30 requests per minute (FR-007)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 45; i += 1) {
      const res = await postSns(server, '{}', 'Notification');
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  }, 60_000);
});
