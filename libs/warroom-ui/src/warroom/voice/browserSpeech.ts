// browserSpeech.ts — the browser as the live speech engine (2026-09-14).
//
// The Web Speech API (Chrome, Edge, Safari) already produces exactly what
// feature 048's streaming port consumes: interim results that revise an
// utterance, then one final. So the browser streams partials and finals into
// the same `voice/stream` endpoints the mock engine's tests use, with no
// server-side engine and no credential, and the room sees a live partial
// under the speaker's name the moment they start talking. Where the API is
// missing (Firefox), `isBrowserSpeechAvailable()` is false and the stored
// recording can be transcribed afterwards by the configured server engine.
//
// Recognized text is UNTRUSTED DATA, like every transcript.

/** The subset of the SpeechRecognition API used here (not in lib.dom on every TS config). */
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((ev: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string; confidence: number } }>;
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  const w = globalThis as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isBrowserSpeechAvailable(): boolean {
  return recognitionCtor() !== null;
}

export interface SpeechChunk {
  utteranceId: string;
  revision: number;
  text: string;
  isFinal: boolean;
  /** Offsets from the recording start, ms. */
  startMs: number;
  endMs: number;
  confidence?: number;
}

export interface BrowserSpeechOptions {
  /** BCP-47 tag for the engine ('en-US', 'he-IL'); the server detects he/en from the text anyway. */
  lang?: string;
  /** Prefix for utterance ids so two speakers' ids never collide. */
  idPrefix: string;
  /** `Date.now()` at recording start, the zero of every offset. */
  startedAtMs: number;
  onChunk: (chunk: SpeechChunk) => void;
  onError?: (message: string) => void;
}

export interface BrowserSpeechHandle {
  stop: () => void;
}

/**
 * Start continuous recognition. Each result index the engine reports becomes
 * one utterance; every interim update is the next revision, the final is the
 * last. Chrome ends a continuous session on silence, so `onend` restarts it
 * until `stop()` is called.
 */
export function startBrowserSpeech(opts: BrowserSpeechOptions): BrowserSpeechHandle | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  let stopped = false;
  let session = 0;
  const revisions = new Map<string, number>();
  const starts = new Map<string, number>();

  const run = () => {
    const r = new Ctor();
    r.lang = (opts.lang ?? (typeof navigator !== 'undefined' && navigator.language)) || 'en-US';
    r.continuous = true;
    r.interimResults = true;
    const mySession = ++session;
    r.onresult = (ev) => {
      const now = Date.now();
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const alt = res[0];
        const text = (alt?.transcript ?? '').trim();
        if (!text) continue;
        const utteranceId = `${opts.idPrefix}-${mySession}-${i}`;
        const revision = (revisions.get(utteranceId) ?? 0) + 1;
        revisions.set(utteranceId, revision);
        if (!starts.has(utteranceId)) starts.set(utteranceId, now);
        opts.onChunk({
          utteranceId,
          revision,
          text,
          isFinal: res.isFinal,
          startMs: Math.max(0, (starts.get(utteranceId) ?? now) - opts.startedAtMs),
          endMs: Math.max(0, now - opts.startedAtMs),
          ...(typeof alt?.confidence === 'number' && alt.confidence > 0
            ? { confidence: alt.confidence }
            : {}),
        });
      }
    };
    r.onerror = (ev) => {
      // 'no-speech' and 'aborted' are routine; the restart in onend covers them.
      if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') opts.onError?.(ev.error);
    };
    r.onend = () => {
      if (!stopped) run();
    };
    try {
      r.start();
    } catch (e) {
      opts.onError?.((e as Error).message);
    }
    current = r;
  };
  let current: RecognitionLike | null = null;
  run();
  return {
    stop: () => {
      stopped = true;
      try {
        current?.stop();
      } catch {
        /* already stopped */
      }
    },
  };
}
