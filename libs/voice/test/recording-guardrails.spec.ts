// recording-guardrails.spec.ts — feature 051, SC-007/SC-011, GR-001/GR-003/
// GR-004. STATIC assertions over the source tree: a behavioural test can only
// show the wrong thing did not happen on the path it exercised; these show
// there is no path — no presigned-URL API, no public-object/bucket-policy
// call, no audio bytes on a logger, exactly one ObjectStore binding, no real
// media/STT adapter, and no audio buffer reaching an STT adapter or an agent
// service (auto-transcription would fail here rather than pass review).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function grep(dirs: string[], pattern: RegExp): Array<{ file: string; line: string }> {
  const hits: Array<{ file: string; line: string }> = [];
  for (const dir of dirs) {
    for (const file of sourceFiles(join(REPO_ROOT, dir))) {
      const text = readFileSync(file, 'utf8');
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*'))
          continue;
        if (pattern.test(line))
          hits.push({ file: file.slice(REPO_ROOT.length + 1), line: trimmed });
      }
    }
  }
  return hits;
}

/**
 * Every source file feature 051 added or touches — the whole audio surface.
 *
 * 20260825-service-extraction-roadmap (US5, research R5 / design-review F15):
 * `object-store` is no longer in this list, and the repo-wide presign grep
 * below is narrowed to the AUDIO surface. The shared ObjectStore now carries
 * a `presignPut` used ONLY by the ARTIFACTS grant path — a deliberate,
 * spec'd exception that feature's own research records — while feature 051's
 * actual guarantee is unchanged and still enforced here: no voice code path
 * references a presigning API, so audio bytes are only ever served through
 * the authenticated, policy-checked API proxy (FR-013). The positive
 * assertion below pins that the voice services never CALL presignPut either.
 */
const RECORDING_DIRS = ['libs/voice/src', 'apps/core-api/src/voice'];
const APP_DIRS = ['apps/core-api/src', 'libs/voice/src'];

describe('SC-007 — no presigned URL, public object, or bucket-policy call anywhere in the feature', () => {
  it('references no S3 presigning API', () => {
    const hits = grep(
      RECORDING_DIRS,
      /getSignedUrl|S3RequestPresigner|createPresignedPost|@aws-sdk\/s3-request-presigner/,
    );
    expect(hits).toEqual([]);
  });

  it('sets no object ACL and touches no bucket policy or lifecycle configuration', () => {
    const hits = grep(
      RECORDING_DIRS,
      /PutBucketPolicyCommand|PutBucketLifecycleConfigurationCommand|PutBucketAclCommand|ACL\s*:/,
    );
    expect(hits).toEqual([]);
  });

  it('grep for the presigning entry points returns nothing on the audio surface (T048; scope narrowed by 20260825-service-extraction-roadmap US5 — see RECORDING_DIRS docblock)', () => {
    const hits = grep(RECORDING_DIRS, /getSignedUrl|createPresignedPost|presignPut/);
    expect(hits).toEqual([]);
  });
});

describe('GR-004 — no audio bytes on a logger, response, or timeline payload (structural)', () => {
  it('no logger call in the recording/retention services is passed a Buffer, dataBase64, or raw bytes variable', () => {
    const hits = grep(
      ['apps/core-api/src/voice'],
      /logger\.(log|warn|error|debug|verbose)\([^)]*\b(bytes|dataBase64|body\.dataBase64)\b/,
    );
    expect(hits).toEqual([]);
  });

  it('the recording_expired payload builder emits no raw-byte or storage-key field — only counts and ids', () => {
    const eventsSource = readFileSync(resolve(REPO_ROOT, 'libs/voice/src/events.ts'), 'utf8');
    const start = eventsSource.indexOf('export function recordingExpiredPayload');
    const end = eventsSource.indexOf('\n}', start);
    const body = eventsSource.slice(start, end);
    expect(body).not.toMatch(/\bstorageKey\b|\bdataBase64\b|\bBuffer\b/);
  });
});

describe('SC-011 — exactly one ObjectStore binding exists across the application', () => {
  it('only ObjectStoreModule provides `{ provide: ObjectStore, ... }`', () => {
    const hits = grep(['apps/core-api/src'], /provide:\s*ObjectStore\b/);
    expect(hits).toHaveLength(1);
    expect(hits[0].file).toBe('apps/core-api/src/object-store/object-store.module.ts');
  });

  it('no real media/STT credential env var is read anywhere in the recording path', () => {
    const hits = grep(
      RECORDING_DIRS,
      /process\.env\.(DEEPGRAM_|ASSEMBLYAI_|AWS_TRANSCRIBE_|GOOGLE_SPEECH_|OPENAI_API_KEY|LIVEKIT_)/,
    );
    expect(hits).toEqual([]);
  });

  it('imports no real STT/media provider SDK anywhere in the app or the voice lib, except the media/egress adapters behind their ports', () => {
    // 2026-09-14 (real voice adapters): the SFU token signer is the ONE place
    // a media SDK may be imported, and it is chosen by VOICE_MEDIA_PROVIDER,
    // never by a credential's presence; the default stays the simulated
    // adapter. The speech engine deliberately has no SDK at all (a multipart
    // POST over fetch), so the STT half of this list stays absolute.
    // 2026-09-19 (all-participants recording): a second file joins the
    // allow-list — livekit-egress.adapter.ts, the ONE place the recording
    // path may import the same SDK, behind the EgressAdapter port
    // (libs/voice/src/egress.ts), same "chosen by config" rule.
    const hits = grep(
      APP_DIRS,
      /from\s+['"](@aws-sdk\/client-transcribe|@deepgram\/sdk|assemblyai|@google-cloud\/speech|openai|livekit-server-sdk)['"]/,
    );
    expect(hits.map((h) => h.file).sort()).toEqual([
      'apps/core-api/src/voice/livekit-egress.adapter.ts',
      'apps/core-api/src/voice/livekit-media.adapter.ts',
    ]);
  });
});

describe('GR-001 — audio bytes are DATA: never interpreted, transcribed, or reaching an agent/STT path', () => {
  it('recording.ts performs no interpretation of chunk bytes beyond size/type/key derivation', () => {
    const source = readFileSync(resolve(REPO_ROOT, 'libs/voice/src/recording.ts'), 'utf8');
    expect(source).not.toMatch(
      /anthropic|Anthropic|from\s+['"](@anthropic-ai|axios|node-fetch|undici)/,
    );
    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  // 2026-09-14: audio now reaches ONE consumer, the `AudioSttAdapter` port,
  // through `VoiceService.transcribeRecording` — a member's explicit request,
  // never a side effect of capture — and still never an agent path. The
  // text-utterance ports below keep their rule.
  it('no decoded audio buffer/chunk variable is passed to an SttAdapter, StreamingSttAdapter, or an agent service', () => {
    const hits = grep(
      RECORDING_DIRS,
      /\b(SttAdapter|StreamingSttAdapter|DiagnosisAgent|ChatReaction)\b[^\n]*\b(bytes|dataBase64)\b/,
    );
    expect(hits).toEqual([]);
  });

  it('the new capture/retention services never assign a value to VoiceProvenance.recordingKey (the hook stays unpopulated by this feature)', () => {
    const newFiles = new Set([
      'voice-recording.service.ts',
      'voice-retention.service.ts',
      'recording.ts',
    ]);
    const hits = grep(RECORDING_DIRS, /recordingKey\s*:/).filter((h) =>
      newFiles.has(h.file.split('/').pop() ?? ''),
    );
    expect(hits).toEqual([]);
  });
});
