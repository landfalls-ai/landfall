// whisper-adapter.ts — Whisper/OpenAI-compatible transcription integration
// (feature 051, FR-006). The WIZARD/VERIFY half only — schema + verify(); the real
// transcription (WhisperAudioSttAdapter) lives in @landfall/voice (research.md D6).
//
// verify() sends one transcription request carrying a SILENT WAV SYNTHESIZED IN
// CODE (no checked-in audio fixture — research.md D11), through `ctx.fetchImpl`.
// Chosen over a `/models` probe because self-hosted Whisper servers do not all
// implement one, and because this proves the endpoint that will actually be used.
import { synthesizeSilentWav } from '@landfall/voice';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

const DEFAULT_MODEL = 'whisper-1';

export class WhisperIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'whisper';
  readonly name = 'Whisper (OpenAI-compatible)';
  readonly capabilities = ['transcription'] as const;
  readonly configSchema = {
    fields: [
      { key: 'baseUrl', label: 'Base URL', type: 'url' as const, required: true, help: 'OpenAI-compatible base URL (…/v1)' },
      // Deliberately optional — a self-hosted server needs no credential at all,
      // the cheapest way for an operator to try this feature (spec Key entities).
      { key: 'apiKey', label: 'API key', type: 'secret' as const, required: false, help: 'Leave blank for a self-hosted server that needs no credential' },
      { key: 'model', label: 'Model', type: 'text' as const, required: false, help: "Defaults to the adapter's documented default" },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const baseUrl = String(config.baseUrl ?? '');
    if (!baseUrl) return { ok: false, status: 'failed', detail: 'baseUrl required' };
    const apiKey = typeof config.apiKey === 'string' && config.apiKey ? config.apiKey : undefined;
    const model = typeof config.model === 'string' && config.model ? config.model : DEFAULT_MODEL;

    let host: string;
    try {
      host = new URL(baseUrl).host;
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }

    const form = new FormData();
    form.append('file', new Blob([synthesizeSilentWav(300)], { type: 'audio/wav' }), 'health-check.wav');
    form.append('model', model);
    form.append('response_format', 'verbose_json');

    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const base = baseUrl.replace(/\/+$/, '');
      const r = await f(`${base}/audio/transcriptions`, { method: 'POST', headers, body: form });
      if (r.ok) return { ok: true, status: 'connected', detail: `Whisper endpoint accepted the request (${host})` };
      if (r.status === 401 || r.status === 403) return { ok: false, status: 'failed', detail: 'Whisper endpoint rejected the API key' };
      return { ok: false, status: 'failed', detail: `Whisper HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
