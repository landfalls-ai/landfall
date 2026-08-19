// checks/dashboard.ts — User Story 2 (feature 119): read the incident's
// agent.widget.* timeline events (NOT `GET .../dashboard`, which only reflects
// manually-built dashboard versions and 404s for an agent-only incident —
// research.md R2a), and verify a second investigation pass produces new ones.
import { api } from '../bootstrap';
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

const LIVE_UPDATE_TIMEOUT_MS = 2 * 60_000; // FR-007
const POLL_INTERVAL_MS = 3_000;

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

function widgetExecutedEvents(timeline: TimelineEvent[]): TimelineEvent[] {
  return timeline.filter((e) => e.type === 'agent.widget.executed' || e.type === 'agent.widget.rendered');
}

/** T023: verify the incident's widgets match the scenario's expected kinds. */
export async function runDashboardWidgetsCheck(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  expectedWidgetKinds: string[] | undefined,
): Promise<Check> {
  const start = Date.now();
  const timeline = await getTimeline(accessToken, orgSlug, incidentId);
  const widgets = widgetExecutedEvents(timeline);

  if (widgets.length === 0) {
    return makeCheck({
      id: 'dashboard-widgets-match-scenario',
      verdict: 'fail',
      evidence: {},
      shortfall: 'no agent.widget.executed/rendered events found on the timeline',
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  // FR-006: widget KINDS must be present, not merely a non-zero count.
  const kinds = new Set(widgets.map((w) => String(w.payload?.type ?? '')).filter(Boolean));
  const expected = expectedWidgetKinds ?? [];
  const missing = expected.filter((k) => !kinds.has(k));

  // FR-018 anti-vacuity: a widget's own data must be non-empty/scenario-specific,
  // not a placeholder — checked here rather than a separate network round-trip to
  // GET .../widgets/:id/data, since the executed event already carries the
  // rendered `data` payload (dashboards.service.ts emits it inline).
  const hasRealData = widgets.some((w) => {
    const data = w.payload?.data;
    return data !== undefined && data !== null && JSON.stringify(data) !== '{}' && JSON.stringify(data) !== '[]';
  });

  if (missing.length > 0) {
    return makeCheck({
      id: 'dashboard-widgets-match-scenario',
      verdict: 'fail',
      evidence: { seq: widgets[widgets.length - 1]?.seq },
      shortfall: `expected widget kinds [${expected.join(', ')}], missing: [${missing.join(', ')}] (observed: [${[...kinds].join(', ')}])`,
      durationMs: Date.now() - start,
      genuineEvidence: hasRealData,
    });
  }

  return makeCheck({
    id: 'dashboard-widgets-match-scenario',
    verdict: hasRealData ? 'pass' : 'fail',
    evidence: { seq: widgets[widgets.length - 1]?.seq },
    shortfall: hasRealData ? null : 'widgets present but carried no non-empty data payload (FR-018)',
    durationMs: Date.now() - start,
    genuineEvidence: hasRealData,
  });
}

/** T024: trigger a second investigation pass and confirm at least one new/changed
 * widget event appears within 2 minutes (FR-007). */
export async function runDashboardLiveUpdateCheck(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
): Promise<Check> {
  const start = Date.now();
  const before = widgetExecutedEvents(await getTimeline(accessToken, orgSlug, incidentId));
  const lastSeqBefore = before.reduce((max, e) => Math.max(max, e.seq ?? 0), 0);

  const diagnoseRes = await api(`/o/${orgSlug}/incidents/${incidentId}/diagnose`, {
    method: 'POST',
    token: accessToken,
  });
  if (!diagnoseRes.ok) {
    return makeCheck({
      id: 'dashboard-live-update',
      verdict: 'fail',
      evidence: {},
      shortfall: `second diagnose pass failed to start: ${diagnoseRes.status} ${await diagnoseRes.text()}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  while (Date.now() - start < LIVE_UPDATE_TIMEOUT_MS) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const widgets = widgetExecutedEvents(timeline);
    // FR-018: genuine only if the seq is strictly newer than anything T023 already
    // counted — a re-matched already-counted widget is not evidence of an update.
    const newer = widgets.filter((w) => (w.seq ?? 0) > lastSeqBefore);
    if (newer.length > 0) {
      return makeCheck({
        id: 'dashboard-live-update',
        verdict: 'pass',
        evidence: { seq: newer[newer.length - 1]?.seq },
        shortfall: null,
        durationMs: Date.now() - start,
        genuineEvidence: true,
      });
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  return makeCheck({
    id: 'dashboard-live-update',
    verdict: 'fail',
    evidence: {},
    shortfall: `no new/changed agent.widget.* event (seq > ${lastSeqBefore}) within ${LIVE_UPDATE_TIMEOUT_MS}ms of a second diagnose pass`,
    durationMs: Date.now() - start,
    genuineEvidence: false,
  });
}
