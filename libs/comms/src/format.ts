// format.ts — deterministic draft formatters (feature 009). Structured, not LLM
// prose; jest-testable.
//
// 2026-09-28 (comms copy): the status-update draft used to read "[SEV-?] We are
// currently open. Impact under assessment. We will provide the next update when
// we have more information." It printed the raw projected status ("open"), a
// placeholder severity, and a canned impact line whatever the room knew. It now
// reads the incident's real state: its title, its severity when one is set (no
// tag at all when not), its status in the four words a stakeholder already
// knows from status pages, what the room has established when it has
// established anything, and when the next update is due. It stays short on
// purpose: a person reads and edits it before approving it.

import type {
  EstablishedFindingInput,
  IncidentStateInput,
  StatusUpdateDraft,
  StatusWord,
} from './types';

/** The four statuses a stakeholder update speaks in, in lifecycle order. */
export const STATUS_WORDS: readonly StatusWord[] = ['investigating', 'identified', 'monitoring', 'resolved'];

/** Projected statuses that mean the room considers the incident over. */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'done', 'recovered']);
/** Projected statuses that mean impact has eased but nobody has closed it. */
const MONITORING_STATUSES = new Set(['monitoring', 'mitigated']);
/** Projected statuses that mean the room knows what is wrong and is fixing it. */
const IDENTIFIED_STATUSES = new Set(['identified', 'mitigating']);

/** Most findings quoted in one update; the rest stay in the room. */
const MAX_FINDINGS = 2;
/** A quoted finding longer than this is cut at a word boundary. */
const MAX_FINDING_CHARS = 220;

/**
 * The incident's status in the words a stakeholder update uses.
 *
 * The room's own status wins when it already says something definite (resolved,
 * mitigated, identified, ...). An `open` room is read from what else the room
 * knows, most advanced first: a provider reporting the alert recovered means
 * we are watching it (the room stays open until a person resolves it); a room
 * advanced to the mitigating stage, or one with an established cause, has
 * identified the problem; anything else is still being investigated.
 */
export function statusInWords(state: Pick<IncidentStateInput, 'status' | 'stage' | 'alertRecovered' | 'findings'>): StatusWord {
  const status = (state.status ?? '').trim().toLowerCase();
  if (RESOLVED_STATUSES.has(status)) return 'resolved';
  if (MONITORING_STATUSES.has(status)) return 'monitoring';
  if (IDENTIFIED_STATUSES.has(status)) return 'identified';
  if (status === 'investigating') return 'investigating';
  if (state.alertRecovered) return 'monitoring';
  const stage = (state.stage ?? '').trim().toLowerCase();
  if (stage === 'landfall') return 'monitoring';
  if (stage === 'mitigating') return 'identified';
  if (causeOf(state.findings ?? []).kind === 'cause') return 'identified';
  return 'investigating';
}

/**
 * A severity tag a stakeholder can read, or `null` when none is known.
 * `sev2`, `SEV2` and `SEV-2` all read `SEV-2`; any other real value is shown
 * as written, upper-cased. A placeholder (`SEV-?`, `unknown`, `?`) is not a
 * severity and yields `null`, so the draft carries no tag at all.
 */
export function severityTag(severity: string | null | undefined): string | null {
  const raw = (severity ?? '').trim();
  if (!raw) return null;
  const sev = /^sev[\s-]?(\d+)$/i.exec(raw);
  if (sev) return `SEV-${sev[1]}`;
  if (/^(sev[\s-]?)?\?+$/i.test(raw) || /^(unknown|none|n\/a|tbd)$/i.test(raw)) return null;
  return raw.toUpperCase();
}

/**
 * What the room has established, as one short line, or nothing.
 *
 * Only findings the room admitted reach this function (the caller filters).
 * A causal finding is labelled the cause; an observation or correlation is
 * reported as what we know, which is all it is. A directive is an
 * instruction, not a finding about the incident, and is never quoted.
 * Newest first, at most {@link MAX_FINDINGS}, each cut to a readable length.
 */
