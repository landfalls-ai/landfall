// Build-time guard for the core-api and sandbox-worker runtime images: does every package the bundles
// require exist?
//
// Usage: node verify-runtime-requires.mjs [runtimeRoot]   (default: the current directory)
//
// core-api's webpack build leaves every third-party import external (apps/core-api/webpack.config.js),
// so each entrypoint (main.js, worker.main.js, trigger-ingest.main.js, realtime-gateway.main.js) calls
// require("<package>") at run time, and the image installs only what Nx's generated package.json
// lists. Nx builds that list from the imports it can see. A package loaded some other way is left
// out, the image builds and boots, and the first code path that needs it fails in production.
//
// Why (2026-09-29): libs/dashboard-engine loads wabt with a require() inside a function. Nx never
// listed it, so the image had no wabt, and every widget an agent asked Beacon for failed to build
// ("wabt toolkit unavailable: Cannot find module 'wabt'", then "init is not a function" once
// webpack had cached the failed module). This resolves every bare require() in every bundle from
// the runtime root and fails the build if any does not resolve.
//
// sandbox-worker builds the same way and had no such guard until 2026-10-18, when it crash-looped in
// production with "Cannot find module 'libphonenumber-js/min'": the contracts lib gained that
// dependency in #2387, core-api declared it, sandbox-worker (which bundles contracts too) did not, and
// its next rebuild shipped without it. A workspace lib's dependencies never reach an app's generated
// package.json; the app has to declare them itself.
import { createRequire, builtinModules } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const bundles = readdirSync(root).filter((f) => f.endsWith('.js'));
if (bundles.length === 0) {
  console.error(`verify-runtime-requires: no .js bundles in ${root}`);
  process.exit(1);
}

const builtin = new Set(builtinModules);
const packageOf = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
const missing = [];
let checked = 0;

for (const bundle of bundles) {
  const source = readFileSync(join(root, bundle), 'utf8');
  const specs = new Set([...source.matchAll(/\brequire\("([^".\/][^"]*)"\)/g)].map((m) => m[1]));
  const req = createRequire(join(root, bundle));
  for (const spec of specs) {
    if (spec.startsWith('node:') || builtin.has(packageOf(spec))) continue;
    checked += 1;
    try {
      req.resolve(spec);
    } catch (e) {
      missing.push(`${bundle}: require("${spec}") -> ${e.code ?? e.message}`);
    }
  }
}

if (missing.length > 0) {
  console.error('verify-runtime-requires: packages the bundles need are not installed in the runtime image:');
  for (const m of missing) console.error(`  ${m}`);
  console.error("Declare each in the app's own package.json (apps/<app>/package.json) so Nx's generated package.json installs it.");
  process.exit(1);
}
console.log(`verify-runtime-requires: ${checked} require() calls across ${bundles.length} bundles all resolve.`);
