// checks/no-percentage.ts — specs/20260921-101054-war-room-chat-context (T025,
// User Story 1): the room never renders a confidence as a bare "NN%". This
// harness cannot render React, so the RENDERING assertion lives in
// warroom-ui's unit tests (`libs/warroom-ui/src/warroom/messageRenderers.test.tsx`).
// What this check guards is the WIRE side that renderer consumes: for every
// `agent.hypothesis.raised` on the completed timeline, `payload.confidence` is a
// number in [0, 1] (the engine's contract, `AgentHypothesis` in
// `libs/diagnosis-agent/src/ports.d.mts`) and no string field named
// `confidenceLabel` carries a `%` — so nothing upstream has pre-rendered a
// percentage that a renderer could pass through verbatim. It also scans the
// text of `agent.hypothesis.raised` / `agent.finding` / `agent.message` payloads
// for a "confidence … NN%" phrase, the one shape a model could type into prose
// that would reach the room as a percentage regardless of the renderer.
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

const HYPOTHESIS = 'agent.hypothesis.raised';
const TEXT_TYPES = new Set([HYPOTHESIS, 'agent.finding', 'agent.message']);
/** "confidence: 80%", "80% confidence", "confidence of 80 %". */
const CONFIDENCE_PERCENT = /(confiden\w*\W{0,12}\d{1,3}\s?%)|(\d{1,3}\s?%\W{0,12}confiden\w*)/i;

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

/** The first violation on the timeline, or undefined when the wire side is clean. */
export function findPercentageViolation(timeline: TimelineEvent[]): { seq?: number; reason: string } | undefined {
  for (const e of [...timeline].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) {
    if (!e.type || !TEXT_TYPES.has(e.type)) continue;
    const payload = e.payload ?? {};

    if (e.type === HYPOTHESIS) {
      const c = payload.confidence;
      if (typeof c !== 'number' || Number.isNaN(c) || c < 0 || c > 1) {
        return { seq: e.seq, reason: `${HYPOTHESIS} payload.confidence is not a number in [0,1]: ${JSON.stringify(c)}` };
      }
      const label = payload.confidenceLabel;
      if (typeof label === 'string' && label.includes('%')) {
        return { seq: e.seq, reason: `${HYPOTHESIS} carries a pre-rendered confidenceLabel with a percent sign: ${JSON.stringify(label)}` };
      }
    }

    const text = String(payload.statement ?? payload.text ?? '');
    if (CONFIDENCE_PERCENT.test(text)) {
      return { seq: e.seq, reason: `${e.type} text states a confidence as a percentage: ${JSON.stringify(text.slice(0, 160))}` };
    }
  }
  return undefined;
}

export async function runNoPercentageCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const start = Date.now();
  const timeline: TimelineEvent[] = await getTimeline(accessToken, orgSlug, incidentId);
  const hypotheses = timeline.filter((e) => e.type === HYPOTHESIS);

  // FR-018 (anti-vacuity): "no percentage" on a timeline with no hypothesis at all
  // proves nothing about confidence rendering. Genuine evidence is a real
  // hypothesis whose confidence is on the wire as a 0..1 number.
  if (hypotheses.length === 0) {
    return makeCheck({
      id: 'no-percentage-rendered',
      verdict: 'fail',
      evidence: {},
      shortfall: `no ${HYPOTHESIS} on the timeline — nothing carried a confidence to check`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  const violation = findPercentageViolation(timeline);
  if (violation) {
    return makeCheck({
      id: 'no-percentage-rendered',
      verdict: 'fail',
      evidence: violation.seq === undefined ? {} : { seq: violation.seq },
      shortfall: violation.reason,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  return makeCheck({
    id: 'no-percentage-rendered',
    verdict: 'pass',
    evidence: { seq: hypotheses[0].seq },
    shortfall: null,
    durationMs: Date.now() - start,
    genuineEvidence: true,
  });
}
