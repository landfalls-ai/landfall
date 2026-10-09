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

  // T041: full mutating-route permission coverage (US3's own requirement:
  // "non-admin member gets 403 on every mutating route, 200 on every read
  // route") beyond the sample already covered above (POST sources, PATCH
  // elements) — element/relationship creation, relationship correction,
  // source deletion, and conflict resolution.
  describe('T041: permission gating on every remaining mutating route', () => {
    let elementAId: string;
    let elementBId: string;
    let relationshipId: string;

    it('M3: element creation is admin-only; a non-admin member and a different org both get 403', async () => {
      const body = { elementType: 'service', elementKey: 't041-svc-a', title: 'Service A', summary: 'First half of the T041 relationship pair.' };
      await request(server).post(`${base()}/elements`).set(bearer(memberToken)).send(body).expect(403);
      await request(server).post(`${base()}/elements`).set(bearer(otherOrgToken)).send(body).expect(403);

      const created = await request(server).post(`${base()}/elements`).set(bearer(adminToken)).send(body).expect(201);
      elementAId = created.body.id as string;
      expect(elementAId).toEqual(expect.any(String));

      const second = await request(server)
        .post(`${base()}/elements`)
        .set(bearer(adminToken))
        .send({ elementType: 'service', elementKey: 't041-svc-b', title: 'Service B', summary: 'Second half of the T041 relationship pair.' })
        .expect(201);
      elementBId = second.body.id as string;
    });

    it('a correction is reflected immediately in the map and marks humanCorrected — member is refused the write, not just discouraged', async () => {
      await request(server).patch(`${base()}/elements/${elementAId}`).set(bearer(memberToken)).send({ title: 'Should not apply' }).expect(403);

      const corrected = await request(server)
        .patch(`${base()}/elements/${elementAId}`)
        .set(bearer(adminToken))
        .send({ title: 'Service A (corrected)' })
        .expect(200);
      expect(corrected.body.title).toBe('Service A (corrected)');
      expect(corrected.body.humanCorrected).toBe(true);

      // Reflected immediately — no separate re-index/propagation step to wait on.
      const map = await request(server).get(base()).set(bearer(memberToken)).expect(200);
      const el = (map.body.elements as Array<{ id: string; title: string; humanCorrected: boolean }>).find((e) => e.id === elementAId);
      expect(el?.title).toBe('Service A (corrected)');
      expect(el?.humanCorrected).toBe(true);
    });

    it('M3: relationship creation is admin-only; a non-admin member and a different org both get 403', async () => {
      const body = { fromElementId: elementAId, toElementId: elementBId };
      await request(server).post(`${base()}/relationships`).set(bearer(memberToken)).send(body).expect(403);
      await request(server).post(`${base()}/relationships`).set(bearer(otherOrgToken)).send(body).expect(403);

      const created = await request(server).post(`${base()}/relationships`).set(bearer(adminToken)).send(body).expect(201);
      relationshipId = created.body.id as string;
      expect(created.body.fromElementId).toBe(elementAId);
      expect(created.body.toElementId).toBe(elementBId);

      const map = await request(server).get(base()).set(bearer(adminToken)).expect(200);
      expect((map.body.relationships as Array<{ id: string }>).some((r) => r.id === relationshipId)).toBe(true);
    });

    it('M3: relationship correction is admin-only; a member is refused, an admin correction sets humanCorrected', async () => {
      await request(server).patch(`${base()}/relationships/${relationshipId}`).set(bearer(memberToken)).send({ confidence: 'unconfirmed' }).expect(403);

      const corrected = await request(server)
        .patch(`${base()}/relationships/${relationshipId}`)
        .set(bearer(adminToken))
        .send({ confidence: 'unconfirmed' })
        .expect(200);
      expect(corrected.body.confidence).toBe('unconfirmed');
      expect(corrected.body.humanCorrected).toBe(true);
    });

    it('M3: conflict resolution is admin-only', async () => {
      // A real conflict requires the worker-in-the-loop matching algorithm
      // (ArchitectureIngestConsumerService, WorkerAppModule-exclusive — see
      // this file's own header comment); this suite covers the permission
      // gate only, matching `matching.spec.ts`'s direct unit coverage of the
      // decision logic itself for the rest.
      await request(server)
        .post(`${base()}/conflicts/00000000-0000-0000-0000-000000000000/resolve`)
        .set(bearer(memberToken))
        .send({ resolution: 'keep_existing' })
        .expect(403);
      await request(server)
        .post(`${base()}/conflicts/00000000-0000-0000-0000-000000000000/resolve`)
        .set(bearer(otherOrgToken))
        .send({ resolution: 'keep_existing' })
        .expect(403);
    });

    it('M3: source deletion is admin-only; cross-tenant is refused with no leak', async () => {
      const uploadBase64 = Buffer.from('# Topology (T041 deletion test)\n\nEphemeral.').toString('base64');
      const upload = await request(server)
        .post(`${base()}/sources`)
        .set(bearer(adminToken))
        .send({ filename: 't041-delete-me.md', contentType: 'text/markdown', dataBase64: uploadBase64, domain: 'code' })
        .expect(202);
      const sourceId = upload.body.sourceId as string;

      await request(server).delete(`${base()}/sources/${sourceId}`).set(bearer(memberToken)).expect(403);
      // otherOrgToken is not a member of `slug` at all — refused before the
      // handler ever resolves this sourceId (M3), not a 404 that would leak
      // "this id belongs to someone".
      await request(server).delete(`${base()}/sources/${sourceId}`).set(bearer(otherOrgToken)).expect(403);
      await request(server).delete(`${base()}/sources/${sourceId}`).set(bearer(adminToken)).expect(200);

      // Gone, not merely marked — GET returns 404 for both regular org members and the owner.
      await request(server).get(`${base()}/sources/${sourceId}`).set(bearer(adminToken)).expect(404);
    });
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
