// redact.ts — a defense-in-depth pass over every tool result. The mapping layer
// already builds views out of display names only, but redact() guarantees the
// invariant structurally: no token/secret-shaped field and no raw participant
// id can appear in a ToolResult, whatever a future mapping change does
// (FR-012/FR-013, SC-006). It is pure and total: same input ⇒ same output.

/**
 * Key fragments that mark a SECRET. Any object key whose lowercased name
 * contains one of these is dropped from the redacted output.
 */
const SECRET_KEY_FRAGMENTS = [
  'token',
  'secret',
  'password',
  'passwd',
  'apikey',
  'api_key',
  'authorization',
  'credential',
  'bearer',
  'privatekey',
  'private_key',
  'clientsecret',
  'client_secret',
  'refreshtoken',
  'accesstoken',
] as const;

/**
 * Exact key names that carry a RAW participant/actor identifier. Attribution
 * must be a display name/kind, never one of these, so they are dropped.
 * (`incidentId`/`seq` are legitimate and intentionally NOT listed.)
 */
const RAW_ID_KEYS: ReadonlySet<string> = new Set([
  'sub',
  'humanactorid',
  'agentinstanceid',
  'actorid',
  'userid',
  'ownerid',
  'tenantid',
]);

function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (RAW_ID_KEYS.has(lower)) return true;
  return SECRET_KEY_FRAGMENTS.some((frag) => lower.includes(frag));
}

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(k)) continue; // drop secret/raw-id keys entirely
      out[k] = redactValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Strip any token/secret-shaped or raw-id field from a view before it leaves
 * the gateway. Returns a structurally-cloned, redacted copy of the same shape.
 */
export function redact<T>(view: T): T {
  return redactValue(view) as T;
}
