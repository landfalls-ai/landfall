// voice-recording-disabled.integration-spec.ts — feature 051, SC-013. A
// SEPARATE file from voice-recording.integration-spec.ts (rather than a
// second describe block there) because VoiceModule reads
// `process.env.VOICE_AUDIO_ENABLED` at import time — a static `@Module`
// decorator's metadata is fixed once the class is first evaluated — and two
// `startStack()` calls sharing one Jest module registry within a single file
// reuse that first evaluation. Separate spec files each get a fresh module
// registry, so this file's `require('../../src/app.module')` genuinely
// re-evaluates VoiceModule with the flag off.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('feature 051 SC-013 — VOICE_AUDIO_ENABLED=false: routes absent, recording_started payload unchanged', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'voice-recording-disabled-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    delete process.env.VOICE_AUDIO_ENABLED; // explicit default-OFF (FR-001)
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'voice-recording-disabled-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Voice Recording Disabled Org', slug })
      .expect(201);
    const inc = await request(server).post(`/o/${slug}/incidents`).set('Authorization', `Bearer ${token}`).expect(201);
    incidentId = (inc.body as { id: string }).id;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('the audio/list/playback/retention-admin/expire routes do not exist (404)', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/voice/recordings/00000000-0000-0000-0000-000000000000/audio`)
      .set(auth)
      .send({ contentType: 'audio/webm', dataBase64: 'AA==' })
      .expect(404);
    await request(server).get(`/o/${slug}/incidents/${incidentId}/voice/recordings`).set(auth).expect(404);
    await request(server).get(`/o/${slug}/voice/retention`).set(auth).expect(404);
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/voice/recordings/00000000-0000-0000-0000-000000000000/expire`)
      .set(auth)
      .expect(404);
  }, 60_000);

  it('recording/start is byte-identical to the pre-051 payload (no recordingId/retentionDays/expiresAt)', async () => {
    const res = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/voice/recording/start`)
      .set('Authorization', `Bearer ${token}`)
      .send({ consent: true })
      .expect(201);
    expect(Object.keys(res.body).sort()).toEqual(['provenance', 'recording'].sort());
    expect(res.body).toEqual({ recording: true, provenance: res.body.provenance });

    const stop = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/voice/recording/stop`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(stop.body).toEqual({ recording: false });
  }, 60_000);
});
