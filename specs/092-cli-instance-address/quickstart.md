# Quickstart: verifying feature 092

**Feature**: 092-cli-instance-address
**Date**: 2026-08-10

How to verify each slice independently, in the order the plan requires. Each section can
be checked on its own; you do not need the whole feature present to confirm the one below.

---

## Step 1: Infrastructure (must come first)

Caddy obtains its certificate over HTTP-01, which cannot succeed until the hostname
already resolves to the box. This ordering is a dependency, not a preference (research R5).

### 1a. Apply

```bash
cd deploy/aws/envs/dev
terraform plan -target=module.static_site_web -target=module.static_site_docs
```

Confirm the plan shows an ACM certificate revalidation and added CloudFront aliases, then
apply. Then add the `api.` A record and the Caddy site name, and apply those.

> **Warning, from `CLAUDE.md`'s own standing note**: an untargeted `terraform apply` in
> this environment can trigger a local Docker build and ECR push whenever
> `app_source_revision` has drifted. Use `-target`, and read the plan before applying.

### 1b. Verify (all three must pass before touching the CLI)

```bash
dig +short app.landfalls.ai
dig +short api.landfalls.ai
dig +short docs.landfalls.ai

curl -sI https://app.landfalls.ai/  | head -1   # expect 200
curl -sI https://api.landfalls.ai/health/live | head -1   # expect 200
curl -sI https://docs.landfalls.ai/ | head -1   # expect 200
```

Also confirm nothing regressed:

```bash
curl -sI https://dev.landfalls.ai/ | head -1        # still 200 (FR-015)
curl -sI https://api-dev.landfalls.ai/health/live | head -1
curl -sI https://docs-dev.landfalls.ai/ | head -1
```

**Certificates take 5 to 15 minutes to propagate through CloudFront.** A 5xx immediately
after apply is expected; recheck before concluding anything is wrong.

---

## Step 2: The CLI

### 2a. The bug, reproduced against the current release (the "before")

```bash
brew install landfall     # or the already-installed v0.2.0
landfall login
```

Observed today: prints `http://localhost:5173/cli-auth?...`, opens a browser, browser
shows `ERR_CONNECTION_REFUSED`, CLI reports nothing wrong. This is the defect.

### 2b. The fix (the "after")

On a machine with **no** Landfall environment variables set and **no** local stack running:

```bash
env -u LANDFALL_WEB_URL -u LANDFALL_BASE_URL -u LANDFALL_URL landfall login
```

| Check | Expected |
|---|---|
| Printed address | `https://app.landfalls.ai/cli-auth?...`, never a localhost address (SC-001) |
| Browser | Opens a real sign-in page |
| Completion | Terminal confirms signed in, under 3 minutes (SC-002) |
| Follow-up command | Any authenticated command succeeds with no further configuration |

### 2c. Every command agrees (US2)

```bash
landfall instance          # prints the resolved instance AND which level supplied it
```

Then exercise each command that contacts Landfall and confirm all reach the same instance.
`landfall connect aws` is the one to watch: it has never worked for anyone, because it
targeted `api.landfalls.ai` before that host existed.

### 2d. Nomination, persistence, reversibility (US3)

```bash
landfall instance set https://landfall.example.internal
landfall instance                     # reflects the nomination
# open a NEW terminal, confirm it still applies (FR-005)
landfall instance reset               # back to the default (FR-006)
```

Confirm local development still works exactly as before, at highest precedence:

```bash
LANDFALL_WEB_URL=http://localhost:5173 LANDFALL_BASE_URL=http://localhost:3001 landfall login
```

### 2e. Failure is actionable (US4)

```bash
landfall login --url https://not-a-real-landfall.invalid
```

| Check | Expected |
|---|---|
| Browser | **Not** opened |
| Message | Names the address tried, why it failed, and a command to fix it |
| Exit code | `2` |

And the exact case the operator hit:

```bash
LANDFALL_WEB_URL=http://localhost:5173 landfall login   # with nothing listening
```

Must name it as a local-development address and point at `--url`, rather than opening a
browser onto a dead port.

### 2f. Tests

```bash
npm test    # in the landfall-cli repo
```

Includes the structural guard: no file outside `src/instance.mjs` may carry a hardcoded
Landfall or localhost default (contract §7).

---

## Step 3: Docs

```bash
pnpm nx build docs
```

| Check | Expected |
|---|---|
| Version reference | Matches what the tap actually ships; the current `#v0.1.1` line is stale against `v0.2.0` (SC-007) |
| Nomination documented | The guide states how to point the CLI at a non-default instance (FR-012) |
| Canonical | Moves onto `docs.landfalls.ai` now that it resolves (research R8) |

Then follow the published guide verbatim on a clean machine. No command may fail.

---

## Step 4: Release (operator-gated, last)

Follow `RELEASING.md` in the CLI repo exactly; it is the whole process, not a summary.
Tag, compute the tarball checksum, bump the formula's `url` and `sha256`, push, then:

```bash
brew update && brew upgrade landfall
landfall --version      # matches the new tag
```

**This step is what makes the fix real for customers (FR-013).** A merged, unreleased fix
satisfies nothing: every customer still installs the broken version.

---

## Definition of Done

- [ ] All three new hostnames resolve and serve; all three existing ones still do
- [ ] A clean machine goes install → signed in with zero configuration (SC-001, SC-002)
- [ ] Every address the shipped CLI can print or contact resolves (SC-003: 100%, was 50%)
- [ ] Exactly one notion of "where Landfall is", enforced by test (SC-004: 1, was 4)
- [ ] Unreachable instances fail with address, reason and fix; never a bare browser error (SC-005)
- [ ] A nominated instance works, persists, and can be reset (SC-006)
- [ ] The published guide runs clean end to end with no version mismatch (SC-007)
- [ ] The release is cut and `brew upgrade` delivers it (FR-013)
