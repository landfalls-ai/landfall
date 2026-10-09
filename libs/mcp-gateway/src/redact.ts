// redact.ts — the last line of defence over every tool result (feature 042,
// strengthening 030's version).
//
// The mapping layer builds views out of display names and human-readable
// incident ids only, so in a correct build this pass changes nothing. It exists
// because "in a correct build" is not a guarantee: one future field added to one
// projection is all it takes to put a raw UUID or a token in front of a
// manager's assistant, and neither the assistant nor the manager would notice.
//
// TWO LAYERS, and the second is new in 042:
//
//   1. KEY-SHAPED — a key whose name looks like a secret or a raw identifier is
//      DROPPED (030's behaviour, kept).
//
//   2. VALUE-SHAPED — after serialization, the result is ASSERTED to contain no
//      UUID-shaped and no token-shaped string, wherever it appears and whatever
//      the key is called. A violation throws rather than being silently
//      repaired, because a silent repair leaves the defect in place for the next
//      field (SC-013, SC-014; contracts/mcp-capabilities.md invariants 4–5).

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
  'codeverifier',
  'code_verifier',
  'codechallenge',
] as const;

/**
 * Exact key names that carry a RAW participant/actor/resource identifier.
 * Attribution must be a display name + kind, and an incident must be its
 * human-readable id — never one of these (FR-029, FR-030).
 *
 * `incidentid` IS listed here, unlike in feature 030: 030 explicitly exempted it
 * ("legitimate and intentionally NOT listed"), which is precisely the identity
 * guardrail violation research D16.1 records. In 042 an incident is named
 * `incident: "Acme 42"`, so a key called `incidentId` in a result is a bug.
 */
const RAW_ID_KEYS: ReadonlySet<string> = new Set([
  'sub',
  'humanactorid',
  'agentinstanceid',
  'actorid',
  'userid',
  'ownerid',
  'tenantid',
  'incidentid',
  'grantid',
  'clientid',
  'responderid',
  'remediationid',
]);

/** A canonical UUID, in any case, as a standalone token inside a string. */
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

/** A JWT — three base64url segments separated by dots. */
const JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/;

/** A long opaque high-entropy blob of the shape our refresh tokens have. */
const OPAQUE_TOKEN_RE = /\b(?:lf_mcp_[A-Za-z0-9_-]{20,}|[A-Fa-f0-9]{64,})\b/;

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

/** Thrown when a serialized result carries something it must never carry. */
export class RedactionViolation extends Error {
  constructor(kind: string) {
    // Deliberately carries NO sample of the offending value: an error message is
    // a log line, and logging the thing we just refused to return would defeat
    // the point (FR-014, SC-014).
    super(`redaction violation: serialized tool result contains a ${kind}`);
    this.name = 'RedactionViolation';
  }
}

/**
 * Assert that a serialized result carries no raw identifier and no credential
 * material, whatever the key names are. Throws {@link RedactionViolation}.
 */
export function assertNoRawIdentifiers(serialized: string): void {
  if (UUID_RE.test(serialized)) throw new RedactionViolation('UUID-shaped string');
  if (JWT_RE.test(serialized)) throw new RedactionViolation('JWT-shaped string');
  if (OPAQUE_TOKEN_RE.test(serialized)) throw new RedactionViolation('token-shaped string');
}

/**
 * Strip secret/raw-id keys from a view. Returns a structurally-cloned, redacted
 * copy of the same shape. Pure and total.
 */
export function redact<T>(view: T): T {
  return redactValue(view) as T;
}

/**
 * 20260906-204144-data-source-sdk: mask UUID-shaped substrings inside every
 * string of a view, in place of dropping the view.
 *
 * The value-shaped assertion above exists for the platform's OWN projections,
 * where a UUID is a raw identifier that should never have been built into the
 * view. A provider's raw payload (a log line carrying a request id, a
 * resource id in a metric dimension) is third-party DATA, and refusing the
 * whole read because one line contains one UUID would make `query_signals`
 * unusable against any real log source. Masking keeps the invariant
 * (`serializeToolResult` still asserts) while the read still answers; nothing
 * of Landfall's own identity model travels in a provider payload to begin
 * with. Key-shaped secrets are still DROPPED by `redact`, never masked.
 */
export function maskRawIdentifiers<T>(view: T): T {
  return maskValue(view) as T;
}

const UUID_RE_GLOBAL = new RegExp(UUID_RE.source, 'gi');

function maskValue(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(UUID_RE_GLOBAL, '[uuid]');
  if (Array.isArray(value)) return value.map(maskValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskValue(v);
    return out;
  }
  return value;
}

/**
 * Redact, serialize, and ASSERT. This is the single function every tool result
 * passes through on its way out (see `mapping.ts`), so both layers are applied
 * exactly once and cannot be forgotten by a new capability.
 */
export function serializeToolResult(view: unknown): string {
  const serialized = JSON.stringify(redact(view));
  assertNoRawIdentifiers(serialized);
  return serialized;
}

/**
 * The same gate, for a payload that travels in a result's `_meta` rather than its text
 * (feature 20260921-160000: the incident's widget cards, rendered by the MCP App).
 *
 * **Why this exists at all.** That feature's first plan proposed attaching the widget
 * payload at the result envelope precisely BECAUSE it sits outside `serializeToolResult`,
 * which would have made it the only payload in the connector to skip redaction — and it
 * is the payload that most needs it, carrying chart series, table rows, log lines,
 * entity keys and provenance. The design review caught it. Nothing skips the gate.
 *
 * **Why it masks rather than throws.** A widget legitimately carries a
 * `sha256:<64 hex>` module hash (`libs/dashboard-engine/src/signing/signing.ts`), and
 * `OPAQUE_TOKEN_RE` matches any 64-plus hex run, so asserting first would reject an
 * honest payload. Masking first and asserting after is exactly what
 * `get_signal_catalog` and `query_signals` already do for third-party provider data,
 * for the same reason: real payloads contain real identifiers.
 *
 * Key-shaped secrets are still DROPPED by `redact`, never masked.
 */
export function serializeToolMeta<T>(view: T): T {
  const masked = maskRawIdentifiers(maskModuleHashes(view));
  const redacted = redact(masked) as T;
  assertNoRawIdentifiers(JSON.stringify(redacted));
  return redacted;
}

const HASH_RE_GLOBAL = /\b[A-Fa-f0-9]{64,}\b/g;

/**
 * Replace long hex runs with a stable marker. A module hash identifies a build, not a
 * person or a tenant, and a responder reading a card has no use for sixty-four
 * characters of it — but leaving it raw would trip the opaque-token assertion that
 * exists to stop real secrets leaving.
 */
function maskModuleHashes(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(HASH_RE_GLOBAL, '[hash]');
  if (Array.isArray(value)) return value.map(maskModuleHashes);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskModuleHashes(v);
    return out;
  }
  return value;
}
