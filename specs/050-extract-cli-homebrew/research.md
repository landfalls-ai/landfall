# Research: Extract Landfall CLI to a Public Repo + Homebrew Tap

## R1. History extraction vs. clean copy

**Investigated on the implementation machine, corrected during implementation (T002)**: an initial
`git subtree --help` probe returned an error and was read as "not available" during planning —
that was a false negative (`--help` needs a subcommand; the plain `git subtree` invocation shows
its usage and the command works fine). `git-filter-repo` genuinely is not installed, but wasn't
needed:

**Decision (as executed)**: `git subtree split --prefix=libs/edge-bridge -b landfall-cli-export`
ran cleanly (~10s, 450 commits scanned) and produced a 10-commit distilled history covering
exactly `libs/edge-bridge`'s real evolution — features 012, 021, 022, 024, 025, 043, PR #257, and
049 — with a clean tree at HEAD (`README.md`, `bin/`, `package.json`, `project.json`, `src/`,
`test/`, already rooted correctly with no path prefix to strip). This is pushed to `landfall-cli`
as its initial history instead of the clean-copy fallback the spec accepted as acceptable — real
history turned out to be free once the tool was actually invoked correctly.

**Alternatives considered**: a clean copy without history remains documented as the fallback this
spec accepts, but wasn't needed in practice.

## R2. Homebrew Formula shape

Homebrew's own documented pattern for a Node-based CLI (`Language::Node.std_npm_install_args`) is
the reference here — no compiled binary, so the Formula runs `npm install` against the release
tarball and symlinks the resulting `bin/` entry:

```ruby
class Landfall < Formula
  desc "Join a Landfall war room from your terminal"
  homepage "https://github.com/landfalls-ai/landfall-cli"
  url "https://github.com/landfalls-ai/landfall-cli/archive/refs/tags/v0.1.0.tar.gz"
  sha256 "<computed per release — see R3>"
  license "UNLICENSED" # or whatever landfall-cli's LICENSE ends up being — a decision for that repo, not this plan
  depends_on "node"

  def install
    system "npm", "install", *Language::Node.std_npm_install_args(libexec)
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match "landfall", shell_output("#{bin}/landfall --help", 1)
  end
end
```

**Decision**: `Formula/landfall.rb` (Homebrew's modern convention — a `Formula/` subdirectory,
not a root-level file; `brew tap-new` scaffolds exactly this layout). GitHub already generates a
tarball for any tag at `archive/refs/tags/vX.Y.Z.tar.gz` — no separate build/release-artifact step
is needed since there's no compile stage.

**Alternatives considered**: distributing a pre-built npm-bundled tarball as a GitHub Release
asset instead of relying on GitHub's auto-generated source tarball — rejected as unnecessary
complexity; `npm install` at Formula-install time is standard and sufficient for a small,
dependency-light CLI (one runtime dependency: `socket.io-client`).

## R3. Release runbook (manual, per spec Assumptions)

**Decision** — documented as `landfall-cli/RELEASING.md`:

1. Merge the change into `landfall-cli`'s default branch.
2. `git tag vX.Y.Z && git push origin vX.Y.Z` (semantic version).
3. Compute the checksum of GitHub's auto-generated tarball:
   `curl -sL https://github.com/landfalls-ai/landfall-cli/archive/refs/tags/vX.Y.Z.tar.gz | shasum -a 256`.
4. In `homebrew-landfall`, bump `Formula/landfall.rb`'s `url` (new tag) and `sha256` (step 3's
   output), commit, push.
5. `brew upgrade landfall` (or a fresh `brew install`) on any machine now resolves the new version.

No GitHub Actions release pipeline is built in this feature (spec's explicit out-of-scope) —
steps 2-4 are a human, `gh`-CLI-friendly runbook (this operator's `gh` is already authenticated,
matching the existing pattern from feature 038's "operator's own already-authenticated `gh` CLI,"
no new credential provisioned anywhere).

## R4. The `apps/core-api` coupling this feature must not silently break

**Investigated**: a repo-wide search for `edge-bridge` outside `libs/edge-bridge/` itself surfaced
one real, load-bearing coupling (everything else was either historical `specs/*` documents — an
append-only record, out of scope per plan.md's Technical Context — or a doc-comment mention):

`apps/core-api/test/integration/edge-live-investigation.integration-spec.ts` is feature 021's own
regression **gate** — it spawns two real `landfall serve` processes against two app replicas to
prove cross-instance realtime fan-out and the magic-link security contract, using
`resolve(REPO_ROOT, 'libs', 'edge-bridge', 'bin', 'landfall.mjs')` as the binary path. Deleting
`libs/edge-bridge` would silently break this test — exactly the "hidden coupling…discovered only
once the code is tried outside the monorepo" case the spec's Edge Cases named as a defect to fix,
not defer (FR-004).

**Decision**: add `landfall-cli` to `apps/core-api/package.json` as a **git-pinned npm
devDependency** — `"landfall-cli": "github:landfalls-ai/landfall-cli#v0.1.0"` — and change the
test's `LANDFALL_BIN` constant to resolve the binary from `node_modules/landfall-cli/bin/landfall.mjs`
instead of a monorepo-relative path. `npm`/`pnpm` both support installing directly from a public
GitHub tag with no registry publish required, so this needs no new account, no npm-registry
package name reservation, and no CI credential — just a public repo, which this feature already
creates. Bumping that pinned tag becomes one more (documented) step whenever `core-api` needs to
pick up a CLI change, alongside the Formula bump in R3.

**Why this is the right fix, not a workaround**: this test's job is proving the CLI Landfall
*ships* actually works against a real core-api. Testing the exact same public artifact customers
install (rather than an internal copy that could silently diverge from it) is a strictly better
regression gate than what existed before.

**Alternatives considered**: (a) delete the test — rejected, it is 021's only end-to-end proof of
cross-replica fan-out and the magic-link contract, both real regression risks; (b) vendor a copy
of the CLI into core-api's test fixtures — rejected, reintroduces exactly the two-copies-drifting
problem this whole feature exists to avoid, just at smaller scale; (c) publish to the public npm
registry and depend on that instead of a GitHub tag — not rejected outright, just unnecessary for
this one internal test consumer; recorded as a natural future step if `landfall-cli` ever needs
`npm install -g landfall-cli` distribution alongside Homebrew (spec's Assumptions already gate
Homebrew as the target; npm-registry publish is out of scope for this feature specifically).

## R5. What stays in the monorepo, and what doesn't

Confirmed by a full-repo search (excluding an unrelated, pre-existing worktree checkout under
`.claude/worktrees/`): only three **currently-active** documentation files reference the CLI by
its old path outside `libs/edge-bridge` itself — `EDGE_AGENT_INTEGRATION.md`, root `README.md`
(one line in an architecture inventory list), and `demos/CTF-GAME.md` (a manual `claude mcp add`
snippet). `libs/auth/src/index.ts` has a doc-comment mention only (no actual import) and needs no
code change. Every other hit is a historical `specs/NNN-*/` artifact, which this repo's own
convention treats as an append-only record of what was true when that feature merged — these are
**not** rewritten, matching how `CLAUDE.md`'s already-shipped "Prior plan" entries are never
retroactively edited either.
