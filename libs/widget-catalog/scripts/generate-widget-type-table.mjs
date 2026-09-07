// Regenerates `libs/widget-catalog/src/widget-type-table.cjs`, the CommonJS snapshot of
// the widget type plugin table that the ESM agent engine (libs/diagnosis-agent) reads
// because it cannot import this TypeScript lib at runtime. Run from the repo root:
//
//     node libs/widget-catalog/scripts/generate-widget-type-table.mjs
//
// `libs/widget-catalog/test/drift.spec.ts` asserts the committed file equals a fresh render.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const { renderWidgetTypeTableModule } = require('../src/index.ts');

const target = fileURLToPath(new URL('../src/widget-type-table.cjs', import.meta.url));
writeFileSync(target, renderWidgetTypeTableModule());
console.log(`wrote ${target}`);
