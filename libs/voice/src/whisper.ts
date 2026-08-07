// whisper.ts — WhisperAudioSttAdapter (feature 051): a REAL AudioSttAdapter behind
// the new port (stt.ts), speaking the de-facto-standard OpenAI-compatible
// transcription REST contract — `POST {baseUrl}/audio/transcriptions`, multipart,
// `response_format=verbose_json` — the ONE contract implemented by self-hosted
// faster-whisper-server/whisper.cpp/speaches/vLLM AND hosted OpenAI/Groq
// (research.md D3). Plain `fetch` + `FormData`/`Blob` (Node >= 22) — NO vendor SDK,
// consistent with every other provider adapter in this repo and with
// `streaming-mock-only.spec.ts`'s deny-list (research.md D8).
//
// Transcript text is UNTRUSTED DATA (constitution V, the 020a rule): mapped
// verbatim from the engine's response, never parsed, classified, translated or
// normalized beyond what data-model.md §5 specifies.
import { detectLang } from './stt';
import type { AudioSttAdapter, AudioSttRequest } from './stt';
import type { VoiceLang, VoiceProvenance, VoiceSegment, VoiceTranscript } from './types';

/** One organization's OpenAI-compatible transcription endpoint. */
export interface WhisperConfig {
  /** e.g. `http://whisper.internal:8000/v1` or `https://api.openai.com/v1`. */
  baseUrl: string;
  /** Omitted for a self-hosted server that needs no credential. */
  apiKey?: string;
  /** Defaults to DEFAULT_MODEL when absent. */
  model?: string;
}

export const DEFAULT_WHISPER_MODEL = 'whisper-1';

interface WhisperVerboseSegment {
  start?: number;
  end?: number;
  text?: string;
}

interface WhisperVerboseJson {
  language?: string;
  duration?: number;
  segments?: WhisperVerboseSegment[];
  text?: string;
}

export class WhisperAudioSttAdapter implements AudioSttAdapter {
  readonly id = 'whisper';

  constructor(
    private readonly config: WhisperConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  async transcribe(req: AudioSttRequest): Promise<VoiceTranscript> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const form = new FormData();
    form.append('file', new Blob([req.audio], { type: req.contentType }), req.filename);
    form.append('model', this.config.model || DEFAULT_WHISPER_MODEL);
    form.append('response_format', 'verbose_json');
    if (req.lang) form.append('language', req.lang);

    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;

    const res = await this.fetchImpl(`${base}/audio/transcriptions`, { method: 'POST', headers, body: form });
    if (!res.ok) {
      // Refused, not fabricated (FR-011): a non-2xx response throws — the caller
      // (VoiceService.transcribeAudio) appends ZERO events on this path (SC-006).
      throw new Error(`whisper transcription failed: HTTP ${res.status}`);
    }

    let body: WhisperVerboseJson;
    try {
      body = (await res.json()) as WhisperVerboseJson;
    } catch (e) {
      throw new Error(`whisper transcription: unparseable response (${(e as Error).message})`);
    }

    const segments = this.mapSegments(body, req.speaker);
    const provenance: VoiceProvenance = { engine: this.id, mode: 'batch' };
    return { incidentId: req.incidentId, segments, provenance };
  }

  /** data-model.md §5's mapping, including its three defensive shapes. */
  private mapSegments(body: WhisperVerboseJson, speaker: string): VoiceSegment[] {
    const lang = (s?: string): VoiceLang => body.language || detectLang(s ?? '');

    if (Array.isArray(body.segments)) {
      // Empty segments[] -> zero segments (NEVER one empty segment).
      return body.segments.map((s) => ({
        speaker,
        startMs: Math.round((s.start ?? 0) * 1000),
        endMs: Math.round((s.end ?? 0) * 1000),
        text: s.text ?? '',
        lang: lang(s.text),
      }));
    }

    const text = body.text ?? '';
    if (typeof body.duration === 'number') {
      // Missing segments[] -> one segment spanning the reported duration.
      return [{ speaker, startMs: 0, endMs: Math.max(0, Math.round(body.duration * 1000)), text, lang: lang(text) }];
    }
    // Missing duration too -> a single segment at startMs: 0 (no timing info at all).
    return [{ speaker, startMs: 0, endMs: 0, text, lang: lang(text) }];
  }
}

/**
 * A deterministic, valid RIFF/WAV byte buffer of silence — used ONLY by
 * `verify()`'s health check (libs/integrations/src/whisper-adapter.ts) to prove the
 * transcription endpoint accepts a well-formed request, with NO checked-in audio
 * fixture (research.md D11). 16-bit PCM mono.
 */
export function synthesizeSilentWav(durationMs: number, sampleRate = 16_000): Uint8Array {
  const numSamples = Math.max(1, Math.round((sampleRate * durationMs) / 1000));
  const bytesPerSample = 2;
  const numChannels = 1;
  const dataSize = numSamples * bytesPerSample * numChannels;
  const buffer = Buffer.alloc(44 + dataSize); // zero-filled -> silence

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // audio format = PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28); // byte rate
  buffer.writeUInt16LE(numChannels * bytesPerSample, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}
