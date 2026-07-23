// stt.ts — the speech-to-text adapter port + a deterministic mock + a naive he/en
// language detector (feature 020c). Real transcription (a local Whisper model, or a
// provider configured via the feature-018 wizard) implements this same port; the
// autopilot wires only the MOCK adapter — it never calls a real STT service or holds
// real STT credentials. Diarization ("who") and language are carried through; the
// transcript text is untrusted DATA (never interpreted).
import type { VoiceLang, VoiceProvenance, VoiceSegment, VoiceTranscript } from './types';

/** One spoken utterance handed to the mock STT (or produced by a real one pre-diarization). */
export interface SttUtterance {
  speaker: string;
  text: string;
  /** Spoken duration in ms (> 0). */
  durationMs: number;
  /** Optional explicit language; when absent the adapter detects he/en. */
  lang?: VoiceLang;
}

export interface SttRequest {
  incidentId: string;
  mode: 'live' | 'batch';
  /** Utterances in spoken order (the mock's stand-in for audio). */
  utterances: SttUtterance[];
  /** Optional gap (ms) inserted between consecutive utterances (default 0). */
  gapMs?: number;
}

/** The STT adapter port. `transcribe` returns a diarized, time-offset transcript. */
export interface SttAdapter {
  readonly id: string;
  transcribe(req: SttRequest): VoiceTranscript;
}

/**
 * Naive language detector — Hebrew vs English to start. Any character in the Hebrew
 * Unicode block (U+0590–U+05FF) ⇒ 'he'; otherwise 'en'. Deterministic + pure. A real
 * STT engine supplies richer per-segment language ids; this is the dev/mock default.
 */
export function detectLang(text: string): VoiceLang {
  return /[֐-׿]/.test(text) ? 'he' : 'en';
}

/**
 * Deterministic mock STT: turns ordered utterances into a diarized transcript with
 * sequential ms offsets (start/end + optional gaps). No audio, no real service — the
 * ONLY adapter the autopilot wires. Language is passed through or detected.
 */
export class MockSttAdapter implements SttAdapter {
  readonly id = 'mock';

  transcribe(req: SttRequest): VoiceTranscript {
    const gap = Math.max(0, req.gapMs ?? 0);
    let cursor = 0;
    const segments: VoiceSegment[] = req.utterances.map((u) => {
      const startMs = cursor;
      const dur = Math.max(0, u.durationMs);
      const endMs = startMs + dur;
      cursor = endMs + gap;
      return { speaker: u.speaker, startMs, endMs, text: u.text, lang: u.lang ?? detectLang(u.text) };
    });
    const provenance: VoiceProvenance = { engine: this.id, mode: req.mode };
    return { incidentId: req.incidentId, segments, provenance };
  }
}
