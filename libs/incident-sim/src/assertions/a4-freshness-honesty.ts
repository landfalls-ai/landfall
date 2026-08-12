// a4-freshness-honesty.ts — FR-011: no widget rendered without an active
// live-refresh subscription may present a badge claiming live data. The badge
// itself is rendered client-side (`WidgetCard.tsx`'s `statusBadge()`, `:30`) —
// this assertion works at the layer it CAN observe (the timeline), and asserts
// the exact STRUCTURAL precondition that causes the bug: a widget event with
// `status:'rendered'` and no `moduleId` is exactly the shape `useLiveWidgets`'s
// live-refresh gate (`.filter((w) => w.moduleId)`) excludes, so any such widget
// is, by construction, incapable of being genuinely live — whatever badge the
// frontend puts on it is lying if it says so. This assertion cannot execute
// React and does not claim to; it verifies the data-level precondition the
// frontend bug depends on, which is what's actually fixable/testable from a
// backend harness. Proven RED against incident #27's actual shape: both
// `w-status`/`w-remediation` widgets are `status:'rendered'` with no `moduleId`.
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence, payloadOf } from './timeline-helpers';

export function assertFreshnessHonesty(run: HarnessRun): PitfallAssertion {
  const widgetEvents = eventsOfType(run.events, 'agent.widget.executed');

  for (const w of widgetEvents) {
    const wp = payloadOf(w);
    if (wp.status === 'rendered' && !wp.moduleId) {
      return {
        id: 'A4',
        verdict: 'fail',
        evidence: evidence({ seq: w.seq }),
        shortfall: `agent.widget.executed (seq ${w.seq}, widgetId ${String(wp.widgetId)}) is status:'rendered' with no moduleId — structurally invisible to the live-refresh gate, so a "live" badge on it is definitionally false`,
      };
    }
  }

  const lastWidget = widgetEvents.at(-1);
  return {
    id: 'A4',
    verdict: 'pass',
    evidence: lastWidget
      ? evidence({ seq: lastWidget.seq })
      : evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
    shortfall: null,
  };
}
