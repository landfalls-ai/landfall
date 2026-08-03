# Data Model: Extract Landfall CLI to a Public Repo + Homebrew Tap

No database, no timeline events, no migration — this feature moves files between repositories and
edits a handful of documents/config. "Entities" here are the artifacts this feature creates or
relocates and how they reference each other.

## Entities

| Entity | Lives in | Identified by | References |
|---|---|---|---|
| **CLI source** | `landfalls-ai/landfall-cli` | repo itself | none (zero monorepo coupling — FR-004) |
| **Release** | a git tag on `landfall-cli` (`vX.Y.Z`) | tag name (semver) | the commit it was cut from |
| **Homebrew Formula** | `landfalls-ai/homebrew-landfall`, `Formula/landfall.rb` | formula class name `Landfall` | a specific `landfall-cli` **Release** by URL + sha256 (research.md R3) |
| **core-api's pinned CLI devDependency** | `apps/core-api/package.json` | npm dependency entry `landfall-cli` | a specific `landfall-cli` **Release** tag (research.md R4) — independent of the Formula's pin; the two are bumped separately, on separate schedules |
| **Monorepo pointer docs** | `EDGE_AGENT_INTEGRATION.md`, `README.md`, `demos/CTF-GAME.md` | file path | the `landfall-cli`/`homebrew-landfall` repos by URL |

## Reference integrity rules

- The Formula and core-api's devDependency each pin an **independent** tag of `landfall-cli` —
  there is no requirement they match at any given time (core-api might still be validating v0.1.0
  while the Formula has already moved to v0.2.0). Keeping them independent is deliberate: bumping
  core-api's test pin is a monorepo change with its own PR/review; bumping the Formula is a
  `homebrew-landfall` change with none of core-api's review requirements. Coupling them would force
  one repo's release cadence onto the other for no benefit.
- `libs/edge-bridge` MUST NOT exist in the monorepo once both the Formula and core-api's
  devDependency successfully resolve a real `landfall-cli` release — deleting it earlier leaves
  nothing for either to point at; deleting it later leaves a dead, confusing duplicate.
- Nothing in `landfall-cli` may import, require, or reference a path under the monorepo's `libs/`
  or `apps/` — this is asserted structurally (a test/CI check in `landfall-cli`, not just a code
  review habit), since it's the one invariant this whole feature depends on (FR-004/SC-002/SC-005).
