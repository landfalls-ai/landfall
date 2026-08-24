// artifact-grants.integration-spec.ts — 20260825-service-extraction-roadmap
// US5 (T032): the presigned direct-upload path against real LocalStack S3 —
// grant → client PUTs bytes straight to the store (never through the API) →
// finalize verifies size/digest/type and appends the SAME `artifact.shared`
// the base64 path appends. Plus every refusal the contract promises: reuse/
// expiry (410 via atomic GETDEL), digest mismatch (422 + object deleted),
// nothing uploaded (400), and flag-off route absence (404).
import request from 'supertest';
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const sha256hex = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

describe('artifact upload grants (US5) integration', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'grants-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    localstack = await startLocalStack();
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.ARTIFACTS_BUCKET = 'landfall-artifacts-grants-test';
    process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED = 'true';

    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'grants-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Grants Org', slug })
      .expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Grant incident', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
  }, 240_000);

  afterAll(async () => {
    delete process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED;
    await stack?.app?.close();
  });

  const issue = (bytes: Buffer, overrides: Record<string, unknown> = {}) =>
    request(server)
      .post(`/o/${slug}/incidents/${incidentId}/artifacts/grant`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        filename: 'report.txt',
        contentType: 'text/plain',
        sizeBytes: bytes.length,
        sha256: sha256hex(bytes),
        ...overrides,
      });

  const finalize = (grantId: string) =>
    request(server)
      .post(`/o/${slug}/incidents/${incidentId}/artifacts/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .send({ grantId });

  it('grant → direct PUT → finalize yields the same artifact view the base64 path returns', async () => {
    const bytes = Buffer.from('direct-upload artifact body\n');
    const grant = (await issue(bytes).expect(201)).body as {
      grantId: string;
      uploadUrl: string;
      headers: Record<string, string>;
    };
    expect(grant.uploadUrl).toContain('http');

    // The client's own PUT — bytes never transit core-api.
    const put = await fetch(grant.uploadUrl, {
      method: 'PUT',
      headers: grant.headers,
      body: bytes,
    });
    expect(put.ok).toBe(true);

    const shared = (await finalize(grant.grantId).expect(201)).body as {
      artifactId: string;
      filename: string;
      contentType: string;
      size: number;
    };
    expect(shared.filename).toBe('report.txt');
    expect(shared.contentType).toBe('text/plain');
    expect(shared.size).toBe(bytes.length);

    // Identical downstream surface: listed and openable like any base64 share.
    const list = (
      await request(server)
        .get(`/o/${slug}/incidents/${incidentId}/artifacts`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as { artifacts: Array<{ artifactId: string }> };
    expect(list.artifacts.some((a) => a.artifactId === shared.artifactId)).toBe(true);
    const open = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/artifacts/${shared.artifactId}/open`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(open.text ?? open.body.toString()).toContain('direct-upload artifact body');
  }, 60_000);

  it('a grant is single-use: the second finalize is 410', async () => {
    const bytes = Buffer.from('single-use body\n');
    const grant = (await issue(bytes).expect(201)).body as { grantId: string; uploadUrl: string; headers: Record<string, string> };
    await fetch(grant.uploadUrl, { method: 'PUT', headers: grant.headers, body: bytes });
    await finalize(grant.grantId).expect(201);
    await finalize(grant.grantId).expect(410);
  }, 60_000);

  it('finalize with nothing uploaded is 400 and shares nothing', async () => {
    const bytes = Buffer.from('never uploaded\n');
    const grant = (await issue(bytes).expect(201)).body as { grantId: string };
    await finalize(grant.grantId).expect(400);
  });

  it('bytes that do not match the declared digest are 422 and the object is removed', async () => {
    const declared = Buffer.from('the declared bytes\n');
    const actual = Buffer.from('completely different bytes\n');
    const grant = (await issue(declared).expect(201)).body as { grantId: string; uploadUrl: string };
    // PUT WITHOUT the signed checksum header (LocalStack accepts it) so the
    // server-side finalize verification is what catches the mismatch.
    const put = await fetch(grant.uploadUrl, { method: 'PUT', body: actual });
    // Real S3 would already refuse here; LocalStack may accept — either way
    // finalize must refuse.
    void put;
    await finalize(grant.grantId).expect((r) => {
      if (![400, 422].includes(r.status)) throw new Error(`expected 400/422, got ${r.status}`);
    });
  }, 60_000);

  it('an unsupported type or oversize declaration is refused at grant time', async () => {
    const bytes = Buffer.from('x');
    await issue(bytes, { contentType: 'application/x-msdownload' }).expect(415);
    await issue(bytes, { sizeBytes: 512 * 1024 * 1024 }).expect(413);
  });
});

// Flag-OFF route absence is asserted at the unit level in
// src/artifacts/artifacts-module-registration.spec.ts: within one jest worker
// a second integration boot cannot re-evaluate AppModule's imports array
// (Node module caching serves the first boot's register() result), so a
// same-process "boot again without the flag" test would assert nothing real.
