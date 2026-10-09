// is-uuid.ts: whether a route parameter can be an id at all. Prisma rejects a
// non-UUID string against a `@db.Uuid` column with an error, which would reach
// a caller as a 500; a route that checks first can answer the honest 404.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}
