// integration-preset.spec.ts — presets: data files that connect an organization to a service
// through Landfall's generic integrations, applied through the public connections route.
import { applyPreset, fillPlaceholders, parseEnvFile, parsePreset, redacted, type Preset } from '../src/integration-preset';

const PRESET: Preset = parsePreset({
  name: 'example',
  connections: [
    {
      integration: 'mcp-server',
      connectionId: 'example-mcp',
      label: 'Example',
      config: { url: '${EXAMPLE_URL:-http://127.0.0.1:9000}/mcp', bearerToken: '${EXAMPLE_KEY}', label: 'Example' },
    },
    {
      integration: 'remote-source',
      connectionId: 'example',
      label: 'Example',
      config: { baseUrl: '${EXAMPLE_SOURCE_URL}', transport: 'http', bearerToken: '${EXAMPLE_KEY}' },
      optional: true,
    },
  ],
});

function fakeApi(answers: Record<string, { status: number; body: unknown }>) {
  const calls: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).authorization) });
    const integration = url.split('/integrations/')[1].split('/')[0];
    const a = answers[integration] ?? { status: 500, body: { message: 'unexpected' } };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe('parsePreset', () => {
  it('accepts a well-formed preset and keeps optional and note', () => {
    expect(PRESET.connections).toHaveLength(2);
    expect(PRESET.connections[1].optional).toBe(true);
  });

  it.each([
    [{}, /name/],
    [{ name: 'x', connections: [] }, /connections/],
    [{ name: 'x', connections: [{ integration: 'mcp-server', connectionId: 'Bad Id', label: 'x', config: {} }] }, /connectionId/],
    [{ name: 'x', connections: [{ integration: 'mcp-server', connectionId: 'ok', label: 'x', config: { n: 1 } }] }, /config\.n/],
  ])('refuses %j', (json, why) => {
    expect(() => parsePreset(json)).toThrow(why);
  });
});

describe('fillPlaceholders', () => {
  it('fills ${VAR}, falls back to ${VAR:-default}, and reports what is missing', () => {
    expect(fillPlaceholders({ a: '${X}/y', b: '${Y:-dflt}' }, { X: 'x' })).toEqual({ ok: true, config: { a: 'x/y', b: 'dflt' } });
    expect(fillPlaceholders({ a: '${X}', b: '${Z}' }, { X: '' })).toEqual({ ok: false, missing: ['X', 'Z'] });
  });
});

describe('parseEnvFile and redacted', () => {
  it('reads KEY=VALUE lines and strips quotes and comments', () => {
    expect(parseEnvFile('# c\nA=1\nexport B="two"\n\nC=\'3\'\n')).toEqual({ A: '1', B: 'two', C: '3' });
  });

  it('masks every secret-looking value', () => {
    expect(redacted({ url: 'http://x', bearerToken: 'ck_x', label: 'L', clientKey: 'k' })).toEqual({
      url: 'http://x',
      bearerToken: '***',
      label: 'L',
      clientKey: '***',
    });
  });
});

describe('applyPreset', () => {
  const env = { EXAMPLE_KEY: 'ck_secret', EXAMPLE_SOURCE_URL: 'http://127.0.0.1:9000' };

  it('makes each connection through the public route, with the label, id and filled config', async () => {
    const { calls, fetchImpl } = fakeApi({
      'mcp-server': { status: 201, body: { connectionId: 'example-mcp', detail: '13 read-only tools' } },
      'remote-source': { status: 201, body: { connectionId: 'example' } },
    });
    const out = await applyPreset({ preset: PRESET, org: 'acme', apiBase: 'http://localhost:3001/', token: 'lf_key_t', env, fetchImpl, log: () => undefined });
    expect(out.map((o) => o.status)).toEqual(['connected', 'connected']);
    expect(calls[0].url).toBe('http://localhost:3001/o/acme/integrations/mcp-server/connections');
    expect(calls[0].auth).toBe('Bearer lf_key_t');
    expect(calls[0].body).toEqual({
      connectionId: 'example-mcp',
      label: 'Example',
      config: { url: 'http://127.0.0.1:9000/mcp', bearerToken: 'ck_secret', label: 'Example' },
    });
  });

  it('skips an optional connection the service refuses, and says why', async () => {
    const { fetchImpl } = fakeApi({
      'mcp-server': { status: 201, body: {} },
      'remote-source': { status: 400, body: { message: '"remote-source" credentials were refused by the provider: HTTP 404' } },
    });
    const out = await applyPreset({ preset: PRESET, org: 'acme', apiBase: 'http://x', token: 't', env, fetchImpl, log: () => undefined });
    expect(out[1]).toEqual({
      connectionId: 'example',
      integration: 'remote-source',
      status: 'skipped',
      reason: 'HTTP 400: "remote-source" credentials were refused by the provider: HTTP 404',
    });
  });

  it('fails, and stops, on a required connection with a missing value; never sends a request for it', async () => {
    const { calls, fetchImpl } = fakeApi({});
    const out = await applyPreset({ preset: PRESET, org: 'acme', apiBase: 'http://x', token: 't', env: {}, fetchImpl, log: () => undefined });
    expect(out).toEqual([{ connectionId: 'example-mcp', integration: 'mcp-server', status: 'failed', reason: 'no value for EXAMPLE_KEY' }]);
    expect(calls).toHaveLength(0);
  });

  it('a dry run sends nothing and prints no secret', async () => {
    const { calls, fetchImpl } = fakeApi({});
    const lines: string[] = [];
    await applyPreset({ preset: PRESET, org: 'acme', apiBase: 'http://x', token: '', env, dryRun: true, fetchImpl, log: (l) => lines.push(l) });
    expect(calls).toHaveLength(0);
    expect(lines.join('\n')).not.toContain('ck_secret');
    expect(lines.join('\n')).toContain('"bearerToken":"***"');
  });
});
