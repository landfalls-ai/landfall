// voice-providers.spec.ts — feature 051, T017/T018/T028: VoiceService wired to
// the REAL IntegrationsService against in-process SIMULATED LiveKit + Whisper
// servers (node:http, port 0 — no Docker, so this runs inside the autopilot's
// unit gate). IncidentsService is faked with an in-memory timeline (the same
// technique as apps/core-api/src/edge/declared-intent.spec.ts) — everything
// this file exercises is the credential-resolution + adapter-selection logic
// feature 051 adds, not the (already Testcontainers-tested) append path itself.
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { TokenVerifier } from 'livekit-server-sdk';
import type { TimelineEvent as TimelineEventDto } from '@landfall/contracts';
import { AwsIntegrationAdapter, InMemoryConfigStore } from '@landfall/integrations';
import type { PrismaService } from '@landfall/persistence';
import { IntegrationsService } from '../integrations/integrations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { VoiceService } from './voice.service';

// ---------------------------------------------------------------------------
// Simulated providers — REAL local HTTP servers, never a real credential.
// ---------------------------------------------------------------------------

/** Simulates one organization's LiveKit deployment: verifies the admin token's
 * SIGNATURE against the given (apiKey, apiSecret) — the substance of the risk
 * (research.md D10). */
async function startLiveKitServer(apiKey: string, apiSecret: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    req.resume();
    const auth = req.headers.authorization ?? '';
    const token = auth.replace(/^Bearer\s+/i, '');
    new TokenVerifier(apiKey, apiSecret)
      .verify(token)
      .then(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ rooms: [] }));
      })
      .catch(() => {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid token' }));
      });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `ws://127.0.0.1:${port}` };
}

/** Simulates an OpenAI-compatible Whisper endpoint. `setResponder` lets a test
 * change the answer AFTER `configure()`'s health check already passed against
 * the default 200 response. */
async function startWhisperServer(): Promise<{
  server: Server;
  baseUrl: string;
  setResponder: (fn: (res: ServerResponse) => void) => void;
}> {
  let responder: (res: ServerResponse) => void = (res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ language: 'en', segments: [] }));
  };
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => responder(res));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    setResponder: (fn) => {
      responder = fn;
    },
  };
}

