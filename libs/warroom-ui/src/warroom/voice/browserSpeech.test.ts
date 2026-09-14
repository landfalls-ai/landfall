// browserSpeech.test.ts — the browser as the live speech engine (2026-09-14):
// interim results become revisions of one utterance, a final closes it, and
// a session that ends on silence restarts until stopped.
import { isBrowserSpeechAvailable, startBrowserSpeech, type SpeechChunk } from './browserSpeech';

type Result = { isFinal: boolean; 0: { transcript: string; confidence: number } };
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = '';
  continuous = false;
  interimResults = false;
  onresult: ((ev: { resultIndex: number; results: Result[] }) => void) | null = null;
  onerror: ((ev: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.started += 1;
  }
  stop() {
    this.stopped += 1;
    this.onend?.();
  }
  emit(resultIndex: number, results: Result[]) {
    this.onresult?.({ resultIndex, results });
  }
}

describe('browser speech → stream chunks', () => {
  const g = globalThis as unknown as { SpeechRecognition?: unknown };
  beforeEach(() => {
    FakeRecognition.instances = [];
    g.SpeechRecognition = FakeRecognition;
  });
  afterEach(() => {
    delete g.SpeechRecognition;
  });

  it('is unavailable without the API', () => {
    delete g.SpeechRecognition;
    expect(isBrowserSpeechAvailable()).toBe(false);
    expect(
      startBrowserSpeech({ idPrefix: 'x', startedAtMs: 0, onChunk: () => undefined }),
    ).toBeNull();
  });

  it('numbers revisions per utterance, marks the final, and measures offsets from the recording start', () => {
    const chunks: SpeechChunk[] = [];
    const h = startBrowserSpeech({
      idPrefix: 'alice-1',
      startedAtMs: Date.now() - 1000,
      lang: 'en-US',
      onChunk: (c) => chunks.push(c),
    })!;
    const r = FakeRecognition.instances[0];
    expect(r.continuous).toBe(true);
    expect(r.interimResults).toBe(true);
    expect(r.lang).toBe('en-US');
    r.emit(0, [{ isFinal: false, 0: { transcript: 'the ', confidence: 0 } }]);
    r.emit(0, [{ isFinal: false, 0: { transcript: 'the origin', confidence: 0 } }]);
    r.emit(0, [{ isFinal: true, 0: { transcript: 'the origin fell over', confidence: 0.91 } }]);
    r.emit(1, [
      { isFinal: false, 0: { transcript: 'the origin fell over', confidence: 0.91 } },
      { isFinal: false, 0: { transcript: 'and', confidence: 0 } },
    ]);
    expect(chunks.map((c) => [c.utteranceId, c.revision, c.isFinal, c.text])).toEqual([
      ['alice-1-1-0', 1, false, 'the'],
      ['alice-1-1-0', 2, false, 'the origin'],
      ['alice-1-1-0', 3, true, 'the origin fell over'],
      ['alice-1-1-1', 1, false, 'and'],
    ]);
    expect(chunks[2].confidence).toBeCloseTo(0.91);
    expect(chunks[0].confidence).toBeUndefined();
    expect(chunks[0].startMs).toBeGreaterThanOrEqual(1000);
    expect(chunks[2].endMs).toBeGreaterThanOrEqual(chunks[2].startMs);
    h.stop();
  });

  it('restarts a session the engine ended on silence, with fresh utterance ids, until stopped', () => {
    const chunks: SpeechChunk[] = [];
    const h = startBrowserSpeech({
      idPrefix: 'bob',
      startedAtMs: Date.now(),
      onChunk: (c) => chunks.push(c),
    })!;
    const first = FakeRecognition.instances[0];
    first.onend?.(); // engine gave up on silence
    expect(FakeRecognition.instances).toHaveLength(2);
    FakeRecognition.instances[1].emit(0, [
      { isFinal: true, 0: { transcript: 'back', confidence: 0.5 } },
    ]);
    expect(chunks[0].utteranceId).toBe('bob-2-0');
    h.stop();
    expect(FakeRecognition.instances).toHaveLength(2); // stop() does not restart
  });

  it('reports a real error but not the routine no-speech one', () => {
    const errors: string[] = [];
    const h = startBrowserSpeech({
      idPrefix: 'c',
      startedAtMs: 0,
      onChunk: () => undefined,
      onError: (m) => errors.push(m),
    })!;
    const r = FakeRecognition.instances[0];
    r.onerror?.({ error: 'no-speech' });
    r.onerror?.({ error: 'not-allowed' });
    expect(errors).toEqual(['not-allowed']);
    h.stop();
  });
});
