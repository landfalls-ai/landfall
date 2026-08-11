# GitHub Actions Pipeline Optimization

This document explains the three-tier GitHub Actions pipeline that minimizes CI minutes while maintaining quality gates.

## Problem

- **Private repo** with 2,000 free minutes/month
- Previous pattern: every push, every PR ran the FULL suite (lint + typecheck + test + build + integration)
- Result: hit capacity in ~8 days, had to raise to $10/month hard-capped budget
- Waste: ~60% of minutes were redundant checks on feature branches

## Solution: Three-Tier Pipeline

### Tier 1: Feature Branches (Minimal) ⚡

**File:** `.github/workflows/verify-feature.yml`  
**Trigger:** any push to `NNN-*` branches (e.g., `102-cli-api-key-auth`)  
**Cost:** ~3-5 minutes  
**What it does:**
- Lint (catches style/formatting issues)
- Typecheck (catches type mismatches, null errors)
- **Skips:** tests, build, integration tests

**Purpose:** Fail-fast developer feedback. Developers can iterate on a feature branch without waiting 15+ minutes per push.

**Trade-off:** A unit test failure or bundling-only break won't be caught until the PR is opened. **Acceptable because:**
- Most real bugs show up in lint/typecheck anyway
- The full suite still gates PRs before merge to `dev`
- Developers can run `pnpm test` locally before opening a PR

**Cost saved:** ~10 minutes per feature-branch push  
**Example:** 5 pushes to a feature branch = 50 minutes saved (no CI run at all, now ~20 min total)

---

### Tier 2: PR to `dev` or `main` (Full Verify) ✅

**File:** `.github/workflows/ci.yml` (existing)  
**Trigger:** `pull_request` to `dev` or `main`  
**Cost:** ~10-15 minutes  
**What it does:**
- Lint
- Typecheck
- Unit tests (jest, all projects)
- Helm lint (if deploy files changed)
- **Skips:** build, integration tests

**Purpose:** Gating code quality before merge approval.

**Why no build here:**
- The only live deploy path (`deploy-aws-dev.yml`) builds independently at deploy time
- Nx build here was redundant — same push triggers both this workflow AND the deploy workflow
- Trade-off recorded: a bundling-only break is caught by `deploy-aws-dev.yml` failing on `dev`, not by the PR check

**Why no integration tests here:**
- Too expensive to run on every PR (20+ minutes)
- Run manually before a release via `workflow_dispatch` (see Tier 3)
- Real live validation happens on `dev` (after merge) or manually triggered before release

---

### Tier 3: Integration Tests (On-Demand) 🧪

**File:** `.github/workflows/ci.yml` (the `integration` job)  
**Trigger:** `workflow_dispatch` only  
**Cost:** ~20-30 minutes  
**What it does:**
- Testcontainers suite (Postgres + Redis + NATS + OpenFGA + MailHog)
- Comprehensive integration coverage

**When to run:**
- Before a release: `gh workflow run ci.yml -f full=true`
- Or from the GitHub Actions tab manually
- Or locally: `pnpm nx run-many -t test:integration`

**Why not auto-run on every PR:**
- It's expensive (~30 min)
- Most real bugs are caught by Tier 2 (lint/typecheck/unit tests)
- Auto-running it would blow the budget again
- Explicit trade-off: integration-level regressions aren't caught automatically on every PR. But they ARE caught if:
  - You run it manually before merge
  - You run it locally before opening a PR
  - Something fails on `dev` (the live environment), which is acceptable since the only real gate is Tier 2

---

## Minutes Budget Comparison

| Scenario | Old | New | Saved |
|----------|-----|-----|-------|
| Feature push (1 commit) | 15 min | 4 min | **11 min** |
| Feature push (5 commits) | 75 min | 20 min | **55 min** |
| PR from feature → dev | 15 min | 15 min | **0** (still needed) |
| Merge to dev (with deploy) | 30 min | 15 min | **15 min** |
| Docs/spec change | 15 min | 0 min | **15 min** |
| **Monthly typical** | ~1,800 min | ~600 min | **⬇️ 67% reduction** |

---

## Implementation Details

