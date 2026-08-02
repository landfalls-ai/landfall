// correlate.ts — pure mapping of a voice transcript onto the incident timeline and a
// deterministic voice summary (feature 020a). No I/O, no clock, no interpretation of
// text (untrusted). The base timestamp is the recording start on the incident
// timeline; segment offsets (ms) are added to place each utterance in wall-clock time.
import { segmentPayload, VOICE_EVENT_TYPES, type VoiceTimelineEvent } from './events';
import type { SpeakerStat, VoiceLang, VoiceSummary, VoiceTranscript } from './types';

/**
 * Stable sort by `(startMs, seq)` (feature 048, FR-022). Streaming finals can
 * commit out of chronological order when speakers overlap — the timeline
 * keeps arrival order, but a projection like the voice summary should read
 * chronologically. `seq` is the tiebreaker because the event store already
 * guarantees it as a total order, making the result deterministic for two
 * utterances starting in the same millisecond. A no-op for a batch transcript
 * (its segments already arrive in `startMs` order), so the digest built from
 * it is byte-identical to before this feature (SC-008).
 */
export function orderSegments<T extends { startMs: number; seq: number }>(segments: readonly T[]): T[] {
  return [...segments].sort((a, b) => a.startMs - b.startMs || a.seq - b.seq);
}

/** ms → "mm:ss" (or "h:mm:ss" past an hour), for the digest. */
function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Map each transcript segment to a `voice.segment` timeline event at
 * (baseIso + startMs). Segments are emitted in input order; the caller appends
 * them in that order (seq). Invalid base or non-finite offsets throw — callers
 * validate upstream. Text is copied verbatim (untrusted data).
 */
export function transcriptToTimelineEvents(transcript: VoiceTranscript, baseIso: string): VoiceTimelineEvent[] {
  const base = Date.parse(baseIso);
  if (Number.isNaN(base)) throw new Error(`invalid base timestamp: ${baseIso}`);
  return transcript.segments.map((seg) => ({
    type: VOICE_EVENT_TYPES.SEGMENT,
    occurredAt: new Date(base + Math.max(0, seg.startMs)).toISOString(),
    payload: segmentPayload(seg, transcript.provenance),
  }));
}

/**
 * Deterministic voice summary for the postmortem (020d consumes it). Per-speaker
 * utterance counts + talk time, distinct languages (first-seen order), and a
 * chronological one-line digest. No summarization model — pure aggregation — so the
 * output is reproducible and the raw text is never rewritten.
 */
export function buildVoiceSummary(transcript: VoiceTranscript): VoiceSummary {
  const bySpeaker = new Map<string, SpeakerStat>();
  const languages: VoiceLang[] = [];
  let totalTalkMs = 0;

  for (const seg of transcript.segments) {
    const span = Math.max(0, seg.endMs - seg.startMs);
    totalTalkMs += span;
    const stat = bySpeaker.get(seg.speaker) ?? { speaker: seg.speaker, utterances: 0, talkMs: 0 };
    stat.utterances += 1;
    stat.talkMs += span;
    bySpeaker.set(seg.speaker, stat);
    if (!languages.includes(seg.lang)) languages.push(seg.lang);
  }

  const digest = transcript.segments.map((seg) => `[${clock(seg.startMs)}] ${seg.speaker}: ${seg.text}`);

  return {
    incidentId: transcript.incidentId,
    segmentCount: transcript.segments.length,
    totalTalkMs,
    languages,
    speakers: [...bySpeaker.values()],
    digest,
  };
}
