// docs-snapshot.spec.ts — feature 20260904-130050 (FR-029). apps/docs deliberately
// imports no @landfall/* workspace lib (apps/docs/src/analytics/events.ts records
// why), so its widget page renders from a JSON snapshot of this catalog. This test
// makes drift un-mergeable. Regenerate with:
//   node -e 'require("ts-node").register({transpileOnly:true,compilerOptions:{module:"commonjs"}});const {WIDGET_TYPES,WIDGET_CATALOG,WINDOW_PRESETS}=require("./libs/widget-catalog/src/index.ts");require("fs").writeFileSync("apps/docs/src/pages/reference/widget-catalog.json",JSON.stringify({generatedFrom:"libs/widget-catalog/src/catalog.ts",types:WIDGET_TYPES.map(t=>WIDGET_CATALOG[t]),presets:WINDOW_PRESETS},null,2)+"\n")'
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WIDGET_CATALOG, WIDGET_TYPES, WINDOW_PRESETS } from '../src';

describe('docs catalog snapshot', () => {
  it('apps/docs widget-catalog.json equals the catalog', () => {
    const snap = JSON.parse(readFileSync(join(__dirname, '../../../apps/docs/src/pages/reference/widget-catalog.json'), 'utf8'));
    expect(snap.types).toEqual(WIDGET_TYPES.map((t) => WIDGET_CATALOG[t]));
    expect(snap.presets).toEqual(WINDOW_PRESETS);
  });
});
