// stream.spec.ts — feature 048, US2: the pure streaming core under adversarial
// arrival orders. No I/O, no clock, no infrastructure — this is SC-002's home.
import {
  MockStreamingSttAdapter,
  revealWordByWord,
  StreamingTranscriptAssembler,
  type SttStreamEvent,
} from '../src';

function partial(over: Partial<SttStreamEvent> & { utteranceId: string; revision: number; text: string }): SttStreamEvent {
  return {
    kind: 'partial',
    utteranceId: over.utteranceId,
    revision: over.revision,
    speaker: over.speaker ?? 'alice',
    startMs: over.startMs ?? 0,
    endMs: over.endMs ?? 1000,
    text: over.text,
    lang: over.lang ?? 'en',
    ...(over.confidence !== undefined ? { confidence: over.confidence } : {}),
  };
}

function final(over: Partial<SttStreamEvent> & { utteranceId: string; revision: number; text: string }): SttStreamEvent {
  return { ...partial(over), kind: 'final' };
}

describe('StreamingTranscriptAssembler (048, US2)', () => {
  it('a clean partial -> final sequence yields N broadcasts then one append, verbatim text', () => {
    const a = new StreamingTranscriptAssembler();
    const outcomes = [
      a.apply(partial({ utteranceId: 'u1', revision: 1, text: 'The' })),
      a.apply(partial({ utteranceId: 'u1', revision: 2, text: 'The 5xx' })),
      a.apply(partial({ utteranceId: 'u1', revision: 3, text: 'The 5xx started' })),
      a.apply(final({ utteranceId: 'u1', revision: 4, text: 'The 5xx started right after the rollback.' })),
    ];
    expect(outcomes.slice(0, 3).every((o) => o.action === 'broadcast')).toBe(true);
    expect(outcomes[3]).toMatchObject({ action: 'append', utteranceId: 'u1' });
    expect((outcomes[3] as { segment: { text: string } }).segment.text).toBe('The 5xx started right after the rollback.');
  });

  it('drops a stale revision (lower than the highest accepted)', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(partial({ utteranceId: 'u1', revision: 4, text: 'four' }));
    const outcome = a.apply(partial({ utteranceId: 'u1', revision: 2, text: 'two' }));
    expect(outcome).toEqual({ action: 'drop', reason: 'stale-revision' });
  });

  it('drops a revision equal to the last accepted (not strictly greater)', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(partial({ utteranceId: 'u1', revision: 3, text: 'three' }));
    const outcome = a.apply(partial({ utteranceId: 'u1', revision: 3, text: 'three again' }));
    expect(outcome).toEqual({ action: 'drop', reason: 'stale-revision' });
  });

  it('drops a partial that arrives after the utterance was finalized', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(final({ utteranceId: 'u1', revision: 1, text: 'done' }));
    const outcome = a.apply(partial({ utteranceId: 'u1', revision: 2, text: 'trailing' }));
    expect(outcome).toEqual({ action: 'drop', reason: 'already-finalized' });
  });

  it('drops a duplicate final for an already-finalized utterance', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(final({ utteranceId: 'u1', revision: 1, text: 'done' }));
    const outcome = a.apply(final({ utteranceId: 'u1', revision: 1, text: 'done' }));
    expect(outcome).toEqual({ action: 'drop', reason: 'duplicate-final' });
  });

  it('drops empty and whitespace-only text without mutating anything', () => {
    const a = new StreamingTranscriptAssembler();
    expect(a.apply(partial({ utteranceId: 'u1', revision: 1, text: '' }))).toEqual({ action: 'drop', reason: 'empty-text' });
    expect(a.apply(partial({ utteranceId: 'u1', revision: 2, text: '   ' }))).toEqual({ action: 'drop', reason: 'empty-text' });
    expect(a.apply(final({ utteranceId: 'u1', revision: 3, text: '\t\n' }))).toEqual({ action: 'drop', reason: 'empty-text' });
    // The utterance is still open (empty-text never counted as a revision).
    expect(a.openUtterances()).toEqual([]);
  });

  it('two interleaved utterances stay independent', () => {
    const a = new StreamingTranscriptAssembler();
    const o1 = a.apply(partial({ utteranceId: 'u1', revision: 1, text: 'alice speaking' }));
    const o2 = a.apply(partial({ utteranceId: 'u2', revision: 1, text: 'bob speaking', speaker: 'bob' }));
    expect(o1).toMatchObject({ action: 'broadcast' });
    expect(o2).toMatchObject({ action: 'broadcast' });
    const f1 = a.apply(final({ utteranceId: 'u1', revision: 2, text: 'alice finished' }));
    expect(f1).toMatchObject({ action: 'append', utteranceId: 'u1' });
    // u2 unaffected by u1's finalization.
    const stillOpen = a.apply(partial({ utteranceId: 'u2', revision: 2, text: 'bob continues', speaker: 'bob' }));
    expect(stillOpen).toMatchObject({ action: 'broadcast' });
  });

  it('alreadyFinalized seeding suppresses a final for a durably-recorded utterance', () => {
    const a = new StreamingTranscriptAssembler({ alreadyFinalized: ['u1'] });
    const outcome = a.apply(final({ utteranceId: 'u1', revision: 1, text: 'replayed final' }));
    expect(outcome).toEqual({ action: 'drop', reason: 'duplicate-final' });
  });

  it('flush() finalizes every open utterance from its last accepted partial, deterministically; a second flush() yields nothing', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(partial({ utteranceId: 'u1', revision: 1, text: 'alice open' }));
    a.apply(partial({ utteranceId: 'u2', revision: 1, text: 'bob open', speaker: 'bob' }));
    const flushed = a.flush();
    expect(flushed).toHaveLength(2);
    expect(flushed.map((f) => f.utteranceId)).toEqual(['u1', 'u2']); // insertion order
    expect(flushed.every((f) => f.kind === 'final')).toBe(true);
    expect(a.openUtterances()).toEqual([]);
    expect(a.flush()).toEqual([]);

    // The flushed utterances are now finalized — a late partial is dropped.
    const late = a.apply(partial({ utteranceId: 'u1', revision: 2, text: 'too late' }));
    expect(late).toEqual({ action: 'drop', reason: 'already-finalized' });
  });

  it('openUtterances() reflects the last accepted revision per open utterance', () => {
    const a = new StreamingTranscriptAssembler();
    a.apply(partial({ utteranceId: 'u1', revision: 1, text: 'first' }));
    a.apply(partial({ utteranceId: 'u1', revision: 2, text: 'first second' }));
    expect(a.openUtterances()).toEqual([expect.objectContaining({ utteranceId: 'u1', revision: 2, text: 'first second' })]);
  });
});

