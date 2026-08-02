// stream.ts — the incremental (live) speech-to-text path (feature 048). A
// streaming STT engine emits a stream of revisable PARTIAL hypotheses for an
// utterance, then one committed FINAL when the speaker pauses. Naively
// persisting every partial would put ~20 superseded guesses on the immutable
// timeline per sentence spoken — a truth problem, not a performance one
// (constitution IV). This file is the pure core that makes the split safe:
//
//   - StreamingSttAdapter / MockStreamingSttAdapter — a port DISTINCT FROM,
//     and not replacing, the batch SttAdapter in stt.ts (FR-001). The mock
//     consumes text chunks exactly as the batch mock consumes text
//     utterances — SttRequest.utterances is already documented as "the
//     mock's stand-in for audio"; this keeps that same stand-in so what gets
//     exercised is the SHAPE of the stream (revisions, finalization,
//     reordering, duplication), which is the part this feature must get
//     right.
//   - StreamingTranscriptAssembler — a pure fold from one SttStreamEvent to
//     exactly one outcome: broadcast (ephemeral), append (durable), or drop
//     (with a reason). No I/O, no clock (FR-004). The DURABLE at-most-once
//     guarantee does NOT live here — it is a check against the incident's own
//     timeline, made by the core-api layer, so it holds even when a chunk
//     lands on a replica that never saw this assembler (Principle III). This
//     assembler only guarantees the ordering of the EPHEMERAL broadcast.
//
// Text is UNTRUSTED DATA (constitution V / the 020a rule), same as
// VoiceSegment: carried verbatim, never parsed, pattern-matched, classified,
// translated or normalized (FR-010). `lang` is carried through from the
// adapter/chunk, never inferred by the assembler's own reading of the text.
import { detectLang } from './stt';
import type { VoiceLang, VoicePartial, VoiceSegment } from './types';

/** One client-supplied hypothesis for one utterance. Never stored as-is. */
export interface SttStreamChunk {
  /** Non-empty, <= 128 chars. Client-minted with sufficient entropy; unique per incident. */
  utteranceId: string;
  /** Integer >= 0, monotonically increasing per utteranceId for partials. */
  revision: number;
  /** Diarization label, carried through verbatim (as the batch path does). */
  speaker: string;
  /** Offset from the utterance's session-relative start, in ms (>= 0). */
  startMs: number;
  /** >= startMs. */
  endMs: number;
  /** <= 4,000 chars — over the cap is refused upstream, never truncated. */
  text: string;
  /** true commits the utterance. */
  isFinal: boolean;
  /** Absent -> detectLang(text), unchanged from the batch path. */
  lang?: VoiceLang;
  /** 0..1, carried through. */
  confidence?: number;
}

/** Fields shared by a partial and a final stream event. */
export interface SttStreamEventBase {
  utteranceId: string;
  revision: number;
  speaker: string;
  startMs: number;
  endMs: number;
  /** Verbatim — never mutated, never truncated. */
  text: string;
  /** Resolved (carried through or detected) — never inferred by the assembler. */
  lang: VoiceLang;
  confidence?: number;
}

/** The streaming adapter's normalized output; the assembler's input alphabet. */
export type SttStreamEvent =
  | ({ kind: 'partial' } & SttStreamEventBase)
  | ({ kind: 'final' } & SttStreamEventBase);

/**
 * The streaming STT adapter port — DISTINCT FROM the batch `SttAdapter`
 * (FR-001). A real streaming engine (Whisper streaming, Deepgram,
 * AssemblyAI, AWS Transcribe streaming, Google STT) implements this same
 * port against real audio frames; wiring one needs real credentials and
 * stays a human-gated follow-up (GR-003).
 */
export interface StreamingSttAdapter {
  readonly id: string;
  /** Normalizes one chunk into zero or more stream events. */
  push(chunk: SttStreamChunk): SttStreamEvent[];
}

/**
 * The ONLY streaming adapter the autopilot wires (GR-003, FR-003). No
 * timers, no audio, no network, no credentials: it normalizes a text chunk
 * into a single partial or final event, resolving `lang` via the existing
 * `detectLang` when the chunk did not supply one — exactly the batch mock's
 * "text is the stand-in for audio" convention (stt.ts).
 */
export class MockStreamingSttAdapter implements StreamingSttAdapter {
  readonly id = 'mock-stream';

  push(chunk: SttStreamChunk): SttStreamEvent[] {
    const base: SttStreamEventBase = {
      utteranceId: chunk.utteranceId,
      revision: chunk.revision,
      speaker: chunk.speaker,
      startMs: chunk.startMs,
      endMs: chunk.endMs,
      text: chunk.text,
      lang: chunk.lang ?? detectLang(chunk.text),
      ...(chunk.confidence !== undefined ? { confidence: chunk.confidence } : {}),
    };
    return [chunk.isFinal ? { kind: 'final', ...base } : { kind: 'partial', ...base }];
  }
}

/** Options for {@link revealWordByWord}. */
export interface RevealOptions {
  utteranceId: string;
  speaker: string;
  /** The full, eventual utterance text. */
  text: string;
  startMs?: number;
  endMs?: number;
  lang?: VoiceLang;
  confidence?: number;
}

