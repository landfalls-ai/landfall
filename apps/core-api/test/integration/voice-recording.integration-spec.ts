// voice-recording.integration-spec.ts — feature 051 (audio recording egress +
// retention for voice, GitHub issue #124). Boots the real stack + a real
// LocalStack S3 with VOICE_AUDIO_ENABLED=true (the REST of the suite runs
// with it off — voice.integration-spec.ts / voice-streaming.integration-spec.ts
// are unmodified elsewhere, SC-010). Drives capture → playback → the
// retention sweep → admin retention configuration against real infrastructure,
// because the two guarantees that matter most here — RLS isolation and "the
// bytes are actually gone" — are precisely the ones a mock would report as
// passing.
import request from 'supertest';
import type { Server } from 'node:http';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import { ObjectStore } from '../../src/object-store/object-store.port';
import { VoiceRetentionService } from '../../src/voice/voice-retention.service';
import { recordingObjectKey, recordingOutputKey } from '@landfall/voice';

const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64');
const AUDIO_BYTES = Buffer.from('fake-webm-audio-bytes-for-testing-only');

interface RecordingRow {
  recordingId: string;
  startedAt: string;
  stoppedAt: string | null;
  chunkCount: number;
  totalBytes: number;
  contentType: string | null;
  retentionDays: number;
  expiresAt: string;
  state: string;
  playbackAvailable: boolean;
}

