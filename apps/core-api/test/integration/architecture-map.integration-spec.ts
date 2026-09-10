// architecture-map.integration-spec.ts — specs/20260825-architecture-map.
// Testcontainers: real Postgres + NATS + OpenFGA + MailHog. Covers what the
// senior design review's M3 finding was specifically about (every route,
// mutating or read, actually gated by the org's `member`/`admin` OpenFGA
// relation — not a `SessionAuthGuard`-only baseline that would let any
// authenticated user read any org's map by slug), plus the M9 byte-identical
// re-upload no-op and M4's admin-only raw-bytes download route.
//
// Extraction itself (ArchitectureIngestConsumerService) is WorkerAppModule-
// exclusive and is not started in this core-api-only test app — this spec
// therefore covers everything reachable through the HTTP surface without a
// background-worker process: upload accepted as `pending`, the duplicate
// short-circuit, the map/sources read routes, and permission gating on every
// route. The match/conflict/deletion algorithm itself is covered by
// libs/architecture-map's own unit tests (matching.spec.ts).
import request from 'supertest';
import type { Server } from 'node:http';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('Architecture Map — /o/:slug/architecture-map (senior design review M3/M4/M9)', () => {
  jest.setTimeout(300_000);

  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let adminToken: string;
  let memberToken: string;
  let otherOrgToken: string;
  const slug = 'arch-map-org';
  const otherSlug = 'arch-map-org-2';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (s = slug): string => `/o/${s}/architecture-map`;

  const smallMarkdownBase64 = Buffer.from('# Topology\n\nThe checkout service depends on the payments API.').toString('base64');

  beforeAll(async () => {
    localstack = await startLocalStack();
    // Point the S3ObjectStore adapter at LocalStack BEFORE the app boots
    // (mirrors artifacts.integration-spec.ts exactly — the RAW original
    // bytes this feature retains per the operator's M4/S10 decision go
    // through the same ObjectStore adapter).
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.ARTIFACTS_BUCKET = 'landfall-artifacts-test';

    stack = await startStack();
    server = stack.app.getHttpServer();

    adminToken = await onboardUser(stack.app, 'arch-map-admin@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(adminToken)).send({ name: 'Architecture Map Org', slug }).expect(201);

    await request(server).post(`/o/${slug}/invitations`).set(bearer(adminToken)).send({ email: 'arch-map-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'arch-map-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    otherOrgToken = await onboardUser(stack.app, 'arch-map-other-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherOrgToken)).send({ name: 'Other Org', slug: otherSlug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    await localstack?.stop();
  }, 60_000);

  it('M3: every route requires real org membership — a different org owner gets 403, not a leak', async () => {
    await request(server).get(base()).set(bearer(otherOrgToken)).expect(403);
    await request(server).get(`${base()}/sources`).set(bearer(otherOrgToken)).expect(403);
    await request(server)
      .post(`${base()}/sources`)
      .set(bearer(otherOrgToken))
      .send({ filename: 'x.md', contentType: 'text/markdown', dataBase64: smallMarkdownBase64, domain: 'infrastructure' })
      .expect(403);
  });

  it('M3: a non-admin member can READ the map but not WRITE to it', async () => {
    await request(server).get(base()).set(bearer(memberToken)).expect(200);
    await request(server).get(`${base()}/sources`).set(bearer(memberToken)).expect(200);
    await request(server)
      .post(`${base()}/sources`)
      .set(bearer(memberToken))
      .send({ filename: 'x.md', contentType: 'text/markdown', dataBase64: smallMarkdownBase64, domain: 'infrastructure' })
      .expect(403);
    await request(server).patch(`${base()}/elements/00000000-0000-0000-0000-000000000000`).set(bearer(memberToken)).send({ title: 'x' }).expect(403);
  });

  it('an empty map reads as an empty, well-formed structure (US2 Scenario 3 — never blocks/errors)', async () => {
    const res = await request(server).get(base()).set(bearer(adminToken)).expect(200);
    expect(res.body).toEqual({ elements: [], relationships: [], conflicts: [] });
  });

  it('FR-001/FR-004: an admin can upload a supported document; an unsupported type is rejected before any store write', async () => {
    const upload = await request(server)
      .post(`${base()}/sources`)
      .set(bearer(adminToken))
      .send({ filename: 'topology.md', contentType: 'text/markdown', dataBase64: smallMarkdownBase64, domain: 'infrastructure' })
      .expect(202);
    expect(upload.body.status).toBe('pending');
    expect(typeof upload.body.sourceId).toBe('string');

    const rejected = await request(server)
      .post(`${base()}/sources`)
      .set(bearer(adminToken))
      .send({ filename: 'evil.zip', contentType: 'application/zip', dataBase64: Buffer.from('x').toString('base64'), domain: 'infrastructure' })
      .expect(400);
    expect(rejected.body.code).toBe('unsupported_type');
  });

  it('M9 §7a: a byte-identical re-upload is a documented no-op, never a fresh extraction attempt', async () => {
    const first = await request(server)
      .post(`${base()}/sources`)
      .set(bearer(adminToken))
      .send({ filename: 'dup.md', contentType: 'text/markdown', dataBase64: smallMarkdownBase64, domain: 'code' })
      .expect(202);

    const second = await request(server)
      .post(`${base()}/sources`)
      .set(bearer(adminToken))
      .send({ filename: 'dup-reupload.md', contentType: 'text/markdown', dataBase64: smallMarkdownBase64, domain: 'code' })
      .expect(202);

    expect(second.body.status).toBe('duplicate');
    expect(second.body.sourceId).not.toBe(first.body.sourceId);
  });

  it('M4/S4/S10: the raw-bytes download route is admin-only; a member is refused even though they can read the map', async () => {
    // Distinct content from every other test in this file (M9 §7a's
    // byte-identical short-circuit would otherwise mark this a 'duplicate'
    // with no stored bytes, since Postgres state persists across `it`s in
    // this describe block).
    const downloadTestBase64 = Buffer.from('# Topology (download test)\n\nThe checkout service is real.').toString('base64');
    const upload = await request(server)
      .post(`${base()}/sources`)
      .set(bearer(adminToken))
      .send({ filename: 'download-test.md', contentType: 'text/markdown', dataBase64: downloadTestBase64, domain: 'security' })
      .expect(202);
    const sourceId = upload.body.sourceId as string;

    await request(server).get(`${base()}/sources/${sourceId}/download`).set(bearer(memberToken)).expect(403);
    const admin = await request(server).get(`${base()}/sources/${sourceId}/download`).set(bearer(adminToken)).expect(200);
    expect(Buffer.from(admin.text ?? admin.body).toString('utf-8')).toContain('checkout');
  });
});
