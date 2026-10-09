#!/usr/bin/env node
// Gate for the `package:mac` Nx target (T005).
//
// Signing, notarization and .pkg construction are macOS-only, and every
// `runs-on:` in this repository is `ubuntu-*` (verified 2026-08-31). A
// packaging target that quietly produced a half-built artifact on Linux would
// be worse than one that refuses: the failure would surface at install time on
// a customer's machine rather than in CI. Fail loudly, here.
//
// This script deliberately does NO work beyond the platform check. The real
// build is `electron-builder --mac`, and the notarized MDM .pkg is rolled by
// hand in build/make-pkg.sh (research.md R9) — neither belongs in the per-PR
// verify path.

if (process.platform !== 'darwin') {
  console.error(
    `edge:package:mac requires macOS (process.platform === 'darwin'); this runner reports '${process.platform}'.\n` +
      'This target is tag-triggered on a macOS runner only (see .github/workflows/release-edge.yml, T137).\n' +
      'It must never join the per-PR verify path — macOS bills 10x against a hard-capped Actions budget.',
  );
  process.exit(1);
}

console.log(`edge:package:mac — macOS runner confirmed (${process.arch}).`);
