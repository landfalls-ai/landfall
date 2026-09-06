// checks/investigation.ts — User Story 1 (feature 119): trigger Beacon, poll for a
// terminal state within 10 minutes (FR-005), and enforce the FR-018 anti-vacuity
// guard (T021) — a concluded/gaveup investigation that never queried the
// scenario's own data is a harness defect, not a valid pass (research.md R12).
import { api } from '../bootstrap';
import { makeCheck, type Check } from '../report';

const TERMINAL_TYPES = new Set(['agent.run.concluded', 'agent.run.gaveup']);
const POLL_INTERVAL_MS = 3_000;
const INVESTIGATION_TIMEOUT_MS = 10 * 60_000; // FR-005

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

async function getTimeline(accessToken: string, orgSlug: string, incidentId: string): Promise<TimelineEvent[]> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, { token: accessToken });
  if (!res.ok) throw new Error(`failed to read timeline: ${res.status} ${await res.text()}`);
  return (await res.json()) as TimelineEvent[];
}

/** T020: trigger diagnose, poll for a terminal state within 10 minutes. */
export async function runInvestigationCheck(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  scenarioKey: string,
): Promise<Check> {
  const start = Date.now();

  const diagnoseRes = await api(`/o/${orgSlug}/incidents/${incidentId}/diagnose`, {
    method: 'POST',
    token: accessToken,
  });
  if (!diagnoseRes.ok) {
    return makeCheck({
      id: 'investigation-concluded',
      verdict: 'fail',
      evidence: {},
      shortfall: `POST .../diagnose failed: ${diagnoseRes.status} ${await diagnoseRes.text()}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  let terminal: TimelineEvent | undefined;
  let sawGenuineQuery = false;
  while (Date.now() - start < INVESTIGATION_TIMEOUT_MS) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    // T021 (FR-018 anti-vacuity): a genuine `agent.query` against a real resource —
    // not merely the run reaching a terminal state — is what distinguishes a real
    // investigation from the DIAGNOSIS_DATA_SOURCE=scenario fixture-mode failure
    // this check exists to catch (research.md R9(1)/R12).
    sawGenuineQuery ||= timeline.some(
      (e) => e.type === 'agent.query' && typeof e.payload?.resource === 'string' && !e.payload.failed,
    );
    terminal = timeline.find((e) => e.type && TERMINAL_TYPES.has(e.type));
    if (terminal) break;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  const durationMs = Date.now() - start;

  if (!terminal) {
    return makeCheck({
      id: 'investigation-concluded',
      verdict: 'fail',
      evidence: {},
      shortfall: `no terminal event (agent.run.concluded/gaveup) within ${INVESTIGATION_TIMEOUT_MS}ms for scenario "${scenarioKey}"`,
      durationMs,
      genuineEvidence: false,
    });
  }

  if (terminal.type === 'agent.run.gaveup') {
    return makeCheck({
      id: 'investigation-concluded',
      verdict: 'fail',
      evidence: { seq: terminal.seq },
      shortfall: `agent.run.gaveup: ${String(terminal.payload?.error ?? 'no error message recorded')}`,
      durationMs,
      genuineEvidence: sawGenuineQuery,
    });
  }

  if (!sawGenuineQuery) {
    return makeCheck({
      id: 'investigation-concluded',
      verdict: 'fail',
      evidence: { seq: terminal.seq },
      shortfall:
        'investigation concluded, but no genuine agent.query event was observed on the timeline — likely DIAGNOSIS_DATA_SOURCE is not "live" (research.md R9(1)/R12, FR-018)',
      durationMs,
      genuineEvidence: false,
    });
  }

  return makeCheck({
    id: 'investigation-concluded',
    verdict: 'pass',
    evidence: { seq: terminal.seq },
    shortfall: null,
    durationMs,
    genuineEvidence: true,
  });
}

/** One connected source as `GET /o/:slug/plugins` lists it (`ConnectedPlugin`). */
interface ListedPlugin {
  source: string;
  kinds?: string[];
}

const DISCOVERY_KINDS = ['metrics', 'logs'] as const;

/**
 * 20260906-204144-data-source-sdk (T039, SC-001): after the investigation, every connected
 * source whose catalog declares `metrics` or `logs` must have been reached by a kind-based
 * discovery call (`discover_metrics` / `discover_log_groups`), observed as an `agent.query`
 * timeline event with the `(discovery)` resource that was neither denied nor failed. A
 * source declaring a kind the agent never discovered is the exact regression the
 * kind-based tools exist to prevent (a source spelling its listing differently from
 * CloudWatch was unreachable before). Run after `runInvestigationCheck`, on the same
 * incident, so the timeline is complete.
 */
export async function runDiscoveryCoverageCheck(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
): Promise<Check> {
  const start = Date.now();
  const id = 'discovery-reaches-declared-kinds';

  const pluginsRes = await api(`/o/${orgSlug}/plugins`, { token: accessToken });
  if (!pluginsRes.ok) {
    return makeCheck({
      id,
      verdict: 'fail',
      evidence: {},
      shortfall: `GET /o/${orgSlug}/plugins failed: ${pluginsRes.status} ${await pluginsRes.text()}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }
  const listed = ((await pluginsRes.json()) as { plugins?: ListedPlugin[] }).plugins ?? [];
  const expected = new Map<string, Set<string>>();
  for (const plugin of listed) {
    for (const kind of DISCOVERY_KINDS) {
      if (!(plugin.kinds ?? []).includes(kind)) continue;
      if (!expected.has(plugin.source)) expected.set(plugin.source, new Set());
      expected.get(plugin.source)!.add(kind);
    }
  }

  const timeline = await getTimeline(accessToken, orgSlug, incidentId);
  const reached = new Set<string>();
  let lastSeq: number | undefined;
  for (const e of timeline) {
    const p = e.payload ?? {};
    if (e.type !== 'agent.query' || p['resource'] !== '(discovery)' || p['denied'] || p['failed']) continue;
    if (typeof p['source'] === 'string') {
      reached.add(p['source']);
      lastSeq = e.seq;
    }
  }

  const durationMs = Date.now() - start;
  if (expected.size === 0) {
    return makeCheck({
      id,
      verdict: 'fail',
      evidence: {},
      shortfall: 'no connected source declares metrics or logs, so kind-based discovery had nothing to reach (connect at least one source, e.g. LANDFALL_FAKE_SOURCE=1)',
      durationMs,
      genuineEvidence: false,
    });
  }
  const missing = [...expected.entries()].filter(([source]) => !reached.has(source)).map(([source, kinds]) => `${source} [${[...kinds].join(', ')}]`);
  if (missing.length > 0) {
    return makeCheck({
      id,
      verdict: 'fail',
      evidence: lastSeq !== undefined ? { seq: lastSeq } : {},
      shortfall: `discovery never reached: ${missing.join('; ')} (reached: [${[...reached].join(', ')}])`,
      durationMs,
      genuineEvidence: reached.size > 0,
    });
  }
  return makeCheck({
    id,
    verdict: 'pass',
    evidence: lastSeq !== undefined ? { seq: lastSeq } : {},
    shortfall: null,
    durationMs,
    genuineEvidence: reached.size > 0,
  });
}

export { getTimeline, TERMINAL_TYPES };