function jsonResponder(status: number, body: unknown): (res: ServerResponse) => void {
  return (res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
}

// ---------------------------------------------------------------------------
// Fakes for the two collaborators feature 051 does NOT touch the internals of.
// ---------------------------------------------------------------------------

/** An in-memory stand-in for IncidentsService: exactly the three methods
 * VoiceService calls (getTimeline / appendEvent / resolveTenantId). The
 * append-path's own correctness (optimistic concurrency, audit, outbox) is
 * proven elsewhere (apps/core-api/test/integration/voice.integration-spec.ts);
 * this file is about WHICH adapter gets chosen and WHAT gets appended. */
function fakeIncidentsService(tenants: Record<string, string>) {
  const timelines = new Map<string, TimelineEventDto[]>();
  const key = (slug: string, incidentId: string) => `${slug}:${incidentId}`;

  const service = {
    async getTimeline(slug: string, incidentId: string): Promise<TimelineEventDto[]> {
      return [...(timelines.get(key(slug, incidentId)) ?? [])];
    },
    async appendEvent(
      slug: string,
      incidentId: string,
      dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      actor: string,
    ): Promise<TimelineEventDto> {
      const k = key(slug, incidentId);
      const list = timelines.get(k) ?? [];
      if (dto.expectedSeq !== list.length) throw new ConflictException('seq mismatch');
      const event: TimelineEventDto = {
        id: randomUUID(),
        incidentId,
        seq: list.length,
        type: dto.type,
        actorType: 'human',
        actorId: actor,
        payload: dto.payload,
        occurredAt: new Date().toISOString(),
      };
      list.push(event);
      timelines.set(k, list);
      return event;
    },
    async resolveTenantId(slug: string): Promise<string> {
      const id = tenants[slug];
      if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
      return id;
    },
  };
  return service as unknown as IncidentsService;
}

function fakeRealtimePublisher(): RealtimePublisher {
  return { publishVoicePartial: () => undefined } as unknown as RealtimePublisher;
}

/** A REAL IntegrationsService (registry, verify-before-save, resolution) over
 * an in-memory config store + a faked slug->tenant resolver — so `configure()`
 * genuinely runs the livekit/whisper adapter's verify() against our simulated
 * servers before persisting, exactly like production (FR-008/SC-007). */
function buildIntegrationsService(tenants: Record<string, string>): IntegrationsService {
  const prisma = {
    async $queryRaw(_strings: TemplateStringsArray, slug: string) {
      return [{ id: tenants[slug] ?? null }];
    },
  } as unknown as PrismaService;
  const mailer = { send: async () => undefined } as unknown as import('../onboarding/mailer.service').MailerService;
  const config = { publicBaseUrl: 'https://app.test', nodeEnv: 'test' } as unknown as import('@landfall/config').AppConfigService;
  return new IntegrationsService(prisma, new InMemoryConfigStore(), mailer, config, new AwsIntegrationAdapter());
}

const ACME = '0199a0f0-0000-7000-8000-0000000000a1';
const BETA = '0199a0f0-0000-7000-8000-0000000000b2';
const INCIDENT = 'inc-1';
const ACTOR = 'user-42';

describe('VoiceService — real LiveKit token resolution (051, T017)', () => {
  let liveKit: { server: Server; url: string };

  afterEach(() => {
    liveKit?.server.close();
  });

  it('SC-001: no connection configured -> the EXISTING simulated token, byte-identical to today', async () => {
    const integrations = buildIntegrationsService({ acme: ACME });
    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);

    const token = await voice.issueToken('acme', INCIDENT, ACTOR);
    expect(token).toMatchObject({ simulated: true, url: 'wss://simulated.local/rtc' });
    expect(token.token.startsWith('sim.')).toBe(true);
  });

  it('SC-002: exactly one connection -> a REAL token the simulated LiveKit server accepts', async () => {
    const apiKey = `key_${randomBytes(4).toString('hex')}`;
    const apiSecret = randomBytes(32).toString('hex');
    liveKit = await startLiveKitServer(apiKey, apiSecret);

    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'livekit', { url: liveKit.url, apiKey, apiSecret });

    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);
    const token = await voice.issueToken('acme', INCIDENT, ACTOR);

    expect(token.simulated).toBe(false);
    expect(token.url).toBe(liveKit.url);
    expect(token.room).toBe(`acme:${INCIDENT}`);
    const claims = await new TokenVerifier(apiKey, apiSecret).verify(token.token);
    expect(claims.sub).toBe(ACTOR);
    expect(claims.video).toMatchObject({ room: `acme:${INCIDENT}`, roomJoin: true });
  });

  it('SC-004: two unnamed connections -> 409 ambiguous naming both candidates — never a guess', async () => {
    const secretEast = randomBytes(16).toString('hex');
    const secretWest = randomBytes(16).toString('hex');
    const east = await startLiveKitServer('key-east', secretEast);
    const west = await startLiveKitServer('key-west', secretWest);
    try {
      const integrations = buildIntegrationsService({ acme: ACME });
      await integrations.configure('acme', 'livekit', { url: east.url, apiKey: 'key-east', apiSecret: secretEast }, { connectionId: 'east' });
      await integrations.configure('acme', 'livekit', { url: west.url, apiKey: 'key-west', apiSecret: secretWest }, { connectionId: 'west' });

      const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);
      await expect(voice.issueToken('acme', INCIDENT, ACTOR)).rejects.toMatchObject({ response: { error: 'ambiguous' } });
    } finally {
      east.server.close();
      west.server.close();
    }
  });

  it('SC-004: named-but-deleted connection -> 409 unknown-connection, never repointed at whatever remains', async () => {
    const apiKey = `key_${randomBytes(4).toString('hex')}`;
    const apiSecret = randomBytes(32).toString('hex');
    liveKit = await startLiveKitServer(apiKey, apiSecret);
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'livekit', { url: liveKit.url, apiKey, apiSecret }, { connectionId: 'default' });

    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);
    await expect(voice.issueToken('acme', INCIDENT, ACTOR, 'ghost')).rejects.toMatchObject({
      response: { error: 'unknown-connection' },
    });
  });
});

