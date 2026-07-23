// stt.spec.ts — feature 020c: language detection + deterministic mock STT.
import { detectLang, MockSttAdapter, type SttRequest } from '../src';

describe('detectLang (020c)', () => {
  it('detects Hebrew script as he, otherwise en', () => {
    expect(detectLang('רואה קפיצה ב-latency')).toBe('he');
    expect(detectLang('The 5xx started after the deploy')).toBe('en');
    expect(detectLang('mixed שלום world')).toBe('he'); // any Hebrew char → he
    expect(detectLang('')).toBe('en');
  });
});

describe('MockSttAdapter (020c)', () => {
  const a = new MockSttAdapter();
  const req: SttRequest = {
    incidentId: 'inc-1',
    mode: 'batch',
    gapMs: 1000,
    utterances: [
      { speaker: 'alice', text: 'The deploy caused it.', durationMs: 4000 },
      { speaker: 'bob', text: 'רואה קפיצה בלייטנסי.', durationMs: 3000 },
      { speaker: 'alice', text: 'Rolling back.', durationMs: 2000, lang: 'en' },
    ],
  };

  it('builds a diarized transcript with sequential offsets + gaps', () => {
    const t = a.transcribe(req);
    expect(t.incidentId).toBe('inc-1');
    expect(t.provenance).toEqual({ engine: 'mock', mode: 'batch' });
    expect(t.segments).toHaveLength(3);
    // first: 0..4000; +1000 gap → second 5000..8000; +1000 gap → third 9000..11000
    expect(t.segments[0]).toMatchObject({ speaker: 'alice', startMs: 0, endMs: 4000, lang: 'en' });
    expect(t.segments[1]).toMatchObject({ speaker: 'bob', startMs: 5000, endMs: 8000, lang: 'he' });
    expect(t.segments[2]).toMatchObject({ speaker: 'alice', startMs: 9000, endMs: 11000, lang: 'en' });
  });

  it('detects language per segment when not supplied, passes through when given', () => {
    const t = a.transcribe(req);
    expect(t.segments[1].lang).toBe('he'); // detected
    expect(t.segments[2].lang).toBe('en'); // explicit
  });

  it('no gap by default; empty utterances → empty transcript', () => {
    const t = a.transcribe({ incidentId: 'x', mode: 'live', utterances: [{ speaker: 'a', text: 'hi', durationMs: 1000 }, { speaker: 'a', text: 'again', durationMs: 500 }] });
    expect(t.segments[0]).toMatchObject({ startMs: 0, endMs: 1000 });
    expect(t.segments[1]).toMatchObject({ startMs: 1000, endMs: 1500 }); // contiguous, no gap
    expect(a.transcribe({ incidentId: 'x', mode: 'batch', utterances: [] }).segments).toEqual([]);
  });
});
