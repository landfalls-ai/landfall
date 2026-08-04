// incident-cursor.ts — feature 047 (GitHub issue #122): an opaque, versioned
// cursor over the tenant's total `Incident.number` ordering. Pure; no Prisma,
// no NestJS.
//
// Encoding: base64url("i1:" + number). Opaque so a client cannot do
// arithmetic on it; versioned so the encoding can change without breaking
// clients; carries no UUID (the feature 024/031 guardrail that raw
// identifiers are never exposed); positional, not referential, so a cursor
// minted in one tenant is meaningless in another (FR-021).

const VERSION_PREFIX = 'i1:';

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function fromBase64Url(input: string): string {
  // Buffer.from with 'base64url' silently drops invalid characters rather
  // than throwing, so validity is checked by re-encoding and comparing.
  const decoded = Buffer.from(input, 'base64url').toString('utf8');
  if (toBase64Url(decoded) !== input) {
    throw new Error('malformed cursor');
  }
  return decoded;
}

/** Encodes an `Incident.number` as an opaque cursor naming the position after it. */
export function encodeCursor(number: number): string {
  return toBase64Url(`${VERSION_PREFIX}${number}`);
}

/**
 * Decodes a cursor back to the `Incident.number` position it names. Throws —
 * never falls back to a default — on bad base64, a wrong/absent version tag,
 * a non-integer, or a value `< 1` (FR-019: an invalid cursor must be a client
 * error, never a silent "start from page one").
 */
export function decodeCursor(raw: string): number {
  let decoded: string;
  try {
    decoded = fromBase64Url(raw);
  } catch {
    throw new Error('malformed cursor');
  }
  if (!decoded.startsWith(VERSION_PREFIX)) {
    throw new Error('unsupported cursor version');
  }
  const numberPart = decoded.slice(VERSION_PREFIX.length);
  if (!/^-?\d+$/.test(numberPart)) {
    throw new Error('malformed cursor: not an integer');
  }
  const value = Number.parseInt(numberPart, 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('malformed cursor: out of range');
  }
  return value;
}