describe('VoiceService — LiveKit tenant isolation (051, T018 / SC-003)', () => {
  it('two organizations, two secrets: each token verifies only under its OWN secret and names only its OWN room + url', async () => {
    const keyA = `key_${randomBytes(4).toString('hex')}`;
    const secretA = randomBytes(32).toString('hex');
    const keyB = `key_${randomBytes(4).toString('hex')}`;
    const secretB = randomBytes(32).toString('hex');
    const serverA = await startLiveKitServer(keyA, secretA);
    const serverB = await startLiveKitServer(keyB, secretB);

    try {
      const integrations = buildIntegrationsService({ acme: ACME, beta: BETA });
      await integrations.configure('acme', 'livekit', { url: serverA.url, apiKey: keyA, apiSecret: secretA });
      await integrations.configure('beta', 'livekit', { url: serverB.url, apiKey: keyB, apiSecret: secretB });

      const voice = new VoiceService(fakeIncidentsService({ acme: ACME, beta: BETA }), fakeRealtimePublisher(), integrations);
      const tokenA = await voice.issueToken('acme', INCIDENT, 'alice');
      const tokenB = await voice.issueToken('beta', INCIDENT, 'bob');

      expect(tokenA.url).toBe(serverA.url);
      expect(tokenB.url).toBe(serverB.url);

      await expect(new TokenVerifier(keyA, secretA).verify(tokenA.token)).resolves.toBeTruthy();
      await expect(new TokenVerifier(keyB, secretB).verify(tokenA.token)).rejects.toBeTruthy();
      await expect(new TokenVerifier(keyB, secretB).verify(tokenB.token)).resolves.toBeTruthy();
      await expect(new TokenVerifier(keyA, secretA).verify(tokenB.token)).rejects.toBeTruthy();

      const claimsA = await new TokenVerifier(keyA, secretA).verify(tokenA.token);
      expect(claimsA.video?.room).toBe(`acme:${INCIDENT}`);
    } finally {
      serverA.server.close();
      serverB.server.close();
    }
  });
});