/**
 * Deterministic test/demo helper: turns one utterance's full text into a
 * cumulative word-by-word reveal — successive partial chunks (revision
 * 1..n, each the growing text prefix) followed by one final chunk (revision
 * n+1) carrying the complete text. No timers: the caller decides when to
 * push each chunk. Byte-stable across runs for the same input.
 */
export function revealWordByWord(opts: RevealOptions): SttStreamChunk[] {
  const words = opts.text.split(' ').filter((w) => w.length > 0);
  const startMs = opts.startMs ?? 0;
  const endMs = opts.endMs ?? startMs + Math.max(1, words.length) * 300;
  const shared = {
    utteranceId: opts.utteranceId,
    speaker: opts.speaker,
    startMs,
    endMs,
    lang: opts.lang,
    confidence: opts.confidence,
  };
  const chunks: SttStreamChunk[] = words.map((_, i) => ({
    ...shared,
    revision: i + 1,
    text: words.slice(0, i + 1).join(' '),
    isFinal: false,
  }));
  chunks.push({ ...shared, revision: words.length + 1, text: opts.text, isFinal: true });
  return chunks;
}

/** The fold's total output alphabet — every event produces exactly one of these. */
export type AssemblerOutcome =
  | { action: 'broadcast'; partial: VoicePartial }
  | { action: 'append'; segment: VoiceSegment; utteranceId: string }
  | {
      action: 'drop';
      reason: 'stale-revision' | 'already-finalized' | 'duplicate-final' | 'empty-text';
    };

interface OpenUtteranceState {
  lastRevision: number;
  lastAccepted: SttStreamEventBase;
}

function toPartial(event: SttStreamEventBase): VoicePartial {
  return {
    utteranceId: event.utteranceId,
    revision: event.revision,
    speaker: event.speaker,
    startMs: event.startMs,
    endMs: event.endMs,
    text: event.text,
    lang: event.lang,
    ...(event.confidence !== undefined ? { confidence: event.confidence } : {}),
  };
}

function toSegment(event: SttStreamEventBase): VoiceSegment {
  return {
    speaker: event.speaker,
    startMs: event.startMs,
    endMs: event.endMs,
    text: event.text,
    lang: event.lang,
    utteranceId: event.utteranceId,
    ...(event.confidence !== undefined ? { confidence: event.confidence } : {}),
  };
}

/**
 * Pure fold from a stream event to exactly one outcome (FR-004). No I/O, no
 * `Date.now()`. Seeded with already-finalized utterance ids (FR-008) so a
 * reconstituted assembler (a fresh replica, or one recovering from a sweep)
 * agrees with the durable record — its de-duplication is a courtesy for the
 * ephemeral broadcast, not the source of truth for the durable append (the
 * core-api layer re-checks the timeline before every append, FR-015).
 */
export class StreamingTranscriptAssembler {
  private readonly finalized: Set<string>;
  private readonly open = new Map<string, OpenUtteranceState>();

  constructor(opts?: { alreadyFinalized?: Iterable<string> }) {
    this.finalized = new Set(opts?.alreadyFinalized ?? []);
  }

  /** Fold one stream event into exactly one outcome (FR-005..FR-007). */
  apply(event: SttStreamEvent): AssemblerOutcome {
    // FR-007: empty/whitespace-only text drops from either state and changes
    // nothing. The trim is for THIS check only — text is stored/broadcast
    // verbatim everywhere else (never mutated).
    if (event.text.trim().length === 0) {
      return { action: 'drop', reason: 'empty-text' };
    }

    // FR-006: any event for an already-finalized utterance is dropped.
    if (this.finalized.has(event.utteranceId)) {
      return { action: 'drop', reason: event.kind === 'final' ? 'duplicate-final' : 'already-finalized' };
    }

    // FR-005: a partial/final whose revision does not improve on the highest
    // accepted so far for this utteranceId is stale.
    const openState = this.open.get(event.utteranceId);
    if (openState && event.revision <= openState.lastRevision) {
      return { action: 'drop', reason: 'stale-revision' };
    }

    if (event.kind === 'partial') {
      this.open.set(event.utteranceId, { lastRevision: event.revision, lastAccepted: event });
      return { action: 'broadcast', partial: toPartial(event) };
    }

    // Final: commit and close out the utterance.
    this.open.delete(event.utteranceId);
    this.finalized.add(event.utteranceId);
    return { action: 'append', segment: toSegment(event), utteranceId: event.utteranceId };
  }

  /** Currently-open (not yet finalized) utterances, as their last accepted revision. */
  openUtterances(): VoicePartial[] {
    return [...this.open.values()].map((s) => toPartial(s.lastAccepted));
  }

  /**
   * Finalizes every still-open utterance from its last accepted partial, in
   * deterministic (insertion) order, and returns the resulting final events
   * (FR-009). A second call yields nothing — flushing clears open state. The
   * caller (core-api) is responsible for appending each result through the
   * same timeline-checked, at-most-once path a normal final would use.
   */
  flush(): SttStreamEvent[] {
    const finals: SttStreamEvent[] = [];
    for (const [utteranceId, state] of this.open) {
      finals.push({ ...state.lastAccepted, kind: 'final' });
      this.finalized.add(utteranceId);
    }
    this.open.clear();
    return finals;
  }
}
