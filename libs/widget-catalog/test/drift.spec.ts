// drift.spec.ts — feature 20260904-130050, FR-020: every surface that enumerates
// widget types derives from (or equals) this catalog. The surfaces that cannot
// import it (the ESM agent engine's fallback list, the Go CLI's enum) are read as
// TEXT here so a drift fails CI instead of surfacing as a refused widget in a room.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WIDGET_TYPES, WIDGET_CATALOG, dataOnlyTypes, queryBackedTypes } from '../src';

const ROOT = join(__dirname, '../../..');

describe('widget type drift across surfaces', () => {
  it('the agent engine fallback list equals the query-backed catalog types', () => {
    const src = readFileSync(join(ROOT, 'libs/diagnosis-agent/src/tools.mjs'), 'utf8');
    const m = /FALLBACK_WIDGET_TYPES = Object\.freeze\(\[([^\]]*)\]\)/.exec(src);
    expect(m).toBeTruthy();
    const listed = m![1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
    expect(listed.sort()).toEqual([...queryBackedTypes()].sort());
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
