// openai-compatible-stt.adapter.ts — the real speech engine behind the voice
// room's `AudioSttAdapter` port (feature 020's "pluggable STT adapter: a local
// Whisper model or a provider", wired 2026-09-14).
//
// One adapter covers both because they speak the same API: OpenAI's
// `POST /v1/audio/transcriptions` (multipart: file, model, response_format)
// is also what the local Whisper servers expose (speaches, faster-whisper-
// server, LocalAI). So a laptop with no credential and a paid provider are
// the same code path with a different `VOICE_STT_URL`.
//
// Deliberately NO vendor SDK: a multipart POST over the platform `fetch`,
// injectable for tests. Chosen by config (`VOICE_STT_PROVIDER=openai-
// compatible`); the key, when there is one, arrives through the constructor
// from `AppConfigService.voiceProviders`, never from the environment here.
import type {
  AudioSttAdapter,
  AudioSttRequest,
  VoiceLang,
  VoiceSegment,
  VoiceTranscript,
} from '@landfall/voice';
import { detectLang } from '@landfall/voice';

export interface OpenAiCompatibleSttOptions {
  /** Base URL of the API, e.g. http://localhost:8000/v1 or https://api.openai.com/v1 */
  url: string;
  apiKey?: string;
  /** Model name the server expects (whisper-1 for OpenAI; a local server's own id). */
  model: string;
  /** Injected for tests. Defaults to the platform fetch. */
  fetchImpl?: typeof fetch;
  /** Hard cap on one transcription request (ms). */
  timeoutMs?: number;
}

/** The `verbose_json` shape both OpenAI and the Whisper servers return. Only
 * the fields read here are typed; anything else is ignored. */
interface VerboseJson {
  text?: string;
  language?: string;
  duration?: number;
  segments?: Array<{
    start?: number;
    end?: number;
    text?: string;
    avg_logprob?: number;
    no_speech_prob?: number;
  }>;
}

/** Map the engine's language id to the transcript's `VoiceLang`. Whisper reports
 * ISO 639-1 codes ('en', 'he') or, on some servers, names ('english'). */
export function langFromEngine(reported: string | undefined, text: string): VoiceLang {
  const v = (reported ?? '').trim().toLowerCase();
  if (v === 'he' || v === 'heb' || v === 'hebrew' || v === 'iw') return 'he';
  if (v === 'en' || v === 'eng' || v === 'english') return 'en';
  if (v) return v as VoiceLang;
  return detectLang(text);
}

/** Turn a `verbose_json` reply into timeline segments. Exported for its test. */
export function segmentsFromVerboseJson(body: VerboseJson, speaker: string): VoiceSegment[] {
  const lang = body.language;
  const segs = (body.segments ?? [])
    .map((s) => ({
      speaker,
      startMs: Math.max(0, Math.round((s.start ?? 0) * 1000)),
      endMs: Math.max(0, Math.round((s.end ?? s.start ?? 0) * 1000)),
      text: (s.text ?? '').trim(),
      lang: langFromEngine(lang, s.text ?? ''),
      // avg_logprob is a log probability; e^x is a usable 0..1 confidence.
      ...(typeof s.avg_logprob === 'number'
        ? { confidence: Math.min(1, Math.max(0, Math.exp(s.avg_logprob))) }
        : {}),
    }))
    .filter((s) => s.text.length > 0 && s.endMs >= s.startMs);
  if (segs.length > 0) return segs;
  // A server that returns no segment list still returns the text; keep it
  // as one segment spanning the reported duration rather than losing it.
  const text = (body.text ?? '').trim();
  if (!text) return [];
  const endMs = Math.max(0, Math.round((body.duration ?? 0) * 1000));
  return [{ speaker, startMs: 0, endMs, text, lang: langFromEngine(lang, text) }];
}

export class OpenAiCompatibleSttAdapter implements AudioSttAdapter {
  readonly id = 'openai-compatible';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: OpenAiCompatibleSttOptions) {
    if (!opts.url) throw new Error('VOICE_STT_PROVIDER=openai-compatible needs VOICE_STT_URL');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async transcribeAudio(req: AudioSttRequest): Promise<VoiceTranscript> {
    const form = new FormData();
    const ext = req.contentType.includes('ogg')
      ? 'ogg'
      : req.contentType.includes('wav')
        ? 'wav'
        : req.contentType.includes('mp4')
          ? 'mp4'
          : 'webm';
    form.set('file', new Blob([req.audio], { type: req.contentType }), `recording.${ext}`);
    form.set('model', this.opts.model);
    form.set('response_format', 'verbose_json');
    if (req.lang) form.set('language', req.lang);
    const headers: Record<string, string> = {};
    if (this.opts.apiKey) headers['authorization'] = `Bearer ${this.opts.apiKey}`;
    const res = await this.fetchImpl(`${this.opts.url.replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`speech engine replied HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    const body = (await res.json()) as VerboseJson;
    return {
      incidentId: req.incidentId,
      segments: segmentsFromVerboseJson(body, req.speaker),
      provenance: { engine: this.id, mode: 'batch' },
    };
  }
}