describe('audio recording egress + retention (feature 051) integration', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;

  const slug = 'voice-recording-org';
  let ownerToken: string;
  let memberToken: string;
  let incidentId: string;

  const otherSlug = 'voice-recording-org-2';
  let otherToken: string;
  let otherIncidentId: string;

  const auth = (t: string = ownerToken) => ({ Authorization: `Bearer ${t}` });
  const base = (inc = incidentId, s = slug) => `/o/${s}/incidents/${inc}/voice`;

  beforeAll(async () => {
    localstack = await startLocalStack();
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.ARTIFACTS_BUCKET = 'landfall-voice-recordings-test';
    process.env.VOICE_AUDIO_ENABLED = 'true';
    process.env.VOICE_RETENTION_DAYS_DEFAULT = '30';
    process.env.VOICE_RETENTION_DAYS_MAX = '90';
    process.env.VOICE_MAX_AUDIO_CHUNK_BYTES = String(1024); // 1 KiB, small so the cap test is cheap
    process.env.VOICE_MAX_RECORDING_BYTES = String(4 * 1024); // 4 KiB

    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'voice-recording-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Voice Recording Org', slug })
      .expect(201);

    await request(server)
      .post(`/o/${slug}/invitations`)
      .set(auth())
      .send({ email: 'voice-recording-member@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'voice-recording-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    const inc = await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201);
    incidentId = (inc.body as { id: string }).id;

    otherToken = await onboardUser(stack.app, 'voice-recording-other@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'Other Org', slug: otherSlug })
      .expect(201);
    const otherInc = await request(server).post(`/o/${otherSlug}/incidents`).set(auth(otherToken)).expect(201);
    otherIncidentId = (otherInc.body as { id: string }).id;
  }, 240_000);

  afterAll(async () => {
    delete process.env.VOICE_AUDIO_ENABLED;
    delete process.env.VOICE_RETENTION_DAYS_DEFAULT;
    delete process.env.VOICE_RETENTION_DAYS_MAX;
    delete process.env.VOICE_MAX_AUDIO_CHUNK_BYTES;
    delete process.env.VOICE_MAX_RECORDING_BYTES;
    await stack?.stop();
    await localstack?.stop();
  }, 60_000);

  /** Starts a fresh consented recording on `incidentId` and returns its id. */
  async function startRecording(incId = incidentId, s = slug, token = ownerToken): Promise<{ recordingId: string; expiresAt: string; retentionDays: number }> {
    const res = await request(server)
      .post(`${base(incId, s)}/recording/start`)
      .set(auth(token))
      .send({ consent: true })
      .expect(201);
    return res.body as { recordingId: string; expiresAt: string; retentionDays: number };
  }

  // ---- US1: capture (SC-001, SC-002, SC-004, policy refusals) -------------

  it('SC-001: uploads two chunks, reads them back byte-identically, key contains tenant + incident', async () => {
    const { recordingId, expiresAt } = await startRecording();
    expect(expiresAt).toBeTruthy(); // SC-004: non-null expiry from creation

    const c1 = Buffer.concat([AUDIO_BYTES, Buffer.from('-chunk0')]);
    const c2 = Buffer.concat([AUDIO_BYTES, Buffer.from('-chunk1')]);

    const up1 = await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(c1) })
      .expect(201);
    expect(up1.body).toMatchObject({ recordingId, seq: 0, size: c1.length, chunkCount: 1 });

    const up2 = await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(c2) })
      .expect(201);
    expect(up2.body).toMatchObject({ recordingId, seq: 1, chunkCount: 2 });

    const fetch0 = await request(server).get(`${base()}/recordings/${recordingId}/audio/0`).set(auth()).expect(200);
    expect(Buffer.compare(fetch0.body as Buffer, c1)).toBe(0);
    expect(fetch0.headers['content-type']).toBe('audio/webm');
    expect(fetch0.headers['cache-control']).toBe('private, no-store');

    const fetch1 = await request(server).get(`${base()}/recordings/${recordingId}/audio/1`).set(auth()).expect(200);
    expect(Buffer.compare(fetch1.body as Buffer, c2)).toBe(0);

    // no signed URL / bucket / key anywhere in any response so far
    expect(JSON.stringify(up1.body)).not.toMatch(/tenants\/|amazonaws|X-Amz-Signature/i);

    await request(server).post(`${base()}/recording/stop`).set(auth()).expect(201);
  }, 60_000);

  it('SC-002: refuses an upload with no active recording, after stop, and against a mismatched recordingId — zero bytes, ledger unchanged', async () => {
    // no active recording at all on a fresh incident
    const fresh = await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201);
    const freshIncId = (fresh.body as { id: string }).id;
    await request(server)
      .post(`${base(freshIncId)}/recordings/00000000-0000-0000-0000-000000000000/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(404); // unknown id

    const { recordingId } = await startRecording(freshIncId);
    await request(server).post(`${base(freshIncId)}/recording/stop`).set(auth()).expect(201);
    // after stop: refused
    const afterStop = await request(server)
      .post(`${base(freshIncId)}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(409);
    expect(afterStop.body).toEqual({ error: 'recording_not_active' });

    // mismatched recordingId while ANOTHER recording is active
    const { recordingId: active2 } = await startRecording(freshIncId);
    const mismatched = await request(server)
      .post(`${base(freshIncId)}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(409);
    expect(mismatched.body).toEqual({ error: 'recording_not_active' });

    const list = (await request(server).get(`${base(freshIncId)}/recordings`).set(auth()).expect(200)).body as { recordings: RecordingRow[] };
    const activeRow = list.recordings.find((r) => r.recordingId === active2)!;
    expect(activeRow.chunkCount).toBe(0);
    expect(activeRow.totalBytes).toBe(0);

    await request(server).post(`${base(freshIncId)}/recording/stop`).set(auth()).expect(201);
  }, 60_000);

  it('policy refusals: off-list type (415), a second chunk with a different type (415), and an over-cap chunk (413) — nothing stored, nothing truncated', async () => {
    const { recordingId } = await startRecording();

    const badType = await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/flac', dataBase64: b64(AUDIO_BYTES) })
      .expect(415);
    expect(badType.body).toEqual({ error: 'unsupported_audio_type' });

    await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(201);

    const mismatch = await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/ogg', dataBase64: b64(AUDIO_BYTES) })
      .expect(415);
    expect(mismatch.body).toEqual({ error: 'unsupported_audio_type' });

    // over the 1 KiB per-chunk cap (VOICE_MAX_AUDIO_CHUNK_BYTES set above)
    const huge = Buffer.alloc(2048, 0x61);
    const tooLarge = await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(huge) })
      .expect(413);
    expect(tooLarge.body).toEqual({ error: 'chunk_too_large' });

    const list = (await request(server).get(`${base()}/recordings`).set(auth()).expect(200)).body as { recordings: RecordingRow[] };
    const row = list.recordings.find((r) => r.recordingId === recordingId)!;
    expect(row.chunkCount).toBe(1); // only the one accepted chunk

    await request(server).post(`${base()}/recording/stop`).set(auth()).expect(201);
  }, 60_000);

  it('SC-012: an object-store write failure leaves the ledger over-counting, never under-counting', async () => {
    const { recordingId } = await startRecording();
    const store = stack.app.get(ObjectStore);
    const putSpy = jest.spyOn(store, 'put').mockRejectedValueOnce(new Error('simulated store outage'));

    await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(500);
    putSpy.mockRestore();

    const list = (await request(server).get(`${base()}/recordings`).set(auth()).expect(200)).body as { recordings: RecordingRow[] };
    const row = list.recordings.find((r) => r.recordingId === recordingId)!;
    // The ledger already advanced before the failed write (FR-006) — it
    // reports a chunk that is NOT actually in the store (over-count, the
    // accepted safe direction), never fewer than the store holds.
    expect(row.chunkCount).toBe(1);

    // A subsequent sweep over this (not-yet-expired) recording's phantom key is a clean no-op.
    const retention = stack.app.get(VoiceRetentionService);
    await expect(
      retention.expireOne(
        await tenantIdFor(slug),
        { id: recordingId, incidentId, chunkCount: row.chunkCount, totalBytes: row.totalBytes, contentType: 'audio/webm', expiresAt: new Date(row.expiresAt), outputKey: null },
        'admin-expire',
      ),
    ).resolves.toBe(true);
  }, 60_000);

  it('an Egress recording (single mixdown at outputKey) is expired by deleting THAT key, never the legacy per-chunk key', async () => {
    const { recordingId } = await startRecording();
    const tenantId = await tenantIdFor(slug);
    const store = stack.app.get(ObjectStore);
    const outputKey = recordingOutputKey(tenantId, incidentId, recordingId, '.mp3');
    await store.put(outputKey, AUDIO_BYTES, 'audio/mpeg');

    // Simulate what VoiceRecordingService.stopRecording persists for a real
    // Egress recording (single-file mixdown, never per-chunk) — this test
    // never involves the real LiveKit/Egress adapter, only the DB+store
    // shape a completed Egress recording leaves behind.
    await stack.prisma.$executeRawUnsafe(
      `UPDATE voice_recordings SET output_key = '${outputKey}', content_type = 'audio/mpeg', chunk_count = 1, expires_at = now() - interval '1 hour' WHERE id = '${recordingId}'::uuid`,
    );

    await expect(store.exists(outputKey)).resolves.toBe(true);
    const legacyChunkKey = recordingObjectKey(tenantId, incidentId, recordingId, 0, '.mp3');

    const retention = stack.app.get(VoiceRetentionService);
    await expect(retention.sweep()).resolves.toMatchObject({ recordingsExpired: expect.any(Number) });

    // The real mixdown is gone...
    await expect(store.exists(outputKey)).resolves.toBe(false);
    // ...and the sweep never touched the legacy per-chunk key, which was
    // never written for this recording in the first place.
    await expect(store.exists(legacyChunkKey)).resolves.toBe(false);

    const afterSweep = await request(server).get(`${base()}/recordings`).set(auth()).expect(200);
    const row = (afterSweep.body.recordings as RecordingRow[]).find((r) => r.recordingId === recordingId)!;
    expect(row.state).toBe('deleted');
  }, 60_000);

  // ---- US1: retention sweep (SC-005, SC-006, FR-021) -----------------------

  it('SC-005/SC-006/FR-021: an unstopped, aged recording is swept — bytes gone, ledger deleted, ONE recording_expired event, idempotent re-sweep', async () => {
    const { recordingId } = await startRecording();
    await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(201);
    // deliberately NEVER stopped (FR-021: expiry is unconditional)

    await stack.prisma.$executeRawUnsafe(
      `UPDATE voice_recordings SET expires_at = now() - interval '1 hour' WHERE id = '${recordingId}'::uuid`,
    );

    // FR-014/FR-016 / spec §Accepted limitations 2: playback is refused the
    // moment the effective expiry has passed, BEFORE the sweep has run —
    // access is never gated on the sweep having executed.
    const goneBeforeSweep = await request(server).get(`${base()}/recordings/${recordingId}/audio/0`).set(auth());
    expect(goneBeforeSweep.status).toBe(410);

    const retention = stack.app.get(VoiceRetentionService);
    const pass1 = await retention.sweep();
    expect(pass1.recordingsExpired).toBeGreaterThanOrEqual(1);

    const afterFirst = await request(server).get(`${base()}/recordings`).set(auth()).expect(200);
    const row1 = (afterFirst.body.recordings as RecordingRow[]).find((r) => r.recordingId === recordingId)!;
    expect(row1.state).toBe('deleted');
    expect(row1.playbackAvailable).toBe(false);

    const gone = await request(server).get(`${base()}/recordings/${recordingId}/audio/0`).set(auth());
    expect(gone.status).toBe(410);

    const timeline = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200);
    const expiredEvents = (timeline.body as Array<{ type: string; payload: Record<string, unknown> }>).filter(
      (e) => e.type === 'voice.recording_expired' && e.payload.recordingId === recordingId,
    );
    expect(expiredEvents).toHaveLength(1);
    expect(expiredEvents[0].payload).toMatchObject({ recordingId, reason: 'retention' });
    expect(JSON.stringify(expiredEvents[0].payload)).not.toMatch(/tenants\/|dataBase64/);

    // SC-006: a second pass converges — same end state, still exactly one event.
    await retention.sweep();
    const timeline2 = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200);
    const expiredEvents2 = (timeline2.body as Array<{ type: string; payload: Record<string, unknown> }>).filter(
      (e) => e.type === 'voice.recording_expired' && e.payload.recordingId === recordingId,
    );
    expect(expiredEvents2).toHaveLength(1);
  }, 60_000);

  // ---- US2: playback access control (SC-003, FR-014/FR-016) ---------------

  it('SC-003: a member of organization B gets a byte-identical 404 for organization A\'s recordingId, and the object store is never read', async () => {
    const { recordingId } = await startRecording();
    await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(201);

    const unknownId = '11111111-1111-1111-1111-111111111111';
    const unknown = await request(server)
      .get(`${base(otherIncidentId, otherSlug)}/recordings/${unknownId}/audio/0`)
      .set(auth(otherToken));

    const store = stack.app.get(ObjectStore);
    const getSpy = jest.spyOn(store, 'get');

    const crossOrg = await request(server)
      .get(`${base(otherIncidentId, otherSlug)}/recordings/${recordingId}/audio/0`)
      .set(auth(otherToken));

    expect(crossOrg.status).toBe(unknown.status);
    expect(crossOrg.body).toEqual(unknown.body);
    expect(getSpy).not.toHaveBeenCalled();
    getSpy.mockRestore();

    await request(server).post(`${base()}/recording/stop`).set(auth()).expect(201);
  }, 60_000);

  it('lists no storage key/bucket/URL and requires membership (401 without a token)', async () => {
    const list = await request(server).get(`${base()}/recordings`).set(auth()).expect(200);
    expect(JSON.stringify(list.body)).not.toMatch(/storageKey|bucket|amazonaws|X-Amz-/i);
    await request(server).get(`${base()}/recordings`).expect(401);
  }, 60_000);

  // ---- US3: retention administration (SC-008, SC-009, FR-025) -------------

  it('SC-009: shortening moves an existing recording earlier; lengthening moves nothing', async () => {
    const { recordingId } = await startRecording();
    await request(server).post(`${base()}/recording/stop`).set(auth()).expect(201);

    const before = (await request(server).get(`${base()}/recordings`).set(auth()).expect(200)).body.recordings as RecordingRow[];
    const originalExpiry = before.find((r) => r.recordingId === recordingId)!.expiresAt;

    const shorten = await request(server).patch(`/o/${slug}/voice/retention`).set(auth()).send({ retentionDays: 7 }).expect(200);
    expect(shorten.body.recordingsShortened).toBeGreaterThanOrEqual(1);
    const afterShorten = (await request(server).get(`${base()}/recordings`).set(auth()).expect(200)).body.recordings as RecordingRow[];
    const shortenedExpiry = afterShorten.find((r) => r.recordingId === recordingId)!.expiresAt;
    expect(Date.parse(shortenedExpiry)).toBeLessThan(Date.parse(originalExpiry));

    const lengthen = await request(server).patch(`/o/${slug}/voice/retention`).set(auth()).send({ retentionDays: 90 }).expect(200);
    expect(lengthen.body.recordingsShortened).toBe(0);
    const afterLengthen = (await request(server).get(`${base()}/recordings`).set(auth()).expect(200)).body.recordings as RecordingRow[];
    expect(afterLengthen.find((r) => r.recordingId === recordingId)!.expiresAt).toBe(shortenedExpiry);

    await request(server).patch(`/o/${slug}/voice/retention`).set(auth()).send({ retentionDays: null }).expect(200); // restore default for later tests
  }, 60_000);

  it('SC-008: PATCH refuses out-of-range/non-integer/string retention values; a non-admin member is refused', async () => {
    for (const bad of [0, 91, 1.5, 'seven']) {
      const res = await request(server).patch(`/o/${slug}/voice/retention`).set(auth()).send({ retentionDays: bad }).expect(400);
      expect(res.body).toEqual({ error: 'invalid_retention' });
    }
    await request(server).get(`/o/${slug}/voice/retention`).set(auth(memberToken)).expect(403);
    await request(server).patch(`/o/${slug}/voice/retention`).set(auth(memberToken)).send({ retentionDays: 7 }).expect(403);
  }, 60_000);

  it('FR-025: an admin can expire a recording immediately via the same code path the sweep uses', async () => {
    const { recordingId } = await startRecording();
    await request(server)
      .post(`${base()}/recordings/${recordingId}/audio`)
      .set(auth())
      .send({ contentType: 'audio/webm', dataBase64: b64(AUDIO_BYTES) })
      .expect(201);

    const expired = await request(server)
      .post(`${base()}/recordings/${recordingId}/expire`)
      .set(auth())
      .expect(200);
    expect(expired.body).toMatchObject({ recordingId, state: 'deleted', chunksDeleted: 1 });

    const gone = await request(server).get(`${base()}/recordings/${recordingId}/audio/0`).set(auth());
    expect(gone.status).toBe(410);

    // idempotent: expiring again returns the terminal state with chunksDeleted: 0
    const again = await request(server).post(`${base()}/recordings/${recordingId}/expire`).set(auth()).expect(200);
    expect(again.body).toMatchObject({ recordingId, state: 'deleted', chunksDeleted: 0 });
  }, 60_000);

  /** Reads a tenant id by slug directly from Postgres — test-internal only. */
  async function tenantIdFor(orgSlug: string): Promise<string> {
    const rows = await stack.prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM organizations WHERE slug = $1`,
      orgSlug,
    );
    return rows[0].id;
  }
});
