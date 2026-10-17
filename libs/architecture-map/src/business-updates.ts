// business-updates.ts — the automatic update to a business process's subscribers
// (specs/20261017-business-impact-v2 slice 6; constitution v2.3.3).
//
// Pure, fixed templates, no model, no clock. It is sent without a per-message human approval (the administrator's
// subscription is the approved rule), so it carries ESTABLISHED facts only: an entry that is not established and
// observed produces no message at all. No working theory, no free text a participant wrote, and the incident is
// named by its human id, never by a raw id.
import type { AffectedProcess } from './types';

/** Which state an update announces. One message per state change per channel. */
export type BusinessUpdateState = 'degraded' | 'partial' | 'full' | 'affected' | 'restored';

const LEVEL: Record<'degraded' | 'partial' | 'full', string> = { degraded: 'degraded', partial: 'partly down', full: 'down' };

const hhmm = (iso: string): string => {
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} UTC` : iso;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `HH:MM UTC`, or `Oct 18 HH:MM UTC` when `iso` falls on a different UTC day from `from`. */
const hhmmFrom = (iso: string, from: string): string => {
  const day = (x: string) => /^(\d{4}-\d{2}-\d{2})/.exec(x)?.[1];
  const d = day(iso);
  if (!d || d === day(from)) return hhmm(iso);
  const [, mm, dd] = d.split('-');
  return `${MONTHS[Number(mm) - 1] ?? mm} ${Number(dd)} ${hhmm(iso)}`;
};

/** The state an entry announces, or `null` when it must not be announced (not established, or only at risk). */
export function businessUpdateState(e: Pick<AffectedProcess, 'label' | 'established' | 'level'>): BusinessUpdateState | null {
  if (e.label !== 'observed' || !e.established) return null;
  if (e.level === 'restored') return 'restored';
  return e.level ?? 'affected';
}

export interface BusinessUpdateInput {
  /** `{organization} {number}`. */
  incidentDisplayId: string;
  entry: Pick<AffectedProcess, 'title' | 'label' | 'established' | 'level' | 'owner' | 'impactWindow' | 'recovery'>;
  /** A plain link to the room, or omitted. */
  roomUrl?: string;
}

/** The message body, or `null` when the entry must not be announced. */
export function businessUpdateMessage(input: BusinessUpdateInput): string | null {
  const { entry: e } = input;
  const state = businessUpdateState(e);
  if (!state) return null;
  const parts: string[] = [];
  const w = e.impactWindow ?? null;
  if (state === 'restored') {
    let s = `${input.incidentDisplayId}: ${e.title} is working again.`;
    if (w?.endedAt) s += ` It was affected from ${hhmm(w.startedAt)} to ${hhmmFrom(w.endedAt, w.startedAt)}.`;
    if (e.recovery?.state === 'met') s += ' It recovered within its target.';
    if (e.recovery?.state === 'breached') s += ' It recovered after its target.';
    parts.push(s);
  } else {
    const how = state === 'affected' ? 'affected' : LEVEL[state];
    let s = `${input.incidentDisplayId}: ${e.title} is ${how}`;
    s += w ? ` since ${hhmm(w.startedAt)}.` : '.';
    if (e.recovery) {
      const target = w ? hhmmFrom(e.recovery.targetAt, w.startedAt) : hhmm(e.recovery.targetAt);
      s += e.recovery.state === 'breached' ? ` It is past its recovery target (${target}).` : ` Recovery target: ${target}.`;
    }
    parts.push(s);
    if (e.owner) parts.push(`Owner: ${e.owner}.`);
  }
  if (input.roomUrl) parts.push(`Follow the incident: ${input.roomUrl}`);
  return parts.join(' ');
}
