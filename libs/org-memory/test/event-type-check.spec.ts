// The event log's `event_type` column carries a CHECK constraint that lives only in
// SQL migrations, never in the Prisma schema. A new event type therefore passes every
// unit test and every `prisma db push` database, and fails on the first write in a
// database built from the migrations (which is what production is). That happened to
// `memory.entry.corroborated` on 2026-10-02. This test holds the two lists together.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(__dirname, '../../persistence/prisma/migrations');
const TYPES_FILE = join(__dirname, '../src/types.ts');

/** Every member of the `MemoryEventType` union, read from its declaration. */
function eventTypesInCode(): string[] {
  const src = readFileSync(TYPES_FILE, 'utf8');
  const start = src.indexOf('export type MemoryEventType =');
  expect(start).toBeGreaterThan(-1);
  // The union's comments contain semicolons, so the declaration ends at the next
  // top-level declaration, and only its member lines (`| '...'`) are read.
  const next = src.slice(start + 1).search(/\n(export |\/\*\*)/);
  const body = src.slice(start, next === -1 ? undefined : start + 1 + next);
  return [...body.matchAll(/^\s*\|\s*'(memory\.entry\.[a-z_]+)'/gm)].map((m) => m[1]!);
}

/** The values the newest definition of the constraint allows. */
function eventTypesInDatabase(): string[] {
  let latest: string | null = null;
  for (const dir of readdirSync(MIGRATIONS).sort()) {
    let sql: string;
    try {
      sql = readFileSync(join(MIGRATIONS, dir, 'migration.sql'), 'utf8');
    } catch {
      continue; // migration_lock.toml and the like
    }
    const defs = [...sql.matchAll(/ADD CONSTRAINT "org_memory_events_event_type_check"\s+CHECK \("event_type" IN \(([^)]*)\)/g)];
    if (defs.length > 0) latest = defs[defs.length - 1]![1]!;
  }
  expect(latest).not.toBeNull();
  return [...latest!.matchAll(/'(memory\.entry\.[a-z_]+)'/g)].map((m) => m[1]!);
}

describe('org_memory_events.event_type check constraint', () => {
  it('allows every event type the code can append', () => {
    const allowed = new Set(eventTypesInDatabase());
    const missing = eventTypesInCode().filter((t) => !allowed.has(t));
    expect(missing).toEqual([]);
  });

  it('reads a non-trivial list from both sides', () => {
    expect(eventTypesInCode().length).toBeGreaterThanOrEqual(11);
    expect(eventTypesInDatabase().length).toBeGreaterThanOrEqual(11);
  });
});