export function causeOf(findings: readonly EstablishedFindingInput[]): { kind: 'cause' | 'known' | 'none'; text: string } {
  const usable = findings.filter((f) => f.statement.trim() && f.claimClass !== 'directive');
  if (usable.length === 0) return { kind: 'none', text: '' };
  const causal = usable.filter((f) => f.claimClass === 'causal');
  const picked = (causal.length ? causal : usable).slice(-MAX_FINDINGS).reverse();
  const text = picked.map((f) => sentence(clip(f.statement.trim(), MAX_FINDING_CHARS))).join(' ');
  return { kind: causal.length ? 'cause' : 'known', text };
}

const STATUS_LINE: Record<StatusWord, string> = {
  investigating: 'Investigating. We are looking into what is causing this.',
  identified: 'Identified. We know what is wrong and are working on a fix.',
  monitoring: 'Monitoring. Things look better and we are watching to confirm it holds.',
  resolved: 'Resolved. This incident is over.',
};

/** Draft a short, editable stakeholder status update from the incident state. */
export function buildStatusUpdate(state: IncidentStateInput): StatusUpdateDraft {
  const severity = severityTag(state.severity);
  const status = statusInWords(state);
  const title = headlineOf(state);
  const found = causeOf(state.findings ?? []);
  const cause = found.kind === 'none' ? null : found.text;
  const impact = state.impact?.trim() ? sentence(state.impact.trim()) : null;
  const nextUpdate =
    state.nextUpdateMins != null && state.nextUpdateMins > 0
      ? `within ${state.nextUpdateMins} minutes`
      : status === 'resolved'
        ? 'none planned'
        : 'when we know more';

  const lines = [
    severity ? `[${severity}] ${title}` : title,
    `Status: ${STATUS_LINE[status]}`,
    ...(impact ? [`Impact: ${impact}`] : []),
    ...(cause ? [`${found.kind === 'cause' ? 'Cause' : 'What we know'}: ${cause}`] : []),
    status === 'resolved' && nextUpdate === 'none planned'
      ? 'This is our last update on this incident.'
      : `Next update: ${nextUpdate}.`,
  ];
  return { title, severity, status, impact, cause, nextUpdate, text: lines.join('\n') };
}

/** The update's first line: the incident's title, else what it affects, else its room id. */
function headlineOf(state: IncidentStateInput): string {
  const title = state.title?.trim();
  if (title) return title;
  const entity = state.entity?.trim();
  if (entity) return `Issue affecting ${entity}`;
  const displayId = state.displayId?.trim();
  if (displayId) return `Incident ${displayId}`;
  return 'Incident update';
}

/** End a fragment with a full stop unless it already ends a sentence. */
function sentence(s: string): string {
  return /[.!?…]$/.test(s) ? s : `${s}.`;
}

/** Cut at the last word boundary before `max`, marked with an ellipsis. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

const MILESTONE_TEXT: Record<string, (detail: string) => string> = {
  opened: (d) => `An incident has been opened. ${d}`.trim(),
  'root-cause': (d) => `Likely root cause identified: ${d}`.trim(),
  // Landfall never runs a fix; a person applies one outside it and records it.
  // The old key is kept so a caller still sending it gets the honest wording.
  'remediation-applied': (d) => `A fix has been applied: ${d}`.trim(),
  'remediation-executed': (d) => `A fix has been applied: ${d}`.trim(),
  resolved: (d) => `The incident is resolved. ${d}`.trim(),
};

/** Draft a milestone mirror message body. Unknown milestones get a generic line. */
export function buildMilestoneMessage(milestone: string, detail = ''): string {
  const fn = MILESTONE_TEXT[milestone];
  return fn ? fn(detail) : `Incident update (${milestone}): ${detail}`.trim();
}
