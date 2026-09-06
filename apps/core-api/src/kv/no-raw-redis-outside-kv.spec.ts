// no-raw-redis-outside-kv.spec.ts — pluggable-core T045 (research.md R9).
//
// One ioredis client per process, built in ONE place. Before this feature 15
// sites in apps/core-api/src each opened their own socket with `new Redis(`;
// they now inject the `KV_STORE` / `DISTRIBUTED_LOCK` / `PUB_SUB` ports, or
// the shared `REDIS_CLIENT` where a raw client is genuinely needed (Lua
// scripts, GETDEL, hashes, the Socket.IO adapter and emitter). The source
// scan below keeps it that way: the moment a file outside `src/kv/` constructs
// a client or value-imports `ioredis`, it fails naming the file.
//
// Type-only imports (`import type { Redis } from 'ioredis'`) are allowed — a
// raw-client keeper still needs the type to declare what it injects. Same
// mechanism as ports-injected-by-token.spec.ts: comments stripped first, so
// prose about the old pattern is fine and a reference is not.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** apps/core-api/src */
const SRC_ROOT = join(__dirname, '..');
/** Everything under here may touch ioredis directly. */
const ALLOWED_DIR = 'kv';
/** This file names the forbidden shapes in its own regexes. */
const SELF = relative(SRC_ROOT, __filename);

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    if (!name.endsWith('.ts') || name.endsWith('.d.ts')) return [];
    return [full];
  });
}

function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
}

const CONSTRUCTS_CLIENT = /\bnew\s+Redis\s*[(<]/;
/** Every static `import ... from 'ioredis'` that is not `import type ...`; the clause is inspected below. */
const STATIC_IMPORT = /\bimport\s+(?!type\b)([^;]*?)\bfrom\s+['"]ioredis['"]/g;
/** `import('ioredis')`, `require('ioredis')`, `jest.mock('ioredis')`. */
const DYNAMIC_LOAD = /\b(?:import|require|jest\.mock)\s*\(\s*['"]ioredis['"]/;

/**
 * `import { type Redis, type RedisOptions } from 'ioredis'` is erased at
 * runtime exactly like `import type`, so it is allowed; any specifier without
 * the inline `type` modifier (or a default/namespace import) is a value import.
 */
function hasValueSpecifier(clause: string): boolean {
  return clause
    .replace(/[{}]/g, ',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((s) => !/^type\s/.test(s));
}

function violations(src: string): string[] {
  const code = codeOnly(src);
  const found: string[] = [];
  if (CONSTRUCTS_CLIENT.test(code)) found.push('new Redis(');
  const valueImport = [...code.matchAll(STATIC_IMPORT)].some((m) => hasValueSpecifier(m[1]));
  if (valueImport) found.push("value import of 'ioredis'");
  if (DYNAMIC_LOAD.test(code)) found.push("dynamic load of 'ioredis'");
  return found;
}

describe('no raw ioredis client outside apps/core-api/src/kv (pluggable-core R9)', () => {
  it('every file outside src/kv/ neither constructs a Redis client nor value-imports ioredis', () => {
    const offenders: string[] = [];
    for (const file of tsFiles(SRC_ROOT)) {
      const rel = relative(SRC_ROOT, file);
      if (rel === SELF) continue;
      if (rel.split('/')[0] === ALLOWED_DIR) continue;
      const found = violations(readFileSync(file, 'utf8'));
      if (found.length) offenders.push(`${rel}: ${found.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('src/kv/ still contains the one construction site (the scan is not vacuous)', () => {
    const provider = readFileSync(join(SRC_ROOT, ALLOWED_DIR, 'redis-client.provider.ts'), 'utf8');
    expect(violations(provider)).toEqual(expect.arrayContaining(['new Redis(', "value import of 'ioredis'"]));
  });

  it('the scanner itself still detects the forbidden shapes (negative control)', () => {
    expect(violations("import Redis from 'ioredis';\nconst c = new Redis(url);")).toEqual([
      'new Redis(',
      "value import of 'ioredis'",
    ]);
    expect(violations("import { Redis } from 'ioredis';")).toEqual(["value import of 'ioredis'"]);
    expect(violations("const { Redis } = await import('ioredis');")).toEqual(["dynamic load of 'ioredis'"]);
    expect(violations("jest.mock('ioredis', () => ({}));")).toEqual(["dynamic load of 'ioredis'"]);
    // The allowed shapes.
    expect(violations("import type { Redis } from 'ioredis';")).toEqual([]);
    expect(violations("import { type Redis, type RedisOptions } from 'ioredis';")).toEqual([]);
    expect(violations("import { type Redis, Redis as R } from 'ioredis';")).toEqual(["value import of 'ioredis'"]);
    expect(violations("// import Redis from 'ioredis'; new Redis(url)")).toEqual([]);
  });
});
