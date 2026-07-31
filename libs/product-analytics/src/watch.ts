// watch.ts — runWatch(deps): the orchestration (contracts/watcher-issue.md).
// Fully injectable (now/ports/thresholds/logger) so the entire path — fetch,
// detect, suppress duplicates, file — is unit-testable with fixture-backed
// fakes and NO network access (watch.spec.ts). This function has NO knowledge
// of PostHog or `gh` specifically; those live behind FunnelDataSource /
// IssueTracker (ports.ts).
import { detectAll, type DetectResult } from './detect';
import { bodyMatchesFingerprint } from './fingerprint';
import { GOLDEN_PATH_FUNNEL_ID, GOLDEN_PATH_TRANSITIONS } from './funnels';
import { ISSUE_LABELS, renderIssueBody, renderIssueTitle } from './issue';
import type { FunnelDataSource, IssueTracker } from './ports';
import type { Thresholds } from './thresholds';
import { computeWindows } from './windows';

export interface Logger {
  log(message: string): void;
}

export interface RunWatchDeps {
  source: FunnelDataSource;
  tracker: IssueTracker;
  thresholds: Thresholds;
  /** Injected "now" — never read from the wall clock internally (SC-007 determinism). */
  now: Date;
  logger?: Logger;
  /** Evaluate + log + render, but file nothing. */
  dryRun?: boolean;
}

export interface FiledIssue {
  fingerprint: string;
  number: number;
  url: string;
}

export interface RunWatchResult {
  verdicts: DetectResult[];
  filed: FiledIssue[];
}

/**
 * Runs one full watch cycle: compute windows -> fetch counts -> detect ->
 * suppress duplicates (open issue, or a matching closed issue still within
 * cooldown) -> file. Every verdict is logged, including `insufficient-data`
 * and `volume-anomaly` (research.md: "most or every transition will
 * legitimately report insufficient-data for a long time — that is the
 * feature working, not failing").
 */
export async function runWatch(deps: RunWatchDeps): Promise<RunWatchResult> {
  const logger = deps.logger ?? console;
  const { source, tracker, thresholds, now, dryRun } = deps;

  const windows = computeWindows(now, thresholds);
  const counts = await source.fetchStepCounts({
    funnelId: GOLDEN_PATH_FUNNEL_ID,
    transitions: [...GOLDEN_PATH_TRANSITIONS],
    windows: [windows.W1, windows.W2, windows.BASELINE],
    conversionWindowHours: thresholds.conversionWindowHours,
  });

  const verdicts = detectAll(counts, thresholds);
  for (const v of verdicts) {
    logger.log(`[analytics-watch] ${v.transition.from}>${v.transition.to}: ${v.verdict}`);
  }

  const regressions = verdicts.filter((v) => v.verdict === 'regression');
  const filed: FiledIssue[] = [];

  if (regressions.length === 0) {
    return { verdicts, filed };
  }

  const [openIssues, closedIssues] = await Promise.all([
    tracker.listAutomated('open'),
    tracker.listAutomated('closed'),
  ]);
  const cooldownMs = thresholds.reFileCooldownDays * 24 * 60 * 60 * 1000;

  for (const result of regressions) {
    const fp = result.fingerprint;

    const openMatch = openIssues.find((i) => bodyMatchesFingerprint(i.body, fp));
    if (openMatch) {
      logger.log(`[analytics-watch] skip ${fp}: open issue #${openMatch.number} already tracks it (FR-009)`);
      continue;
    }

    const closedMatch = closedIssues.find((i) => bodyMatchesFingerprint(i.body, fp));
    if (closedMatch?.closedAt) {
      const closedAtMs = new Date(closedMatch.closedAt).getTime();
      const withinCooldown = Number.isFinite(closedAtMs) && now.getTime() - closedAtMs < cooldownMs;
      if (withinCooldown) {
        logger.log(
          `[analytics-watch] skip ${fp}: closed issue #${closedMatch.number} is within the ${thresholds.reFileCooldownDays}-day cooldown`,
        );
        continue;
      }
    }

    const title = renderIssueTitle(result);
    const body = renderIssueBody(result, thresholds);

    if (dryRun) {
      logger.log(`[analytics-watch] DRY RUN — would file: ${title}`);
      logger.log(body);
      continue;
    }

    const created = await tracker.create({ title, body, labels: [...ISSUE_LABELS] });
    filed.push({ fingerprint: fp, number: created.number, url: created.url });
    logger.log(`[analytics-watch] filed #${created.number} (${created.url}): ${title}`);
  }

  return { verdicts, filed };
}
