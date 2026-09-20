// terminal/classify.ts — which room events deserve a human's attention.
//
// The CLI's realtime filter (`internal/realtime/filter.go`, QuietTypes) treats
// only four presence events as noise, so its Stop and prompt hooks count
// Beacon's own telemetry queries as "updates from other investigators". This
// harness scores against a stricter, documented notion: an event is
// SUBSTANTIVE when a teammate reading the room under pressure would want to
// know it happened. Everything else is plumbing. The lists are deliberately
// explicit so a scorecard can be argued with line by line.

export const SUBSTANTIVE_TYPES = new Set<string>([
  'chat.message',
  'edge.finding',
  'agent.finding',
  'agent.message',
  'agent.hypothesis',
  'hypothesis.proposed',
  'hypothesis.updated',
  'claim.staged',
  'claim.admitted',
  'claim.corroborated',
  'claim.contested',
  'claim.quarantined',
  'artifact.shared',
  'edge.action.proposed',
  'remediation.proposed',
  'remediation.applied_externally',
  'incident.opened',
  'incident.triggered',
  'status.changed',
  'severity.changed',
  'incident.resolved',
  'voice.segment',
  'decision.recorded',
  'postmortem.published',
]);

export function isSubstantive(eventType: string): boolean {
  return SUBSTANTIVE_TYPES.has(eventType);
}

/** Pull `#123 some.type` references out of hook text. */
export function citedEvents(text: string): Array<{ seq: number; type: string }> {
  const out: Array<{ seq: number; type: string }> = [];
  const re = /#(\d+)\s+([a-z][\w.]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ seq: Number(m[1]), type: m[2] });
  return out;
}

export function splitCited(text: string): { cited: string[]; substantive: string[]; plumbing: string[] } {
  const cited = citedEvents(text);
  return {
    cited: cited.map((c) => `#${c.seq} ${c.type}`),
    substantive: cited.filter((c) => isSubstantive(c.type)).map((c) => `#${c.seq} ${c.type}`),
    plumbing: cited.filter((c) => !isSubstantive(c.type)).map((c) => `#${c.seq} ${c.type}`),
  };
}