describe('VoiceService — audio transcription via Whisper (051, T028)', () => {
  let whisper: { server: Server; baseUrl: string; setResponder: (fn: (res: ServerResponse) => void) => void };

  afterEach(() => {
    whisper?.server.close();
  });

  const AUDIO_B64 = Buffer.from('not real audio, just bytes for the test').toString('base64');

  it('409 transcription_not_configured when no whisper connection exists (even with an active recording)', async () => {
    const integrations = buildIntegrationsService({ acme: ACME });
    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);
    await voice.startRecording('acme', INCIDENT, true, ACTOR);

    await expect(
      voice.transcribeAudio('acme', INCIDENT, { audio: AUDIO_B64, contentType: 'audio/webm' }, ACTOR),
    ).rejects.toMatchObject({ response: { error: 'transcription_not_configured' } });
  });

  it('409 recording_not_active when no consented recording is open (even with whisper configured)', async () => {
    whisper = await startWhisperServer();
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'whisper', { baseUrl: whisper.baseUrl });
    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);

    await expect(
      voice.transcribeAudio('acme', INCIDENT, { audio: AUDIO_B64, contentType: 'audio/webm' }, ACTOR),
    ).rejects.toMatchObject({ response: { error: 'recording_not_active' } });
  });

  it('happy path: verbatim Hebrew text + the engine language land on the timeline as voice.segment (SC-005), and the summary picks them up', async () => {
    whisper = await startWhisperServer();
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'whisper', { baseUrl: whisper.baseUrl });
    const incidents = fakeIncidentsService({ acme: ACME });
    const voice = new VoiceService(incidents, fakeRealtimePublisher(), integrations);
    await voice.startRecording('acme', INCIDENT, true, ACTOR);

    const hebrewText = 'רואה קפיצה בלייטנסי אחרי הדיפלוי';
    whisper.setResponder(jsonResponder(200, { language: 'he', segments: [{ start: 0, end: 2.5, text: hebrewText }] }));

    const result = await voice.transcribeAudio('acme', INCIDENT, { audio: AUDIO_B64, contentType: 'audio/webm' }, ACTOR);
    expect(result).toEqual({ engine: 'whisper', appended: 1, lang: 'he' });

    const timeline = await incidents.getTimeline('acme', INCIDENT);
    const segments = timeline.filter((e) => e.type === 'voice.segment');
    expect(segments).toHaveLength(1);
    expect(segments[0].payload).toMatchObject({
      speaker: ACTOR, // the VERIFIED session subject, never body-supplied (FR-013)
      text: hebrewText, // byte-identical, no normalization/translation
      lang: 'he',
      startMs: 0,
      endMs: 2500,
      provenance: { engine: 'whisper', mode: 'batch' },
    });

    const summary = await voice.summary('acme', INCIDENT);
    expect(summary.segmentCount).toBe(1);
    expect(summary.digest[0]).toContain(hebrewText);
  });

  it('400 audio_too_large over the cap — REFUSED, never truncated, nothing appended', async () => {
    whisper = await startWhisperServer();
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'whisper', { baseUrl: whisper.baseUrl });
    const incidents = fakeIncidentsService({ acme: ACME });
    const voice = new VoiceService(incidents, fakeRealtimePublisher(), integrations);
    await voice.startRecording('acme', INCIDENT, true, ACTOR);

    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
    await expect(
      voice.transcribeAudio('acme', INCIDENT, { audio: oversized, contentType: 'audio/webm' }, ACTOR),
    ).rejects.toMatchObject({ response: { error: 'audio_too_large' } });
    expect(await incidents.getTimeline('acme', INCIDENT)).toHaveLength(1); // only recording_started
  });

  it('400 invalid_audio for an unsupported content type', async () => {
    whisper = await startWhisperServer();
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'whisper', { baseUrl: whisper.baseUrl });
    const voice = new VoiceService(fakeIncidentsService({ acme: ACME }), fakeRealtimePublisher(), integrations);
    await voice.startRecording('acme', INCIDENT, true, ACTOR);

    await expect(
      voice.transcribeAudio('acme', INCIDENT, { audio: AUDIO_B64, contentType: 'application/pdf' }, ACTOR),
    ).rejects.toMatchObject({ response: { error: 'invalid_audio' } });
  });

  it('502 transcription_failed on a provider error — ZERO events appended (SC-006)', async () => {
    whisper = await startWhisperServer();
    const integrations = buildIntegrationsService({ acme: ACME });
    await integrations.configure('acme', 'whisper', { baseUrl: whisper.baseUrl });
    const incidents = fakeIncidentsService({ acme: ACME });
    const voice = new VoiceService(incidents, fakeRealtimePublisher(), integrations);
    await voice.startRecording('acme', INCIDENT, true, ACTOR);

    whisper.setResponder(jsonResponder(500, { error: 'boom' }));
    await expect(
      voice.transcribeAudio('acme', INCIDENT, { audio: AUDIO_B64, contentType: 'audio/webm' }, ACTOR),
    ).rejects.toMatchObject({ response: { error: 'transcription_failed' } });

    const timeline = await incidents.getTimeline('acme', INCIDENT);
    expect(timeline.filter((e) => e.type === 'voice.segment')).toHaveLength(0);
  });
});
