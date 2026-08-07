// streaming-mock-only.spec.ts — feature 048, SC-006 / SC-010. STATIC
// assertions over the source tree and the schema: a behavioural test can only
// show the wrong thing did not happen on the path it exercised; these show
// there is no path (no real STT/media credential wired) and no schema growth.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { VOICE_EVENT_TYPES } from '@landfall/voice';

const REPO_ROOT = resolve(__dirname, '../../../..');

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
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        if (pattern.test(line)) hits.push({ file: file.slice(REPO_ROOT.length + 1), line: trimmed });
      }
    }
  }
  return hits;
}

const APP_DIRS = ['apps/core-api/src', 'libs/voice/src'];

describe('SC-006 / GR-003 — the only streaming STT adapter constructed anywhere is the mock', () => {
  it('constructs no streaming adapter other than MockStreamingSttAdapter', () => {
    const hits = grep(APP_DIRS, /new\s+\w*Streaming\w*Adapter\s*\(/);
    expect(hits.every((h) => /new MockStreamingSttAdapter\(/.test(h.line))).toBe(true);
    expect(hits.length).toBeGreaterThan(0); // sanity: the mock IS constructed somewhere
  });

  it('imports no real streaming/batch STT provider SDK anywhere in the app or the voice lib', () => {
    const hits = grep(APP_DIRS, /from\s+['"](@aws-sdk\/client-transcribe|@deepgram\/sdk|assemblyai|@google-cloud\/speech|openai)['"]/);
    expect(hits).toEqual([]);
  });

  it('reads no STT/media credential from the environment in the voice path', () => {
    const hits = grep(APP_DIRS, /process\.env\.(DEEPGRAM_|ASSEMBLYAI_|AWS_TRANSCRIBE_|GOOGLE_SPEECH_|OPENAI_API_KEY)/);
    expect(hits).toEqual([]);
  });
});

describe('SC-010 — zero new timeline event types, zero migrations (feature 048; reconciled for feature 051)', () => {
  // Feature 051 (audio recording egress + retention) deliberately adds ONE new
  // timeline event type, `voice.recording_expired` — a considered exception to
  // 048's "zero new event types" claim, argued in
  // specs/051-voice-recording-retention/plan.md's Complexity Tracking table:
  // "the audio for this incident no longer exists" is a fact about the
  // incident with no other home. This assertion is updated to match rather
  // than left stale (051 tasks.md T001/T002 called for exactly this
  // reconciliation before writing new code).
  it('VOICE_EVENT_TYPES has exactly four members', () => {
    expect(Object.keys(VOICE_EVENT_TYPES)).toHaveLength(4);
    expect(Object.values(VOICE_EVENT_TYPES).sort()).toEqual(
      ['voice.recording_started', 'voice.recording_stopped', 'voice.segment', 'voice.recording_expired'].sort(),
    );
  });

  it('no voice.stream.* or voice.partial.* TIMELINE event type exists anywhere (voice.partial is realtime-only, never a timeline type)', () => {
    const hits = grep(APP_DIRS, /['"`]voice\.(stream\.(opened|closed)|partial\.superseded|segment\.partial)['"`]/);
    expect(hits).toEqual([]);
  });

  it('the Prisma schema defines no table for a stream session or a voice partial (nothing durable was added)', () => {
    const schema = readFileSync(join(REPO_ROOT, 'libs/persistence/prisma/schema.prisma'), 'utf8');
    expect(schema).not.toMatch(/model\s+(VoicePartial|StreamSession|VoiceStream)/);
  });
});
