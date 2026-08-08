# Quickstart: Agent-Led Onboarding Endpoint

How to run, verify, and eventually enable this feature. Written to be followed in order.

---

## 1. Prerequisites

The standard local loop is enough — nothing here needs Postgres, Redis, or any container:

```bash
pnpm install
pnpm nx serve core-api
```

The route reads no database. If `core-api` boots, the endpoint works.

---

## 2. Turn it on locally

It ships **default-OFF** (FR-034). With the flag unset, the routes do not exist:

```bash
curl -i localhost:3001/onboard          # 404 — no handler registered
```

Enable it:

```bash
ONBOARDING_KIT_ENABLED=true pnpm nx serve core-api
```

---

## 3. Verify the public surface

```bash
# The bootstrap procedure (markdown by default)
curl -s localhost:3001/onboard

# The same URL from a browser's perspective
curl -s -H 'Accept: text/html' localhost:3001/onboard | head -5

# The manifest
curl -s localhost:3001/onboard.json | jq .

# A harness artifact
curl -s localhost:3001/onboard/skill/claude-code
```

**Byte-identity (FR-004 / SC-005)** — two callers that differ in every way GitHub would let them
differ must get identical bytes:

```bash
a=$(curl -s -H 'X-Forwarded-For: 10.0.0.1' -H 'User-Agent: one' localhost:3001/onboard)
b=$(curl -s -H 'X-Forwarded-For: 10.0.0.2' -H 'User-Agent: two' localhost:3001/onboard)
[ "$a" = "$b" ] && echo "identical" || echo "VARIES — bug"
```

**Length (SC-005)**:

```bash
curl -s localhost:3001/onboard | wc -l    # must be < 100
```

**No shell-pipe install (FR-011)**:

```bash
curl -s localhost:3001/onboard | grep -E 'curl.*\|\s*(sh|bash)' && echo "FOUND — bug" || echo "clean"
```

---

## 4. Verify the isolation claim

SC-009 says the route reads no tenant data. That is asserted structurally rather than observed,
because "I didn't see a query" is not evidence:

```bash
pnpm exec jest --config apps/core-api/jest.config.ts -t "onboarding-kit isolation"
```

The spec walks the module's transitive imports and fails if a Prisma client, `withTenant`, or a
tenant-context import is reachable from it. If someone later adds one, this goes red before it
reaches review.

---

## 5. Verify the CLI half

In `landfalls-ai/landfall-cli`, on the matching branch:

```bash
node --test 'test/**/*.test.mjs'
```

Two things matter more than the new tests passing:

1. **The existing `install`/`uninstall` tests must pass unmodified.** That is the check that
   extracting `inspect()` stayed a refactor and did not change behavior (research.md D2). If you
   found yourself editing them, the extraction went wrong.
2. **`--status` must make no writes.** The unit tests inject fakes for every filesystem and network
   effect and assert zero write calls across every state combination.

Against a running API:

```bash
LANDFALL_BASE_URL=http://localhost:3001 landfall onboard --status | jq .
```

Signed out, this should emit `"signedIn": false`, `"organizations": []`, `"next": "login"` — and
make **no** network call at all.

---

## 6. Walk the real journey (SC-001 / SC-002)

The only way to know the feature works is to be the person. On a machine with **no** `landfall`
binary, tell a coding agent:

> Take this URL and onboard me to Landfall — http://localhost:3001/onboard

Watch for, in order: version check → install → `--status` → `login` (browser opens) →
`create-org` (browser opens) → `install` → `next: null`.

Score it honestly against the success criteria:

- **Under 5 minutes** wall clock (SC-001).
- **One instruction, at most two browser interactions, zero pasted commands** (SC-002).
- **Zero credentials in the transcript** (SC-003) — scan it afterwards; don't assume.

Then run it **again unmodified**. Second run must change nothing and report every step already
satisfied (SC-004). This is the run that catches the bugs the first one hides.

---

## 7. Before enabling anywhere — the release gate

> **This is a hard prerequisite, not a checklist item.** Implementation may proceed in parallel;
> enablement may not (FR-035).

`landfall-cli`'s newest tag is **`v0.1.1`** while its `package.json` is **`0.2.0`**. `brew install
landfall` therefore delivers a build without `landfall hooks` — and, once this ships, without
`landfall onboard`. Enabling the endpoint in that state publishes instructions that install a CLI
which cannot follow them.

**The release is `v0.3.0`** (operator decision, 2026-08-08). One release carries this feature and
clears the existing lag — the unreleased `hooks` work sitting at `0.2.0` rides along rather than
getting a tag of its own, so **there is no separate `v0.2.0`**.

**Do not cut it before `landfall onboard` exists.** A `v0.3.0` tagged early would fail its own
`minCliVersion` contract: an agent would be told to upgrade to a version still missing the
subcommand it was upgrading for.

In order, once Phases 1–6 are done:

1. Cut `v0.3.0` following `RELEASING.md` in full — it is the whole process, not a summary. Bump
   `package.json` to `0.3.0`, tag, push.
2. Update `homebrew-landfall`'s formula `url` + `sha256` to that tag.
3. Verify from a clean environment: `brew update && brew install landfall && landfall onboard --status`.
4. Confirm the installed version is ≥ `minCliVersion` (`0.3.0`) in `libs/onboarding-kit/src/manifest.ts`.
5. Only then set `ONBOARDING_KIT_ENABLED=true` in `dev`.

Step 4 is also enforced at runtime — an older CLI resolves `next` to `upgrade-cli` rather than
failing obscurely — but that is a safety net, not a substitute for the release.

---

## 8. Emergency stop

`ONBOARDING_KIT_ENABLED=false` and redeploy. The controller stops being registered and every route
returns to 404. There is no cached state to purge and nothing persisted to unwind.

---

## 9. Deferred, and deliberately so

- **The `landfalls.ai/onboard` Caddy route** (`deploy/aws`). The feature is fully functional on the
  raw API host; the pretty address is polish, sequenced last so it blocks nothing.
- **Surfacing the URL in the marketing site and the demo wizard.** That is the spec's slice 4 and
  is not part of this plan's P1–P3.
- **The two-repo drift check** (research.md D7) lands with the P3 artifacts, since there is nothing
  to drift until they exist.
