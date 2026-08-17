// scripts/watch.ts — the detector CLI entrypoint (research.md Decision 2).
//
// This is invoked by an OPERATOR-RUN LOCAL CLAUDE CODE LOOP, never by a
// GitHub Actions workflow and never by an in-process `@Cron` — nothing in
// this repo schedules it. See quickstart.md §5 for the loop invocation.
//
// Loop-friendly by construction (T056):
//   - Missing POSTHOG_READ_API_KEY / POSTHOG_PROJECT_ID -> logs and exits 0
//     (never non-zero), so an unconfigured iteration degrades quietly instead
//     of turning the loop red.
//   - `--dry-run` evaluates + prints every verdict and the rendered issue
//     body for any regression, but files nothing.
//   - Prints one `VERDICT <from>><to> <verdict>` line per transition, plus a
//     `FILED <fingerprint> #<number> <url>` line for anything actually filed
//     — both machine-readable, so the operator's loop can grep/act on them.
//   - A real data-source failure (PostHog non-2xx/timeout/malformed) exits
//     non-zero so the run is visibly red and nothing is filed (contracts/
//     watcher-issue.md §2).
//
// Usage:
//   POSTHOG_READ_API_KEY=... POSTHOG_PROJECT_ID=... \
//     pnpm nx run product-analytics:watch -- --dry-run
import { GhIssueTracker } from '../src/gh-issue-tracker';
import { PostHogFunnelDataSource } from '../src/posthog-source';
import { renderIssueBody } from '../src/issue';
import { loadThresholds } from '../src/thresholds';
import { runWatch } from '../src/watch';

async function main(): Promise<number> {
  const dryRun = process.argv.includes('--dry-run');
  const apiKey = process.env.POSTHOG_READ_API_KEY;
  const projectId = process.env.POSTHOG_PROJECT_ID;

  if (!apiKey || !projectId) {
    console.log(
      '[analytics-watch] POSTHOG_READ_API_KEY / POSTHOG_PROJECT_ID not set — skipping this cycle.',
    );
    return 0;
  }

  // US cloud is the default because that is where the live project actually
  // lives (project 536427 on us.i.posthog.com, confirmed 2026-08-17 against
  // the PostHog UI and the repo's own VITE_POSTHOG_HOST). The old default was
  // eu.i.posthog.com, so an operator running the documented invocation without
  // setting POSTHOG_HOST queried the wrong region with a US project id.
  const host = process.env.POSTHOG_HOST ?? 'https://us.i.posthog.com';
  let thresholds;
  try {
    thresholds = loadThresholds();
  } catch (err) {
    console.error(`[analytics-watch] invalid threshold override: ${(err as Error).message}`);
    return 1;
  }

  const source = new PostHogFunnelDataSource({ host, projectId, apiKey });
  const tracker = new GhIssueTracker({ repo: process.env.GH_REPO });

  try {
    const result = await runWatch({ source, tracker, thresholds, now: new Date(), dryRun });

    for (const v of result.verdicts) {
      console.log(`VERDICT ${v.transition.from}>${v.transition.to} ${v.verdict}`);
      if (dryRun && v.verdict === 'regression') {
        console.log(renderIssueBody(v, thresholds));
      }
    }
    for (const f of result.filed) {
      console.log(`FILED ${f.fingerprint} #${f.number} ${f.url}`);
    }

    return 0;
  } catch (err) {
    console.error(`[analytics-watch] run failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[analytics-watch] unexpected error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
