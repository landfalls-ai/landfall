// drift.spec.ts — feature 20260904-130050, FR-020: every surface that enumerates
// widget types derives from (or equals) this catalog. The Go CLI's enum cannot import
// it, so it is read as TEXT here so a drift fails CI instead of surfacing as a refused
// widget in a room. pluggable-core US5 (T107, research.md R19): the ESM agent engine's
// list is no longer scraped; it imports the generated CommonJS snapshot of the plugin
// table, and this suite asserts that snapshot equals the plugins by importing both.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OP_FOR, QUERY_BACKED_WIDGET_TYPES, WIDGET_TYPE_TABLE as SNAPSHOT_TABLE } from '../src/widget-type-table.cjs';
import { WIDGET_TYPES, WIDGET_CATALOG, WIDGET_CODEGEN_OPS, WIDGET_TYPE_TABLE, dataOnlyTypes, queryBackedTypes, renderWidgetTypeTableModule } from '../src';

const ROOT = join(__dirname, '../../..');

describe('widget type drift across surfaces', () => {
  it('the generated snapshot the agent engine imports equals the plugin table', () => {
    expect(SNAPSHOT_TABLE).toEqual(WIDGET_TYPE_TABLE);
    expect(OP_FOR).toEqual(WIDGET_CODEGEN_OPS);
    expect([...QUERY_BACKED_WIDGET_TYPES]).toEqual(queryBackedTypes());
  });

  it('the committed snapshot file is a fresh render (regenerate with scripts/generate-widget-type-table.mjs)', () => {
    const committed = readFileSync(join(__dirname, '../src/widget-type-table.cjs'), 'utf8');
    expect(committed).toBe(renderWidgetTypeTableModule());
  });

  it('every buildable type has a default read and codeFinding has none', () => {
    for (const t of queryBackedTypes()) expect(WIDGET_TYPE_TABLE[t].op).toBeTruthy();
    expect(WIDGET_TYPE_TABLE.codeFinding.op).toBeNull();
    expect(Object.keys(OP_FOR)).not.toContain('codeFinding');
  });

  it('the agent prompt names every buildable type', () => {
    const src = readFileSync(join(ROOT, 'libs/diagnosis-agent/src/system-prompt.mjs'), 'utf8');
    for (const t of queryBackedTypes()) expect(src).toContain(`"${t}"`);
  });

  it('every catalog type has a purpose, best-for list, shape, example and layout', () => {
    for (const t of WIDGET_TYPES) {
      const e = WIDGET_CATALOG[t];
      expect(e.purpose.length).toBeGreaterThan(20);
      expect(e.bestFor.length).toBeGreaterThanOrEqual(3);
      expect(e.dataShape).toContain('{');
      expect(e.layout.defaultHeight).toBeGreaterThan(100);
    }
    expect(dataOnlyTypes()).toEqual(WIDGET_TYPES.filter((t) => t !== 'codeFinding'));
    expect(queryBackedTypes()).not.toContain('codeFinding');
  });

  /**
   * Types the Go CLI has not caught up to yet.
   *
   * **Keep this EMPTY.** It exists so the two-repo rhythm stays legible: the server
   * ships a type, this list names it for exactly as long as it takes the CLI follow-up
   * to merge and the submodule pin to move, then it goes back to empty.
   *
   * It is here because the check below used to be one-directional — it asserted only
   * that every type the CLI names EXISTS in the catalog, so a SHORT list passed
   * silently. `events` and `graph` shipped on 2026-09-21 and the CLI sat at seven types
   * with a comment claiming it was in sync. Nothing failed in either repository; the
   * cost was an agent unable to share a type the server would have accepted.
   *
   * Adding a name here is a deliberate act that shows up in review. Forgetting to was
   * not.
   */
  const CLI_NOT_YET: readonly string[] = [];

  function cliWidgetEnums(): string[][] | null {
    let src: string;
    try {
      src = readFileSync(join(ROOT, 'external/landfall-cli/internal/tools/tools.go'), 'utf8');
    } catch {
      return null; // uninitialized submodule in a throwaway worktree: nothing to check
    }
    return [...src.matchAll(/"enum":\s*\[\]any\{([^}]*)\}/g)]
      .map((m) => m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean))
      .filter((names) => names.includes('stat')); // the widget enum, not another one
  }

  it('the CLI submodule, when present, names only catalog types in its widget enum', () => {
    const enums = cliWidgetEnums();
    if (!enums) return;
    for (const names of enums) {
      for (const n of names) expect(WIDGET_TYPES as readonly string[]).toContain(n);
    }
  });

  it('the CLI submodule, when present, is not silently BEHIND the catalog', () => {
    // The other half of the check, and the half that was missing. A CLI list shorter
    // than the catalog is the drift that actually happened.
    const enums = cliWidgetEnums();
    if (!enums) return;
    const excused = new Set(CLI_NOT_YET);
    for (const names of enums) {
      const has = new Set(names);
      const missing = WIDGET_TYPES.filter((t) => !has.has(t) && !excused.has(t));
      expect(missing).toEqual([]);
    }
  });

  it('nothing lingers in the CLI catch-up list', () => {
    // A type parked in `CLI_NOT_YET` is real debt: an agent cannot share it. This
    // fails the moment the excuse outlives the follow-up, rather than letting the
    // list quietly become permanent.
    for (const t of CLI_NOT_YET) expect(WIDGET_TYPES as readonly string[]).toContain(t);
    expect(CLI_NOT_YET).toEqual([]);
  });
});
