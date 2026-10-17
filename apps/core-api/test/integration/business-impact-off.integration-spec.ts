// business-impact-off.integration-spec.ts — specs/20261017-business-process-impact, FR-018 / SC-007.
// BUSINESS_IMPACT_ENABLED unset (the shipped default): the new routes do not exist, and the architecture map
// the feature extends behaves exactly as before.
import request from 'supertest';
import type { Server } from 'node:http';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('Business-process impact (flag off, the default)', () => {
  jest.setTimeout(300_000);
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let incidentId: string;
  const slug = 'bp-off-org';
  const bearer = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    localstack = await startLocalStack();
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.ARTIFACTS_BUCKET = 'landfall-artifacts-test';
    delete process.env.BUSINESS_IMPACT_ENABLED;
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'bp-off-admin@example.com');
    await request(server).post('/onboarding/organizations').set(bearer()).send({ name: 'BP Off Org', slug }).expect(201);
    incidentId = ((await request(server).post(`/o/${slug}/incidents`).set(bearer()).expect(201)).body as { id: string }).id;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await localstack?.stop();
  }, 60_000);

  it('does not register the catalog, impact or report routes', async () => {
    await request(server).get(`/o/${slug}/architecture-map/processes`).set(bearer()).expect(404);
    await request(server).post(`/o/${slug}/architecture-map/processes`).set(bearer()).send({ title: 'X' }).expect(404);
    await request(server).post(`/o/${slug}/architecture-map/process-questionnaire`).set(bearer()).send({ answers: [] }).expect(404);
    await request(server).get(`/o/${slug}/incidents/${incidentId}/business-impact`).set(bearer()).expect(404);
    await request(server).post(`/o/${slug}/incidents/${incidentId}/process-impact`).set(bearer()).send({ processId: 'x' }).expect(404);
  });

  it('leaves the architecture map itself untouched', async () => {
    const res = await request(server).get(`/o/${slug}/architecture-map`).set(bearer()).expect(200);
    expect(res.body).toEqual({ elements: [], relationships: [], conflicts: [] });
  });
});
