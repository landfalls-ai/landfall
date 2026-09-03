// shadow-mode.spec.ts — #253, the core-api half of admission shadow mode.
//
// `libs/vetting`'s shadow.spec.ts holds the projection's properties. This suite
// holds the three things that only exist on this side of the boundary:
//
//   1. the stored-settings → mode resolution, including every legacy row;
//   2. `shadowExclusions` reporting at the SAME viewer-scoped boundary the
//      enforcement would have happened at — including the author's-own-agent
//      carve-out, which is the one case where "would be held" is not the same
//      question as "would be held FROM THIS VIEWER";
//   3. the structured log record, whose shape is what a Logs Insights query over
//      a release of dogfooding actually reads — and, just as importantly, what
//      it must NOT contain.
import { admittedOnly, excludeQuarantined, shadowExclusions, type SeqRow, type ViewerRef } from './context-filter';
import { resolveGateMode, type StoredAdmissionPolicy } from './admission-gate.service';
import { shadowReportRecord } from './shadow-report';
import { positionEvent, stagedEvent, type ActorRef } from '@landfall/vetting';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): SeqRow {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 7, 4, 11, m, 0)).toISOString();
const NOW = T(30);

beforeEach(() => {
  seq = 0;
});

describe('#253 — resolving the three-state gate from stored settings', () => {
  const cases: Array<[string, StoredAdmissionPolicy | null, string]> = [
    // Main-Context Governance FR-027 (2026-09-03): a never-configured row is
    // ENFORCING. Migration 0053 wrote `mode:'on'` onto every existing row and
    // org creation seeds it; this is the safety net that must agree with both.
    ['no settings at all', null, 'on'],
    ['an empty object', {}, 'on'],
    ['the legacy boolean, off', { enabled: false }, 'off'],
    ['the legacy boolean, on', { enabled: true }, 'on'],
    ['an explicit off', { mode: 'off' }, 'off'],
    ['an explicit shadow', { mode: 'shadow' }, 'shadow'],
    ['an explicit on', { mode: 'on' }, 'on'],
  ];
  for (const [label, stored, expected] of cases) {
    it(`${label} → ${expected}`, () => {
      expect(resolveGateMode(stored)).toBe(expected);
    });
  }

  it('mode WINS over a stale legacy boolean, and de-escalation is honoured', () => {
    // Moving an already-enabled org back to shadow must actually stop enforcing.
    expect(resolveGateMode({ enabled: true, mode: 'shadow' })).toBe('shadow');
    expect(resolveGateMode({ enabled: false, mode: 'on' })).toBe('on');
  });

  it('an unrecognized mode falls back to the legacy boolean, else to the enforcing default, never to a guess', () => {
    expect(resolveGateMode({ mode: 'enforcing' as never })).toBe('on');
    expect(resolveGateMode({ enabled: false, mode: 'enforcing' as never })).toBe('off');
    expect(resolveGateMode({ enabled: true, mode: 'partial' as never })).toBe('on');
  });
});

/** One uncorroborated causal claim from `author` (seq 0) plus one corroborated
 * observation (seq 1). Only the first would be held. */
function room(author: ActorRef = bot): SeqRow[] {
  return [
    wrap(stagedEvent({ claimClass: 'causal', statement: 'rollback caused the spike', actor: author }, T(1))),
    wrap(stagedEvent({ claimClass: 'observation', statement: '5xx at 12%', actor: dana }, T(2))),
    wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, T(3))),
  ];
}

const agentViewer: ViewerRef = { agentInstanceId: 'diagnosis-agent', kind: 'agent' };

describe('#253 — shadowExclusions reports at the enforcement boundary', () => {
  it('returns [] unless shadow is asked for, so callers may call it unconditionally', () => {
    expect(shadowExclusions(room(), agentViewer, { gateEnabled: false, now: NOW })).toEqual([]);
    expect(shadowExclusions(room(), agentViewer, { gateEnabled: true, now: NOW })).toEqual([]);
    expect(shadowExclusions(room(), agentViewer, { gateEnabled: false, shadow: false, now: NOW })).toEqual([]);
  });

  it('names what the gate would have withheld from this viewer', () => {
    const out = shadowExclusions(room(), agentViewer, { gateEnabled: false, shadow: true, now: NOW });
    expect(out.map((x) => x.seq)).toEqual([0]);
    expect(out[0].claimClass).toBe('causal');
    expect(out[0].missing).toBeDefined();
  });

  it('and the filter it reports on still withholds NOTHING', () => {
    const timeline = room();
    // Shadow reaches this call site as `gateEnabled: false`, so the enforcement
    // path is the pass-through one — the whole safety argument, at the real
    // call site rather than in the projection.
    const rows = admittedOnly(excludeQuarantined(timeline), agentViewer, { gateEnabled: false, now: NOW });
    expect(rows).toEqual(timeline);
    expect(rows.some((r) => r.seq === 0)).toBe(true);
    expect(rows.every((r) => (r as { staged?: true }).staged === undefined)).toBe(true);
  });

  it('a claim the AUTHOR’s own agent would still have seen is not an exclusion for that viewer', () => {
    // FR-015: with the gate enforcing, the author's own agent keeps the author's
    // own staged claim. Reporting it as "withheld" would overstate the friction.
    const timeline = room(dana);
    const authorsAgent: ViewerRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-a1', kind: 'agent' };
    const others = shadowExclusions(timeline, agentViewer, { gateEnabled: false, shadow: true, now: NOW });
    const own = shadowExclusions(timeline, authorsAgent, { gateEnabled: false, shadow: true, now: NOW });

    expect(others.map((x) => x.seq)).toEqual([0]);
    expect(own).toEqual([]);
  });

  it('reports nothing for a room whose claims all clear the bar', () => {
    const timeline = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'p99 3s', actor: dana }, T(1))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(2))),
    ];
    expect(shadowExclusions(timeline, agentViewer, { gateEnabled: false, shadow: true, now: NOW })).toEqual([]);
  });
});

describe('#253 — the structured log record', () => {
  const ctx = { slug: 'acme', incidentId: 'inc-1', boundary: 'diagnosis' as const, viewerKind: 'agent' };

  it('tallies the would-be exclusions by class and by which bar held them', () => {
    const exclusions = shadowExclusions(room(), agentViewer, { gateEnabled: false, shadow: true, now: NOW });
    const rec = shadowReportRecord(ctx, exclusions);

    expect(rec.event).toBe('admission.shadow.would-exclude');
    expect(rec.count).toBe(1);
    expect(rec.seqs).toEqual([0]);
    expect(rec.byClass).toEqual({ causal: 1 });
    expect(Object.keys(rec.missing).length).toBeGreaterThan(0);
    expect(rec.slug).toBe('acme');
    expect(rec.incidentId).toBe('inc-1');
    expect(rec.boundary).toBe('diagnosis');
  });

  it('carries NO claim text and no participant identity — this line goes to CloudWatch', () => {
    const exclusions = shadowExclusions(room(), agentViewer, { gateEnabled: false, shadow: true, now: NOW });
    const serialized = JSON.stringify(shadowReportRecord(ctx, exclusions));
    for (const forbidden of ['rollback caused the spike', 'Diagnosis Agent', 'u-dana', 'u-ravi', 'diagnosis-agent']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('is a stable key set, so a saved query does not break between releases', () => {
    const rec = shadowReportRecord(ctx, []);
    expect(Object.keys(rec).sort()).toEqual(['boundary', 'byClass', 'count', 'event', 'incidentId', 'missing', 'seqs', 'slug', 'viewerKind'].sort());
  });
});
