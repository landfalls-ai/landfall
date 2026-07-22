// dashboards.integration-spec.ts — feature 003 end-to-end over the real app.
//
// Boots the real NestJS app against ephemeral Postgres/NATS/OpenFGA/MailHog,
// onboards a user + org + incident, then builds a per-incident dashboard through
// the real dashboard engine (build → sign → publish → append a version event on
// the incident timeline) and reads it back, including replay of a past version.
// No external telemetry is configured, so live widget-data resolves to a handled
// error (graceful degradation) rather than crashing — the build/version/replay
// path is fully exercised.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('dashboards (feature 003)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'dash-org';
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'dash-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Dash Org', slug })
      .expect(201);
    const inc = await request(server)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    incidentId = inc.body.id as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('builds a dashboard (v1) with signed widget modules + provenance', async () => {
    const res = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/dashboard`)
      .set(auth())
      .send({ widgets: [{ type: 'chart', title: '5xx', question: 'cloudfront 5xx' }, { type: 'stat', title: 'p99', question: 'origin p99' }] })
      .expect(201);

    expect(res.body.version).toBe(1);
    expect(res.body.widgets).toHaveLength(2);
    // each widget built + signed (has a moduleId + hash) and is provenance-linked
    expect(res.body.widgets[0].moduleId).toMatch(/^mod_/);
    expect(res.body.provenance).toHaveLength(2);
    expect(res.body.provenance[0].hash).toMatch(/^sha256:/);
  });

  it('reads back the current dashboard and reflects a new version on modify', async () => {
    const v1 = await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard`).set(auth()).expect(200);
    expect(v1.body.version).toBe(1);

    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/dashboard`)
      .set(auth())
      .send({ widgets: [{ type: 'logView', title: 'errors', question: 'eu-west-1 errors' }] })
      .expect(201);

    const current = await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard`).set(auth()).expect(200);
    expect(current.body.version).toBe(2);

    const versions = await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard/versions`).set(auth()).expect(200);
    expect(versions.body.map((v: { version: number }) => v.version)).toEqual([1, 2]);
  });

  it('replays an earlier version (layout + widget defs)', async () => {
    const v1 = await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard/versions/1`).set(auth()).expect(200);
    expect(v1.body.version).toBe(1);
    expect(v1.body.widgets.map((w: { type: string }) => w.type)).toEqual(['chart', 'stat']);
  });

  it('resolves widget data (handled degradation without live telemetry)', async () => {
    const dash = await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard`).set(auth()).expect(200);
    const widgetId = dash.body.widgets[0].id as string;
    const res = await request(server).get(`/o/${slug}/incidents/${incidentId}/widgets/${widgetId}/data`).set(auth()).expect(200);
    // either produced data or a structured error — never a crash
    expect(res.body).toHaveProperty('widgetId', widgetId);
    expect(res.body.data !== undefined || res.body.error !== undefined).toBe(true);
  });

  it('denies an unauthenticated request (no session)', async () => {
    await request(server).get(`/o/${slug}/incidents/${incidentId}/dashboard`).expect(401);
  });
});