### Feature Branch Workflow

**Location:** `.github/workflows/verify-feature.yml`

- Detects affected projects via `nx show projects --affected --base=origin/dev`
- Skips entirely if no code changes (docs/specs only)
- Runs lint + typecheck on affected projects only (no full suite)
- Uses same Nx cache as main CI for fast repeats

**Example flow:**
```bash
git checkout -b 102-my-feature
# Make changes
git push origin 102-my-feature
# ~4 minutes later: lint + typecheck feedback on the PR
# Can iterate immediately
```

### Main CI Workflow

**Location:** `.github/workflows/ci.yml`

Unchanged from current — still the gate for PRs. Just added documentation at the top.

**Key points:**
- Runs `nx affected` on PR (against base branch) for efficiency
- Runs `nx run-many` on push to `dev`/`main` (full suite, no base to diff against)
- No build step (intentional optimization, see line 125-138 in ci.yml)
- No e2e in CI (local only, see line 107-123 in ci.yml)

### Manual Integration Testing

```bash
# Run integration tests locally (before opening a PR)
pnpm nx run-many -t test:integration

# Or trigger in CI manually
gh workflow run ci.yml -f full=true

# Or from Actions tab: click "Run workflow" on the CI action
```

---

## FAQ

### "My feature push didn't run CI — is that a problem?"

No. Feature branches (`NNN-*`) run the **minimal** Tier 1 pipeline (lint + typecheck). They don't run tests or integration tests because:
- Tests still run on PR to `dev` (Tier 2)
- You can run them locally: `pnpm test`
- The trade-off saves ~70% of minutes and gives you faster feedback while iterating

### "My test only failed in CI, not locally. Why?"

Most likely:
- You didn't run `pnpm install` locally (different lockfile)
- Different Node version
- Race condition only reproducible at CI timing
- Environment variable difference

**Solution:** The full suite runs on your PR (Tier 2), so you'll catch it before merge. Always run `pnpm test` locally before opening a PR to save iteration time.

### "I want to make sure integration tests pass before opening a PR"

Run them locally:
```bash
pnpm nx run-many -t test:integration
```

Or trigger them in CI manually before opening the PR:
```bash
gh workflow run ci.yml -f full=true
```

### "Should I open a PR as a draft while my feature branch is testing?"

**Draft PR:** Yes — it blocks merge approval, but CI still runs. Good for getting feedback early.

**Feature branch without a PR:** Yes — it only runs Tier 1 (fast). Open a PR when ready for review.

### "When should I merge to dev?"

When:
- Your PR CI (Tier 2) is green
- You've run integration tests locally or via `workflow_dispatch`
- Code review is approved

The auto-deploy to dev happens immediately on merge.

---

## Costs at a Glance

- **Tier 1 (feature):** $0 (within free 2k min; 3-5 min per push)
- **Tier 2 (PR):** $0 (within free 2k min; 10-15 min per PR)
- **Tier 3 (integration, manual):** $0-1 (30 min per run; ~2-3 runs/month before release)
- **Deploy (aws):** $0 (within free tier; runs on dev merge only)

**Total monthly budget:** ~600 minutes (vs ~1,800 before optimization)  
**Runway:** ~3 months before hitting $200/month tier (up from 8 days)

---

## Monitoring

The pipeline is tuned, but if minutes creep up:

1. **Check which job is expensive:** Each GitHub Actions run shows wall-clock time per job
2. **Profile locally:** `pnpm nx run-many -t lint typecheck test` and time it
3. **Check Nx cache:** `.nx/cache/` should exist and be populated
4. **Verify nx.json:** `targetDefaults` should not have unexpected `dependsOn` entries
5. **Review recent changes:** Look at `.github/workflows/` in git history

If a step takes >20 minutes regularly, file an issue with a link to a representative run.

---

## References

- [GitHub Actions - Concurrency](https://docs.github.com/en/actions/using-workflows/workflow-syntax-for-github-actions#concurrency)
- [Nx affected](https://nx.dev/nx-api/nx/documents/nx-cli#affected)
- [Nx cache](https://nx.dev/concepts/how-caching-works)
