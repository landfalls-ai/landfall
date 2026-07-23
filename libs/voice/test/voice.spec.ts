// voice.spec.ts — feature 020a: transcript→timeline correlation + voice summary.
import { buildVoiceSummary, transcriptToTimelineEvents, VOICE_EVENT_TYPES, type VoiceTranscript } from '../src';

const transcript: VoiceTranscript = {
  incidentId: 'inc-1',
  provenance: { engine: 'mock', mode: 'batch', recordingKey: 'rec/inc-1.ogg' },
  segments: [
    { speaker: 'alice', startMs: 0, endMs: 4000, text: 'The 5xx started right after the 14:32 deploy.', lang: 'en' },
    { speaker: 'bob', startMs: 5000, endMs: 9000, text: 'רואה גם קפיצה ב-latency במקור.', lang: 'he' },
    { speaker: 'alice', startMs: 65_000, endMs: 68_000, text: "Let's roll back the origin release.", lang: 'en' },
  ],
};

describe('transcriptToTimelineEvents (020a)', () => {
  it('maps each segment to a voice.segment event at base+startMs with provenance + raw text', () => {
    const base = '2026-07-01T14:32:00.000Z';
    const events = transcriptToTimelineEvents(transcript, base);
    expect(events).toHaveLength(3);
    expect(events.every((e) => e.type === VOICE_EVENT_TYPES.SEGMENT)).toBe(true);
    expect(events[0].occurredAt).toBe('2026-07-01T14:32:00.000Z');
    expect(events[1].occurredAt).toBe('2026-07-01T14:32:05.000Z');
    expect(events[2].occurredAt).toBe('2026-07-01T14:33:05.000Z');
    // provenance embedded; text carried verbatim (untrusted data, not interpreted)
    expect(events[0].payload).toMatchObject({ speaker: 'alice', lang: 'en', text: 'The 5xx started right after the 14:32 deploy.' });
    expect(events[0].payload.provenance).toMatchObject({ engine: 'mock', mode: 'batch', recordingKey: 'rec/inc-1.ogg' });
    expect(events[1].payload).toMatchObject({ speaker: 'bob', lang: 'he' });
  });

  it('throws on an invalid base timestamp', () => {
    expect(() => transcriptToTimelineEvents(transcript, 'not-a-date')).toThrow(/invalid base/);
  });
});

describe('buildVoiceSummary (020a)', () => {
  it('aggregates per-speaker utterances + talk time, distinct languages, chronological digest', () => {
    const s = buildVoiceSummary(transcript);
    expect(s.incidentId).toBe('inc-1');
    expect(s.segmentCount).toBe(3);
    // talk = 4s + 4s + 3s = 11s
    expect(s.totalTalkMs).toBe(11_000);
    expect(s.languages).toEqual(['en', 'he']); // first-seen order, distinct
    const alice = s.speakers.find((x) => x.speaker === 'alice');
    expect(alice).toMatchObject({ utterances: 2, talkMs: 7000 });
    expect(s.speakers.find((x) => x.speaker === 'bob')).toMatchObject({ utterances: 1, talkMs: 4000 });
    // digest is [mm:ss] speaker: text, chronological, text verbatim
    expect(s.digest[0]).toBe('[0:00] alice: The 5xx started right after the 14:32 deploy.');
    expect(s.digest[2]).toBe("[1:05] alice: Let's roll back the origin release.");
  });

  it('empty transcript → zeroed summary (no divide-by-zero)', () => {
    const s = buildVoiceSummary({ incidentId: 'x', provenance: { engine: 'mock', mode: 'live' }, segments: [] });
    expect(s).toMatchObject({ segmentCount: 0, totalTalkMs: 0, languages: [], speakers: [], digest: [] });
  });
});
