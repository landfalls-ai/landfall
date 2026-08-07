// no-voice-credentials.spec.ts — feature 051, T029/GR-004. STATIC assertions
// over the source tree (same grep-over-source technique as
// streaming-mock-only.spec.ts, feature 048): no LiveKit/Whisper/OpenAI
// credential is EVER read from `process.env` anywhere in the voice or
// integrations source, and no secret field is assigned a string literal
// outside a test. A behavioural test can only show the wrong thing did not
// happen on the path it exercised; this shows there is no path (GR-001).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../..');

function sourceFiles(dir: string, includeSpecs = false): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, includeSpecs));
    else if (entry.endsWith('.ts') && (includeSpecs || !entry.endsWith('.spec.ts'))) out.push(full);
  }
  return out;
}

function grep(dirs: string[], pattern: RegExp, includeSpecs = false): Array<{ file: string; line: string }> {
  const hits: Array<{ file: string; line: string }> = [];
  for (const dir of dirs) {
    for (const file of sourceFiles(join(REPO_ROOT, dir), includeSpecs)) {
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

// Non-test source only — GR-001's promise is about what SHIPS, not about test
// fixtures (which deliberately generate throwaway secrets with randomBytes).
const VOICE_DIRS = ['apps/core-api/src/voice', 'libs/voice/src', 'libs/integrations/src'];

describe('GR-001/FR-017/SC-009 — no LiveKit/Whisper/OpenAI credential is read from the environment', () => {
  it('reads no media/STT credential from process.env anywhere in the voice or integrations source', () => {
    const hits = grep(VOICE_DIRS, /process\.env\.(LIVEKIT_|WHISPER_|OPENAI_API_KEY)/);
    expect(hits).toEqual([]);
  });

  it('never passes an empty apiKey/apiSecret to the LiveKit SDK — that is the ONE way its own env-var fallback could trigger', () => {
    // The SDK's own AccessToken constructor falls back to process.env.LIVEKIT_*
    // when given a falsy key/secret (verified against the installed package in
    // livekit.ts's header comment). assertCredentials() in livekit.ts is the
    // structural guard; this asserts it still exists and still runs before
    // every `new AccessToken(...)` call in the source tree.
    const mints = grep(['libs/voice/src'], /new AccessToken\(/);
    expect(mints.length).toBeGreaterThan(0); // sanity: the mint IS implemented somewhere
    const guards = grep(['libs/voice/src'], /assertCredentials\(/);
    // Every AccessToken construction site must be preceded, in the same
    // function, by an assertCredentials call — approximated here (and made
    // precise by libs/voice/test/livekit.spec.ts's behavioural
    // "refuses rather than falling back when apiKey/apiSecret are empty" case)
    // by requiring at least as many guard calls as mint call SITES that accept
    // externally-supplied credentials (mintLiveKitToken + mintLiveKitAdminToken).
    expect(guards.length).toBeGreaterThanOrEqual(2);
  });
});

describe('GR-001/SC-009 — no secret field is assigned a string literal outside a test', () => {
  it('apiSecret/apiKey are never hardcoded in non-test voice/integrations source', () => {
    const hits = grep(VOICE_DIRS, /\b(apiSecret|apiKey)\s*:\s*['"][^'"]+['"]/);
    expect(hits).toEqual([]);
  });
});

describe('SC-009 sanity anchor — the two real adapters ARE constructed somewhere (this spec cannot pass vacuously)', () => {
  it('LiveKitMediaServerAdapter is constructed in the voice service', () => {
    const hits = grep(['apps/core-api/src/voice'], /new LiveKitMediaServerAdapter\(/, true);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('WhisperAudioSttAdapter is constructed in the voice service', () => {
    const hits = grep(['apps/core-api/src/voice'], /new WhisperAudioSttAdapter\(/, true);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('LiveKitIntegrationAdapter and WhisperIntegrationAdapter are registered somewhere', () => {
    const hits = grep(['apps/core-api/src/integrations'], /new (LiveKitIntegrationAdapter|WhisperIntegrationAdapter)\(/, true);
    expect(hits.length).toBe(2);
  });
});
