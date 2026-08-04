# Contract: `homebrew-landfall`'s Formula ↔ `landfall-cli`'s Releases

This is the interface between the two new public repos — the only "contract" this feature has in
the OpenAPI/event-schema sense (Principle VII), since there is no HTTP endpoint involved.

## What the Formula promises its callers (`brew install`/`brew upgrade` users)

- `brew tap landfalls-ai/landfall && brew install landfall` installs a `landfall` executable on
  PATH that behaves identically to running `node libs/edge-bridge/bin/landfall.mjs` inside the
  monorepo today (FR-003/FR-011) — same subcommands (`login`, `logout`, `serve`, `join`, `note`,
  `leave`, `install`, `uninstall` from feature 049), same flags, same behavior.
- `brew upgrade landfall` after a new release is published (research.md R3's runbook) resolves to
  that new version — no stale-version trap.
- Installing requires no authentication to GitHub, npm, or Landfall itself — only signing in
  (`landfall login`) is gated, and only once the binary is already installed.

## What `landfall-cli` promises the Formula

- Every tagged release (`vX.Y.Z`) is installable standalone via `npm install` with no other
  monorepo present, no environment variable required to resolve a "home" repo, and no build step
  beyond `npm install` itself (plain ESM, no transpilation).
- `package.json`'s `bin` field names exactly one executable, `landfall`, matching what the Formula
  symlinks (research.md R2).
- Nothing in the tagged tree imports a path outside the repo itself (the invariant `data-model.md`
  calls out as structurally asserted, not just reviewed).

## What is explicitly NOT part of this contract

- No machine-readable formula-update automation (e.g. a bot that bumps the Formula on every
  `landfall-cli` release) — research.md R3's runbook is manual, by spec's explicit acceptance of
  that as the default for this feature.
- No `homebrew-core` submission — this is a custom tap only (`landfalls-ai/homebrew-landfall`),
  not the `Formula/` directory of Homebrew's own default repository.
- No Windows/Scoop, apt/deb, or other package-manager formats — out of scope per the spec.
