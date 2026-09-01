// Applies the committed Prisma migration SQL files, in order, against a fresh
// database using a superuser Prisma client. Unlike `prisma db push`, this runs
// the RAW migration SQL — including the RLS policies, append-only triggers, and
// the `landfall_app` role/grants (0006) — which `db push` skips. Used by the
// RLS-proof integration spec so the DB it tests mirrors production exactly.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';

const MIGRATIONS_DIR = join(__dirname, '..', 'prisma', 'migrations');

/**
 * Split a SQL script into individual statements on top-level `;`, correctly
 * skipping `--` line comments, single-quoted strings, and dollar-quoted bodies
 * (`$$ ... $$` and `$tag$ ... $tag$`). Prisma's `$executeRawUnsafe` speaks the
 * extended protocol and rejects multi-statement strings, so functions / DO
 * blocks that themselves contain `;` must be handed over as one statement each.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment: skip to end of line.
    if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      if (nl === -1) {
        i = n;
      } else {
        current += sql.slice(i, nl + 1);
        i = nl + 1;
      }
      continue;
    }

    // Single-quoted string: consume until the closing quote ('' is an escape).
    if (ch === "'") {
      current += ch;
      i += 1;
      while (i < n) {
        current += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            current += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Dollar-quoted string: match an opening $tag$ and consume until the same tag.
    if (ch === '$') {
      const tagMatch = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? n : end + tag.length;
        current += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }

    // Statement terminator at top level.
    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/** Ordered list of migration directory names (0001_init, 0002_..., ...). */
export function migrationDirs(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/** One committed migration, split into the statements it is made of. */
export interface MigrationStatements {
  /** The migration directory name, e.g. `0006_app_role`. */
  dir: string;
  statements: string[];
}

/**
 * Every committed migration's SQL, split into statements, in migration order.
 *
 * Exported so a harness that needs only PART of the committed SQL replays the
 * REAL statements rather than a hand-written copy of them. The one such caller
 * today is `apps/core-api/test/integration/rls-role.ts`: that stack
 * materialises its schema with `prisma db push`, which never runs raw SQL, so
 * it has no RLS policies and no `landfall_app` role — and a test asserting
 * tenant isolation there would otherwise be asserting against a database where
 * nothing is enforcing it. Reading the statements from here keeps ONE copy of
 * the migration path and ONE splitter; a hand-written policy in a test would
 * pass whether or not the shipped policy still said the same thing.
 */
export function migrationStatements(): MigrationStatements[] {
  return migrationDirs().map((dir) => ({
    dir,
    statements: splitSqlStatements(
      readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'),
    ),
  }));
}

/**
 * Apply every migration's `migration.sql`, in directory order, statement by
 * statement, via the given superuser Prisma client. The caller is responsible
 * for having created the `citext` extension first (0001 also creates it, but
 * `startPostgres` images vary), and for connecting as a superuser/owner.
 */
export async function applyAllMigrations(prisma: PrismaClient): Promise<void> {
  for (const { statements } of migrationStatements()) {
    for (const statement of statements) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
}
