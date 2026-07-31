// issue.ts — renderIssueTitle / renderIssueBody: the deterministic issue
// template (FR-015, contracts/watcher-issue.md §5). NO MODEL CALL ANYWHERE
// (FR-014) — every number comes straight from the `DetectResult`, and the
// "suggested next step" is a fixed, human-written hint keyed by which
// transition regressed, not generated. Two renders of the same `DetectResult`
// are byte-identical (issue.spec.ts).
import type { DetectResult } from './detect';
import { fingerprint, renderMarker } from './fingerprint';
import type { Thresholds } from './thresholds';

/** Filed issues carry ONLY these two labels — deliberately NOT the entry
 * label this repo's autonomous build pipeline consumes (research.md Decision
 * 9), so a statistical artifact can never trigger an unattended build. */
export const ANALYTICS_REGRESSION_LABEL = 'analytics-regression';
export const AUTOMATED_LABEL = 'automated';
export const ISSUE_LABELS = [ANALYTICS_REGRESSION_LABEL, AUTOMATED_LABEL] as const;

/** One fixed, human-written hint per golden-path transition
 * (contracts/watcher-issue.md §5 — "rule-derived from which transition
 * regressed, not generated"). Keyed by `${from}>${to}`. */
const NEXT_STEP_HINTS: Record<string, string> = {
  'landing.viewed>landing.cta_clicked':
    'Visitors are reaching the landing page but not clicking through. Check, in order: recent ' +
    'copy/design changes to the hero and CTA buttons, whether the CTA is still visible above the ' +
    'fold, and whether a build shipped without VITE_POSTHOG_KEY or with a broken APP_URL.',
  'landing.cta_clicked>signup.completed':
    'Someone landed on the app from a landing-page CTA and did not finish signing up. Check, in ' +
    'order: the signup route reached by the CTA, recent changes to the registration form or its ' +
    'validation, and any auth/session errors in that period.',
  'signup.completed>org.created':
    'People are registering but not creating an organization. Check, in order: the post-signup ' +
    'redirect target, the create-organization form/validation, and any errors from the ' +
    'organization-creation endpoint in that period.',
  'org.created>onboarding.completed':
    'Organizations are being created but onboarding is not finishing. Check, in order: recent ' +
    'changes to the onboarding wizard steps, the first-run guided demo gate (feature 036), and ' +
    'whether a step is silently failing to advance.',
  'onboarding.completed>incident.created':
    'Onboarding is finishing but no incident is being created afterward. Check, in order: whether ' +
    'the workspace/dashboard entry point is reachable, recent changes to incident creation, and ' +
    'whether the org dashboard is surfacing a clear "start" affordance.',
  'incident.created>agent_action.approved':
    'Incidents are being created but no agent-proposed action is being approved. Check, in order: ' +
    'whether the diagnosis agent is starting and proposing anything at all, recent changes to the ' +
    'approval UI, and whether approvals are erroring silently.',
};

function suggestedNextStep(result: DetectResult): string {
  const key = `${result.transition.from}>${result.transition.to}`;
  return (
    NEXT_STEP_HINTS[key] ??
    'Investigate this step transition directly in the golden-path funnel — no specific hint is ' +
      'on file for it yet.'
  );
}

function pct(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

function pp(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)} pp`;
}

/** `Funnel regression: {from} → {to} (−{relativeDropPct}%)` (contracts/watcher-issue.md §5). */
export function renderIssueTitle(result: DetectResult): string {
  return `Funnel regression: ${result.transition.from} → ${result.transition.to} (-${pct(result.relativeDrop, 1)})`;
}

/** The full deterministic issue body — every number a human might want to
 * check is inline (FR-015): both windows, the baseline, the magnitude, z, and
 * every threshold applied. */
export function renderIssueBody(result: DetectResult, thresholds: Thresholds): string {
  const fp = fingerprint(result.transition);
  const marker = renderMarker(fp);

  const rows = result.perWindow
    .map((w) => {
      const rangeLabel = w.label === 'W1' ? 'W1 (most recent 7d)' : 'W2 (prior 7d)';
      return `| ${rangeLabel} | ${w.entries.toLocaleString()} | ${w.conversions.toLocaleString()} | **${pct(w.rate, 2)}** |`;
    })
    .join('\n');

  return `${marker}

**Automated detection — no human noticed this first.** Filed by the 038 funnel watcher.
This issue proposes only; nothing has been changed.

## What regressed

Funnel \`${result.transition.funnelId}\`, step transition **\`${result.transition.from}\` → \`${result.transition.to}\`**.

| Window | Entries | Conversions | Rate |
|---|---|---|---|
${rows}
| Baseline (${thresholds.baselineDays}d) | ${result.baseline.entries.toLocaleString()} | ${result.baseline.conversions.toLocaleString()} | **${pct(result.baseline.rate, 2)}** |

- Relative drop: **-${pct(result.relativeDrop, 1)}** (threshold: >= ${pct(1 - thresholds.relativeDropMax, 0)})
- Absolute drop: **-${pp(result.absoluteDrop, 1)}** (threshold: >= ${pp(thresholds.absoluteDropMin, 1)})
- Significance: z = **${result.z.toFixed(2)}** (threshold: >= ${thresholds.minZ}, p < 0.01)
- Sustained across **${thresholds.sustainedWindows}** consecutive non-overlapping ${thresholds.windowDays}-day windows.

## Why this is not noise

- Both windows independently passed every gate.
- The volume-anomaly guard (upstream entries >= ${pct(thresholds.volumeAnomalyFloor, 0)} of the baseline's per-${thresholds.windowDays}-day rate) did not trip, so this is a conversion change, not a traffic change.
- The baseline window does not overlap either evaluation window.

## Suggested next step

${suggestedNextStep(result)}

## How to verify

Re-run the check: \`pnpm nx run product-analytics:watch -- --dry-run\`
Or open the \`${result.transition.funnelId}\` funnel in PostHog and set the date range to the windows above.

<sub>Thresholds: rel >= ${pct(1 - thresholds.relativeDropMax, 0)} · abs >= ${pp(thresholds.absoluteDropMin, 1)} · z >= ${thresholds.minZ} ·
min ${thresholds.minWindowEntries} entries/window ·
min ${thresholds.minBaselineEntries} baseline entries · ${thresholds.sustainedWindows} sustained windows · ${thresholds.conversionWindowHours}h conversion window.
Detection is deterministic — same data in, same issue out.</sub>
`;
}
