// integration-preset.ts — connections from a preset file (generic; no service is named here).
//
// A preset is data: a JSON file naming connections of Landfall's GENERIC integrations
// (`mcp-server`, `remote-source`, …) with `${VAR}` placeholders for addresses and secrets.
// `applyPreset` fills the placeholders and makes each connection through the public API,
// exactly as an administrator would in Settings → Integrations:
// `POST /o/:slug/integrations/:integration/connections`, which verifies the credentials
// against the service before anything is stored, and updates a connection id that exists.
// The command line is `tools/apply-integration-preset.ts`; the presets live under `plugins/`.
export interface PresetConnection {
  /** The integration id, e.g. `mcp-server` or `remote-source`. */
  integration: string;
  /** The connection id within the organization (lowercase, digits, dashes). */
  connectionId: string;
  /** How the connection is labelled in Landfall. */
  label: string;
  /** The integration's configuration fields; values may hold `${VAR}` or `${VAR:-default}`. */
  config: Record<string, string>;
  /** Skip, rather than fail, when this connection cannot be made yet. */
  optional?: boolean;
  /** Why the connection exists, printed with its result. */
  note?: string;
}

export interface Preset {
  name: string;
  description?: string;
  connections: PresetConnection[];
}

const CONNECTION_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Parse and check a preset file's JSON. Throws with the field that is wrong. */
export function parsePreset(json: unknown): Preset {
  const fail = (what: string): never => {
    throw new Error(`invalid preset: ${what}`);
  };
  if (!json || typeof json !== 'object') fail('not an object');
  const p = json as Record<string, unknown>;
  if (typeof p['name'] !== 'string' || !p['name']) fail('name is required');
  if (!Array.isArray(p['connections']) || p['connections'].length === 0) fail('connections must be a non-empty array');
  const connections = (p['connections'] as unknown[]).map((raw, i): PresetConnection => {
    if (!raw || typeof raw !== 'object') fail(`connections[${i}] is not an object`);
    const c = raw as Record<string, unknown>;
    if (typeof c['integration'] !== 'string' || !c['integration']) fail(`connections[${i}].integration is required`);
    if (typeof c['connectionId'] !== 'string' || !CONNECTION_ID.test(c['connectionId'])) {
      fail(`connections[${i}].connectionId must be lowercase letters, digits and dashes`);
    }
    if (typeof c['label'] !== 'string' || !c['label']) fail(`connections[${i}].label is required`);
    const config = c['config'];
    if (!config || typeof config !== 'object' || Array.isArray(config)) fail(`connections[${i}].config must be an object`);
    for (const [k, v] of Object.entries(config as Record<string, unknown>)) {
      if (typeof v !== 'string') fail(`connections[${i}].config.${k} must be a string`);
    }
    return {
      integration: c['integration'] as string,
      connectionId: c['connectionId'] as string,
      label: c['label'] as string,
      config: config as Record<string, string>,
      ...(c['optional'] === true ? { optional: true } : {}),
      ...(typeof c['note'] === 'string' ? { note: c['note'] } : {}),
    };
  });
  return {
    name: p['name'] as string,
    ...(typeof p['description'] === 'string' ? { description: p['description'] } : {}),
    connections,
  };
}

/**
 * Fill `${VAR}` and `${VAR:-default}` from `env`. Returns the filled config, or the names of
 * the variables that had no value (an empty value counts as none).
 */
export function fillPlaceholders(
  config: Record<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; config: Record<string, string> } | { ok: false; missing: string[] } {
  const missing = new Set<string>();
  const filled: Record<string, string> = {};
  for (const [key, value] of Object.entries(config)) {
    filled[key] = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, fallback?: string) => {
      const v = env[name];
      if (v !== undefined && v !== '') return v;
      if (fallback !== undefined) return fallback;
      missing.add(name);
      return '';
    });
  }
  return missing.size ? { ok: false, missing: [...missing] } : { ok: true, config: filled };
}

/** `KEY=VALUE` lines (comments and blank lines ignored, optional quotes stripped). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const SECRET_KEY = /token|secret|password|key|cert/i;

/** The config as it may be printed: every value under a secret-looking key masked. */
export function redacted(config: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(config).map(([k, v]) => [k, SECRET_KEY.test(k) && v ? '***' : v]));
}

export type ApplyOutcome =
  | { connectionId: string; integration: string; status: 'connected'; detail?: string }
  | { connectionId: string; integration: string; status: 'skipped' | 'failed'; reason: string };

/** Make every connection of `preset` for `org`. `fetchImpl` is injected for the spec. */
export async function applyPreset(params: {
  preset: Preset;
  org: string;
  apiBase: string;
  token: string;
  env: Readonly<Record<string, string | undefined>>;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}): Promise<ApplyOutcome[]> {
  const f = params.fetchImpl ?? globalThis.fetch;
  const log = params.log ?? ((line: string) => console.log(line));
  const base = params.apiBase.replace(/\/+$/, '');
  const outcomes: ApplyOutcome[] = [];
  for (const c of params.preset.connections) {
    const where = `${c.integration}/${c.connectionId}`;
    const filled = fillPlaceholders(c.config, params.env);
    if (!filled.ok) {
      const reason = `no value for ${filled.missing.join(', ')}`;
      outcomes.push({ connectionId: c.connectionId, integration: c.integration, status: c.optional ? 'skipped' : 'failed', reason });
      log(`${c.optional ? 'skipped' : 'FAILED '} ${where}: ${reason}`);
      if (!c.optional) break;
      continue;
    }
    if (params.dryRun) {
      log(`would connect ${where} (${c.label}) with ${JSON.stringify(redacted(filled.config))}`);
      outcomes.push({ connectionId: c.connectionId, integration: c.integration, status: 'skipped', reason: 'dry run' });
      continue;
    }
    const res = await f(`${base}/o/${encodeURIComponent(params.org)}/integrations/${encodeURIComponent(c.integration)}/connections`, {
      method: 'POST',
      headers: { authorization: `Bearer ${params.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: c.connectionId, label: c.label, config: filled.config }),
    });
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      body = { message: text.slice(0, 300) };
    }
    if (res.ok) {
      const detail = typeof body['detail'] === 'string' ? body['detail'] : undefined;
      outcomes.push({ connectionId: c.connectionId, integration: c.integration, status: 'connected', ...(detail ? { detail } : {}) });
      log(`connected ${where} (${c.label})${detail ? `: ${detail}` : ''}${c.note ? `\n          ${c.note}` : ''}`);
      continue;
    }
    const message = Array.isArray(body['message']) ? body['message'].join('; ') : String(body['message'] ?? body['error'] ?? text);
    const reason = `HTTP ${res.status}: ${message}`;
    outcomes.push({ connectionId: c.connectionId, integration: c.integration, status: c.optional ? 'skipped' : 'failed', reason });
    log(`${c.optional ? 'skipped' : 'FAILED '} ${where}: ${reason}`);
    if (!c.optional) break;
  }
  return outcomes;
}
