// widget.spec.ts — the w-remediation widget gate (feature 027). One widget, two
// visibly-distinct sections; the fast fix shows a temporary badge + a follow-up
// pointer; each lane carries an author + provenance hint; honest lanes say so;
// close freezes the footer (US3, FR-009/FR-004/FR-011, SC-005/SC-006).
import {
  buildFastStabilization,
  buildProductionMitigation,
  buildRemediationWidget,
  projectTracks,
  trackProposedEvent,
  W_REMEDIATION_ID,
  type RemediationEvent,
  type TrackProposalInput,
} from '../src';

function evt(input: TrackProposalInput, seq: number): RemediationEvent {
  const b = trackProposedEvent(input.remediationId, input, '2026-07-25T12:00:00.000Z');
  return { seq, type: b.type, actorType: 'system', payload: b.payload };
}

const fast = buildFastStabilization({
  remediationId: 'rem_fast',
  actionType: 'rollback-origin',
  description: 'Roll origin back to previous release',
  blastRadius: 'all origin traffic ~30s',
  undo: 're-deploy current release',
  mitigationExists: true,
  followUpMitigationId: 'rem_mit',
  provenance: [{ sourceType: 'finding', sourceSeq: 1, quote: '5xx spiked after deploy d-991' }],
  agentInstanceId: 'diagnosis-agent',
});
const mit = buildProductionMitigation({
  remediationId: 'rem_mit',
  rootCause: 'bad origin config in d-991',
  rootCauseConfidence: 0.8,
  stableFix: 'add config-schema gate to the deploy pipeline',
  provenance: [{ sourceType: 'hypothesis', sourceSeq: 2, quote: 'config regression' }],
  agentInstanceId: 'diagnosis-agent',
});

describe('buildRemediationWidget (US3)', () => {
  it('renders one w-remediation logView with both lanes as distinct sections', () => {
    const tracks = projectTracks([evt(fast, 0), evt(mit, 1)], true);
    const w = buildRemediationWidget(tracks);
    expect(w.widgetId).toBe(W_REMEDIATION_ID);
    expect(w.type).toBe('logView');
    const text = w.lines.map((l) => l.message).join('\n');
    expect(text).toContain('## FAST FIX');
    expect(text).toContain('## ROOT-CAUSE MITIGATION');
  });

  it('fast fix shows the temporary badge + a follow-up pointer to the mitigation (FR-004)', () => {
    const tracks = projectTracks([evt(fast, 0), evt(mit, 1)], true);
    const text = buildRemediationWidget(tracks).lines.map((l) => l.message).join('\n');
    expect(text).toContain('[temporary]');
    expect(text).toContain('Follow-up');
    expect(text).toContain('rem_mit');
    expect(text).toContain('Blast radius:');
    expect(text).toContain('Undo:');
  });

  it('each lane carries an author + provenance hint (SC-006)', () => {
    const tracks = projectTracks([evt(fast, 0), evt(mit, 1)], true);
    const text = buildRemediationWidget(tracks).lines.map((l) => l.message).join('\n');
    expect(text).toContain('by diagnosis-agent');
    expect(text).toContain('5xx spiked after deploy d-991');
  });

  it('honest lanes: none fast + undetermined root cause say so, no fabrication (FR-014)', () => {
    const text = buildRemediationWidget(projectTracks([], true)).lines.map((l) => l.message).join('\n');
    expect(text).toContain('not yet determined');
    expect(text).toContain('insufficient evidence');
  });

  it('incident close freezes the footer (FR-011)', () => {
    const tracks = projectTracks([evt(fast, 0), evt(mit, 1)], false);
    const text = buildRemediationWidget(tracks).lines.map((l) => l.message).join('\n');
    expect(text).toContain('frozen');
  });
});