describe('MockStreamingSttAdapter (048)', () => {
  it('normalizes a non-final chunk into one partial event, detecting lang when absent', () => {
    const adapter = new MockStreamingSttAdapter();
    const [event] = adapter.push({
      utteranceId: 'u1',
      revision: 1,
      speaker: 'bob',
      startMs: 0,
      endMs: 500,
      text: 'רואה קפיצה',
      isFinal: false,
    });
    expect(event).toMatchObject({ kind: 'partial', lang: 'he', text: 'רואה קפיצה' });
  });

  it('normalizes a final chunk into one final event, passing through an explicit lang', () => {
    const adapter = new MockStreamingSttAdapter();
    const [event] = adapter.push({
      utteranceId: 'u1',
      revision: 2,
      speaker: 'alice',
      startMs: 0,
      endMs: 900,
      text: 'the deploy caused it',
      isFinal: true,
      lang: 'en',
      confidence: 0.8,
    });
    expect(event).toMatchObject({ kind: 'final', lang: 'en', confidence: 0.8 });
  });

  it('the deterministic reveal helper is byte-stable across runs', () => {
    const opts = { utteranceId: 'u1', speaker: 'alice', text: 'The 5xx started right after the rollback' };
    const first = revealWordByWord(opts);
    const second = revealWordByWord(opts);
    expect(first).toEqual(second);
    // 7 words -> 7 partial revisions + 1 final.
    expect(first).toHaveLength(8);
    expect(first[0]).toMatchObject({ revision: 1, text: 'The', isFinal: false });
    expect(first[first.length - 1]).toMatchObject({ isFinal: true, text: opts.text });
  });

  it('driving the reveal helper through the adapter + assembler yields N broadcasts then one append', () => {
    const adapter = new MockStreamingSttAdapter();
    const assembler = new StreamingTranscriptAssembler();
    const chunks = revealWordByWord({ utteranceId: 'u1', speaker: 'alice', text: 'The 5xx started after the rollback' });
    const outcomes = chunks.flatMap((c) => adapter.push(c)).map((e) => assembler.apply(e));
    expect(outcomes.slice(0, -1).every((o) => o.action === 'broadcast')).toBe(true);
    expect(outcomes[outcomes.length - 1]).toMatchObject({ action: 'append', utteranceId: 'u1' });
  });
});
