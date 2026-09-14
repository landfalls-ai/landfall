// openai-compatible-stt.adapter.spec.ts — the real speech engine (2026-09-14),
// exercised against an injected fetch that plays the OpenAI/Whisper-server
// `verbose_json` reply. No network, no credential.
import {
  OpenAiCompatibleSttAdapter,
  langFromEngine,
  segmentsFromVerboseJson,
} from './openai-compatible-stt.adapter';

function fakeFetch(
  status: number,
  body: unknown,
  capture: { url?: string; init?: RequestInit } = {},
): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    capture.url = String(url);
    capture.init = init;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('segmentsFromVerboseJson', () => {
  it('maps engine segments to ms offsets under the given speaker, with a confidence from avg_logprob', () => {
    const segs = segmentsFromVerboseJson(
      {
        language: 'en',
        segments: [
          { start: 0.5, end: 2.25, text: ' the origin fell over ', avg_logprob: -0.2 },
          { start: 2.3, end: 2.3, text: '  ' },
        ],
      },
      'alice',
    );
    expect(segs).toEqual([
      {
        speaker: 'alice',
        startMs: 500,
        endMs: 2250,
        text: 'the origin fell over',
        lang: 'en',
        confidence: expect.closeTo(Math.exp(-0.2), 5),
      },
    ]);
  });
  it('keeps a reply that has text but no segment list as one segment', () => {
    expect(segmentsFromVerboseJson({ text: 'שלום לכולם', duration: 1.5 }, 'bob')).toEqual([
      { speaker: 'bob', startMs: 0, endMs: 1500, text: 'שלום לכולם', lang: 'he' },
    ]);
  });
  it('maps engine language ids and falls back to detection', () => {
    expect(langFromEngine('hebrew', 'x')).toBe('he');
    expect(langFromEngine('EN', 'x')).toBe('en');
    expect(langFromEngine(undefined, 'מה קרה')).toBe('he');
    expect(langFromEngine('fr', 'x')).toBe('fr');
  });
});

describe('OpenAiCompatibleSttAdapter', () => {
  it('posts the audio as multipart to <url>/audio/transcriptions with the model and a bearer key, and returns a batch transcript', async () => {
    const capture: { url?: string; init?: RequestInit } = {};
    const adapter = new OpenAiCompatibleSttAdapter({
      url: 'http://stt.local/v1/',
      apiKey: 'k-1',
      model: 'whisper-1',
      fetchImpl: fakeFetch(
        200,
        { language: 'en', segments: [{ start: 0, end: 1, text: 'hello room' }] },
        capture,
      ),
    });
    const t = await adapter.transcribeAudio({
      incidentId: 'inc-1',
      audio: new Uint8Array([1, 2, 3]),
      contentType: 'audio/webm',
      speaker: 'carol',
      lang: 'en',
    });
    expect(capture.url).toBe('http://stt.local/v1/audio/transcriptions');
    expect((capture.init?.headers as Record<string, string>)['authorization']).toBe('Bearer k-1');
    const form = capture.init?.body as FormData;
    expect(form.get('model')).toBe('whisper-1');
    expect(form.get('response_format')).toBe('verbose_json');
    expect(form.get('language')).toBe('en');
    expect((form.get('file') as File).name).toBe('recording.webm');
    expect(t).toEqual({
      incidentId: 'inc-1',
      segments: [{ speaker: 'carol', startMs: 0, endMs: 1000, text: 'hello room', lang: 'en' }],
      provenance: { engine: 'openai-compatible', mode: 'batch' },
    });
  });

  it('sends no authorization header without a key (a local Whisper server), and surfaces an engine error', async () => {
    const capture: { url?: string; init?: RequestInit } = {};
    const adapter = new OpenAiCompatibleSttAdapter({
      url: 'http://localhost:8000/v1',
      model: 'Systran/faster-whisper-small',
      fetchImpl: fakeFetch(500, 'model not loaded', capture),
    });
    await expect(
      adapter.transcribeAudio({
        incidentId: 'i',
        audio: new Uint8Array([0]),
        contentType: 'audio/ogg',
        speaker: 's',
      }),
    ).rejects.toThrow(/HTTP 500: model not loaded/);
    expect((capture.init?.headers as Record<string, string>)['authorization']).toBeUndefined();
  });

  it('refuses to exist without a url', () => {
    expect(() => new OpenAiCompatibleSttAdapter({ url: '', model: 'm' })).toThrow(/VOICE_STT_URL/);
  });
});
