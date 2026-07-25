// widget.ts — the single always-live dual-track remediation widget (feature 027).
// Realized exactly like `w-status` (026): a `logView` upserted under one fixed id
// so live per-viewer refresh + multi-instance fan-out come for free. Renders the
// two lanes as visibly-distinct sections; `## ` marks a section header and
// `[temporary]` the fast-fix badge (the web renderer styles both). Every claim
// carries an author + a provenance hint; honest `none` lanes say so.

import type { FastStabilizationProposal, ProductionMitigationProposal, RemediationTracks, TrackProposal } from './types';

export const W_REMEDIATION_ID = 'w-remediation';
export const W_REMEDIATION_TYPE = 'logView' as const;
export const W_REMEDIATION_TITLE = 'Remediation — fast fix + durable mitigation';

function author(p: TrackProposal): string {
  return p.author?.agentInstanceId ?? 'agent';
}

function provHint(p: TrackProposal): string {
  if (p.insufficientEvidence || p.provenance.length === 0) return 'insufficient evidence';
  const quotes = p.provenance.map((r) => r.quote).filter(Boolean).slice(0, 2);
  return quotes.length ? quotes.join(' · ') : `${p.provenance.length} ref(s)`;
}

function fastLines(fast: FastStabilizationProposal): Array<{ message: string }> {
  const lines: Array<{ message: string }> = [{ message: '## FAST FIX  [temporary]' }];
  if (fast.kind === 'none') {
    lines.push({ message: `${fast.description}` });
  } else {
    lines.push({ message: `Action: ${fast.description}` });
    lines.push({ message: `Blast radius: ${fast.blastRadius}` });
    lines.push({ message: `Undo: ${fast.undo}` });
    lines.push({
      message: fast.followUpMitigationId
        ? `→ Follow-up (durable fix): ${fast.followUpMitigationId}`
        : '→ Follow-up: see root-cause mitigation below',
    });
  }
  lines.push({ message: `by ${author(fast)} · evidence: ${provHint(fast)}` });
  return lines;
}

function mitigationLines(mit: ProductionMitigationProposal): Array<{ message: string }> {
  const lines: Array<{ message: string }> = [{ message: '## ROOT-CAUSE MITIGATION' }];
  if (mit.rootCauseUndetermined || mit.kind === 'none') {
    lines.push({ message: 'Root cause: not yet determined' });
  } else {
    const conf = typeof mit.rootCauseConfidence === 'number' ? ` (${Math.round(mit.rootCauseConfidence * 100)}%)` : '';
    lines.push({ message: `Root cause${conf}: ${mit.rootCause}` });
    lines.push({ message: `Stable fix: ${mit.stableFix}` });
  }
  lines.push({ message: `by ${author(mit)} · evidence: ${provHint(mit)}` });
  return lines;
}

/** Build the logView `data.lines` for both lanes, in one widget (FR-009). */
export function buildRemediationWidget(
  tracks: RemediationTracks,
): { widgetId: string; type: 'logView'; title: string; lines: Array<{ message: string }> } {
  const lines = [
    ...fastLines(tracks.fast),
    { message: '' },
    ...mitigationLines(tracks.mitigation),
    { message: tracks.incidentOpen ? `Updated ${new Date().toISOString().slice(11, 19)}Z` : 'Incident closed — tracks frozen' },
  ];
  return { widgetId: W_REMEDIATION_ID, type: W_REMEDIATION_TYPE, title: W_REMEDIATION_TITLE, lines };
}
