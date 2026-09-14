// vendor-adapters.mjs — install the Full-tier ACP adapters into the bundle
// (specs/20260914-090029-edge-desktop-parity, T082; contracts/self-install.md §2).
//
// A responder's machine is not assumed to have Node, and until this step the
// two npm-published adapters were launched through `npx`, which meant the
// Full tier quietly needed a toolchain the app never asked for. This script
// runs at build time, on the build machine, and puts the two packages
// (`build/adapters/package.json` is the pin file) under
// `build/adapters/node_modules`, which `electron-builder.yml` ships as
// `Contents/Resources/adapters/`. At run time the daemon's own Electron binary
// executes them as Node (`ELECTRON_RUN_AS_NODE=1`), the same way it runs the
// hook bridge and the daemon itself.
//
// This is NOT vendoring in the sense `adapters.ts`'s A4 forbids: nothing is
// copied into `src/`, nothing is patched, and the packages are exactly what the
// registry publishes at the pinned versions. `us6-contract-prohibited.spec.ts`
// still asserts no source file imports adapter code relatively.
//
// `--omit=optional`, AND THAT FLAG IS THE DIFFERENCE BETWEEN 61 MB AND 611 MB.
// Measured 2026-09-14 at the pinned versions: each adapter's SDK declares the
// harness's own native binary as a per-platform optional dependency
// (`@anthropic-ai/claude-agent-sdk-darwin-arm64` is a 292 MB Claude Code,
// `@openai/codex-darwin-arm64` a 258 MB Codex). Shipping those would put a
// second copy of a harness the Full tier already requires to be installed
// into every DMG, as unsigned third-party Mach-O executables. Both adapters
// take the installed harness instead: `claude-agent-acp` honours
// `CLAUDE_CODE_EXECUTABLE`, `codex-acp` honours `CODEX_PATH`, and
// `acp/connect.ts` sets them from discovery at spawn. Without the flag the
// adapters would resolve their bundled binary first and never look at PATH.
//
// Three gates, all stops rather than warnings:
//   1. The installed versions must equal the pin file's (a lockfile drift or a
//      registry redirect is a different program than the one that was tested).
//   2. No `.node` native addon may be present. A native addon inside a
//      notarized bundle needs its own signing and per-arch prebuilds; if an
//      adapter ever grows one, that is a decision for a PR, not for a build.
//   3. No per-platform harness package may be present (the size and signing
//      point above), so a future npm that ignores `--omit=optional` fails here.
//
// Idempotent: a second run with the right versions already installed does
// nothing, so `nx run edge:build` stays fast and offline once vendored.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'adapters');
const pins = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies;

/** The harness-binary packages the SDKs declare as optional; see the header. */
const HARNESS_PLATFORM_PACKAGES = /^(@anthropic-ai\/claude-agent-sdk|@openai\/codex)-(darwin|linux|win32)-/;

function installedVersion(pkg) {
  const manifest = join(root, 'node_modules', pkg, 'package.json');
  if (!existsSync(manifest)) return undefined;
  return JSON.parse(readFileSync(manifest, 'utf8')).version;
}

function upToDate() {
  return Object.entries(pins).every(([pkg, version]) => installedVersion(pkg) === version);
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

if (!upToDate()) {
  console.log(`[vendor-adapters] installing ${Object.entries(pins).map(([p, v]) => `${p}@${v}`).join(', ')}`);
  execFileSync('npm', ['install', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'], {
    cwd: root,
    stdio: 'inherit',
  });
}

for (const [pkg, version] of Object.entries(pins)) {
  const installed = installedVersion(pkg);
  if (installed !== version) {
    console.error(`[vendor-adapters] ${pkg}: pinned ${version}, installed ${installed ?? 'nothing'}`);
    process.exit(1);
  }
  const bin = JSON.parse(readFileSync(join(root, 'node_modules', pkg, 'package.json'), 'utf8')).bin;
  if (!bin || typeof bin !== 'object' || Object.keys(bin).length === 0) {
    console.error(`[vendor-adapters] ${pkg} declares no bin entry; adapters.ts's entry path cannot be right`);
    process.exit(1);
  }
}

const native = [...walk(join(root, 'node_modules'))].filter((p) => p.endsWith('.node'));
if (native.length > 0) {
  console.error('[vendor-adapters] native addons are not shippable inside the bundle without their own signing:');
  for (const p of native) console.error(`  ${p}`);
  process.exit(1);
}

const platformPackages = readdirSync(join(root, 'node_modules'))
  .filter((scope) => scope.startsWith('@'))
  .flatMap((scope) => readdirSync(join(root, 'node_modules', scope)).map((name) => `${scope}/${name}`))
  .filter((name) => HARNESS_PLATFORM_PACKAGES.test(name));
if (platformPackages.length > 0) {
  console.error('[vendor-adapters] a harness binary package was installed; the adapters must use the installed harness instead:');
  for (const p of platformPackages) console.error(`  ${p}`);
  process.exit(1);
}

console.log('[vendor-adapters] ok');
