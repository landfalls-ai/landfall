// voice.integration-spec.ts — feature 020b. Boots the real stack: join a voice room
// (simulated token), gate recording on consent, ingest transcript segments as voice.*
// timeline events, and read the voice summary. No real SFU/STT — simulated adapter.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('war-room voice (feature 020b) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'voice-org';
  let token: string;
  let incidentId: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'voice-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Voice Org', slug }).expect(201);
    incidentId = ((await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string }).id;
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  it('issues a simulated room token (no real SFU credential)', async () => {
    const res = await request(server).post(`/o/${slug}/incidents/${incidentId}/voice/token`).set(auth()).expect(201);
    const t = res.body as { token: string; simulated: boolean; url: string };
    expect(t.simulated).toBe(true);
    expect(t.token.startsWith('sim.')).toBe(true);
  }, 60_000);

  it('recording is consent-gated: 400 without consent, 201 with consent', async () => {
    await request(server).post(`/o/${slug}/incidents/${incidentId}/voice/recording/start`).set(auth()).send({}).expect(400);
    await request(server).post(`/o/${slug}/incidents/${incidentId}/voice/recording/start`).set(auth()).send({ consent: true }).expect(201);
  }, 60_000);

  it('ingests transcript segments as voice.segment events and projects a summary', async () => {
    await request(server).post(`/o/${slug}/incidents/${incidentId}/voice/segments`).set(auth()).send({
      engine: 'mock',
      segments: [
        { speaker: 'alice', startMs: 0, endMs: 4000, text: 'The 5xx started after the deploy.', lang: 'en' },
        { speaker: 'bob', startMs: 5000, endMs: 9000, text: 'רואה קפיצה ב-latency.', lang: 'he' },
        { speaker: 'alice', startMs: 10000, endMs: 12000, text: "Let's roll back.", lang: 'en' },
      ],
    }).expect(201);

    const res = await request(server).get(`/o/${slug}/incidents/${incidentId}/voice/summary`).set(auth()).expect(200);
    const s = res.body as { segmentCount: number; totalTalkMs: number; languages: string[]; speakers: Array<{ speaker: string; utterances: number }>; digest: string[] };
    expect(s.segmentCount).toBe(3);
    expect(s.totalTalkMs).toBe(10_000);
    expect(s.languages).toEqual(expect.arrayContaining(['en', 'he']));
    expect(s.speakers.find((x) => x.speaker === 'alice')?.utterances).toBe(2);
    expect(s.digest[0]).toBe('[0:00] alice: The 5xx started after the deploy.');
  }, 60_000);

  it('transcribes utterances via the mock STT (he/en detection) → voice.segment events', async () => {
    // fresh incident so the summary is isolated to this transcription
    const inc2 = ((await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string }).id;
    await request(server).post(`/o/${slug}/incidents/${inc2}/voice/transcribe`).set(auth()).send({
      mode: 'batch',
      utterances: [
        { speaker: 'alice', text: 'The deploy caused the 5xx.', durationMs: 4000 },
        { speaker: 'bob', text: 'רואה קפיצה בלייטנסי.', durationMs: 3000 },
      ],
    }).expect(201);
    const res = await request(server).get(`/o/${slug}/incidents/${inc2}/voice/summary`).set(auth()).expect(200);
    const s = res.body as { segmentCount: number; languages: string[] };
    expect(s.segmentCount).toBe(2);
    expect(s.languages).toEqual(expect.arrayContaining(['en', 'he'])); // detected per segment
  }, 60_000);

  it('requires authentication (401 without a token)', async () => {
    await request(server).get(`/o/${slug}/incidents/${incidentId}/voice/summary`).expect(401);
  });
});
