#!/usr/bin/env node
// gen-protocol.mjs, 20260906-204144-data-source-sdk (research R5, T050): renders the Landfall
// Source Protocol's two derived artifacts from the Zod schema and the hand-written proto.
//
//   libs/signals/protocol/source-protocol.openapi.yaml   (the HTTP form, OpenAPI 3.0)
//   libs/signals/src/protocol/source-proto.json.ts        (the gRPC descriptor, embedded)
//
// Run: pnpm nx run signals:gen-protocol   (or: node libs/signals/scripts/gen-protocol.mjs)
// The logic lives in src/protocol/generate.ts so test/protocol-drift.spec.ts regenerates
// through the same code; this file only loads that module (ts-node, transpile-only) and
// writes the results. `--check` exits non-zero when a committed file differs.

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libRoot = resolve(here, '..');
const require = createRequire(import.meta.url);

require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true, moduleResolution: 'node' },
});

const generate = require(resolve(libRoot, 'src/protocol/generate.ts'));

const openApiPath = resolve(libRoot, 'protocol/source-protocol.openapi.yaml');
const descriptorPath = resolve(libRoot, 'src/protocol/source-proto.json.ts');

const openApi = generate.renderOpenApiYaml(generate.buildOpenApiDocument());
const descriptor = generate.renderProtoDescriptorModule(generate.buildProtoDescriptor());

const check = process.argv.includes('--check');
let drift = false;
for (const [path, content] of [
  [openApiPath, openApi],
  [descriptorPath, descriptor],
]) {
  const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  if (current === content) {
    console.log(`unchanged ${path}`);
    continue;
  }
  if (check) {
    drift = true;
    console.error(`drift     ${path}`);
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`wrote     ${path}`);
}
if (drift) {
  console.error('generated protocol files are out of date; run: pnpm nx run signals:gen-protocol');
  process.exit(1);
}
