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

  it('the CLI submodule, when present, lists only catalog types in its widget enum', () => {
    let src: string;
    try {
      src = readFileSync(join(ROOT, 'external/landfall-cli/internal/tools/tools.go'), 'utf8');
    } catch {
      return; // uninitialized submodule in a throwaway worktree: nothing to check
    }
    const enums = [...src.matchAll(/"enum":\s*\[\]any\{([^}]*)\}/g)].map((m) => m[1]);
    for (const e of enums) {
      const names = e.split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
      if (!names.includes('stat')) continue; // not the widget enum
      for (const n of names) expect(WIDGET_TYPES as readonly string[]).toContain(n);
    }
  });
});
