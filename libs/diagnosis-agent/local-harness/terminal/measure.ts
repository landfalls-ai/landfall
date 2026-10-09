// terminal/measure.ts — how long the room takes to reach a screen.
//
// A measure pairs two clocks: when something was appended to the room (the
// harness's own call returning, or the server's `occurredAt` on the timeline
// event it is waiting for) and when the person's terminal first showed it
// (polled from the tmux pane, every 250 ms). Nothing here fails a run: an
// expectation that is never met is a row that says so, because a live run's
// value is the whole table, not the first miss.
import { readTimeline } from '../collab/incident';
import type { Terminal } from './tmux';

export interface Measure {
  /** What was measured, in a few words. */
  label: string;
  /** Whose screen (or which reader) saw it. */
  who: string;
  /** When the room got it, ms since the epoch; null when there was no anchor. */
  appendedAt: number | null;
  /** When it was first seen; null when it never was. */
  seenAt: number | null;
  latencyMs: number | null;
  /** What `appendedAt` is: a harness anchor's name, or a timeline event. */
  anchor: string;
  timeoutMs: number;
  detail?: string;
  /** The widget this row is about (its tag in the story), when it is one of the widget rows. */
  widget?: string;
  /** Which screen saw it, for a widget row. */
  edge?: 'terminal' | 'desktop';
}

/** What an expectation measures from. A string names an anchor the harness
 * recorded (the last one when absent); `none` records only when it was seen;
 * a timeline anchor is the server-side event the screen is waiting for, found
 * after the fact among the events after the step's start (`baseline: 'now'`,
 * the default) or anywhere in the room (`baseline: 'start'`). */
export type ExpectAnchor =
  | string
  | 'none'
  | { timeline: string[]; pick?: 'first' | 'latest-before-seen'; baseline?: 'now' | 'start' };

export interface Anchor {
  at: number;
  seq?: number;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function matcher(text: string | undefined, regex: RegExp | undefined): (screen: string) => boolean {
  if (regex) return (screen) => regex.test(screen);
  if (text) {
    // A band wraps and clips; compare with whitespace collapsed.
    const want = text.replace(/\s+/g, ' ');
    return (screen) => screen.replace(/\s+/g, ' ').includes(want);
  }
  throw new Error('an expect step needs text or regex');
}

/** Poll a terminal until it shows what is wanted; the time it first did, or null. */
export async function waitForScreen(term: Terminal, matches: (screen: string) => boolean, timeoutMs: number, everyMs = 250): Promise<number | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let screen = '';
    try {
      screen = term.capture();
    } catch {
      return null; // the terminal is gone
    }
    if (matches(screen)) return Date.now();
    await sleep(everyMs);
  }
  return null;
}

export interface TimelineRow {
  seq?: number;
  type?: string;
  occurredAt?: string;
  payload?: Record<string, unknown>;
}

export async function timelineRows(token: string, orgSlug: string, incidentId: string): Promise<TimelineRow[]> {
  return (await readTimeline(token, orgSlug, incidentId)) as TimelineRow[];
}

export function headSeqOf(rows: TimelineRow[]): number {
  return rows.reduce((m, e) => Math.max(m, e.seq ?? -1), -1);
}

/** The server's clock for an event; the harness's when the server gave none. */
export function occurredAtMs(row: TimelineRow | undefined, fallback: number): number {
  const t = row?.occurredAt ? Date.parse(row.occurredAt) : NaN;
  return Number.isFinite(t) ? t : fallback;
}

/** The timeline event an expectation was waiting for, read once it was seen. */
export function pickTimelineAnchor(
  rows: TimelineRow[],
  types: string[],
  afterSeq: number,
  pick: 'first' | 'latest-before-seen',
  seenAt: number | null,
): TimelineRow | undefined {
  const matching = rows.filter((e) => (e.seq ?? -1) > afterSeq && types.includes(e.type ?? '')).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  if (pick === 'first') return matching[0];
  const before = matching.filter((e) => seenAt === null || occurredAtMs(e, 0) <= seenAt);
  return before[before.length - 1] ?? matching[0];
}

export function measure(label: string, who: string, anchor: string, appendedAt: number | null, seenAt: number | null, timeoutMs: number, detail?: string): Measure {
  return {
    label,
    who,
    anchor,
    appendedAt,
    seenAt,
    latencyMs: appendedAt !== null && seenAt !== null ? seenAt - appendedAt : null,
    timeoutMs,
    ...(detail ? { detail } : {}),
  };
}

function clock(t: number | null): string {
  return t === null ? '-' : new Date(t).toISOString().slice(11, 23);
}

/** The run report's latency table: event, appended at, seen at, latency ms. */
export function measuresMarkdown(rows: Measure[]): string[] {
  if (!rows.length) return ['Nothing was measured.'];
  const esc = (s: string): string => s.replace(/\|/g, '\\|');
  return [
    '| event | who | appended at | seen at | latency ms | anchor |',
    '|---|---|---|---|---|---|',
    ...rows.map((m) => {
      const latency = m.latencyMs !== null ? String(m.latencyMs) : m.seenAt === null ? `not seen in ${Math.round(m.timeoutMs / 1000)} s` : 'seen (no anchor)';
      return `| ${esc(m.label)}${m.detail ? ` (${esc(m.detail)})` : ''} | ${esc(m.who)} | ${clock(m.appendedAt)} | ${clock(m.seenAt)} | ${latency} | ${esc(m.anchor)} |`;
    }),
    '',
    'Times are UTC. "appended at" is the server\'s `occurredAt` when the anchor is a timeline event, otherwise the moment the harness\'s own call returned (or a key was sent). "seen at" is the first 250 ms poll of the pane that showed it.',
  ];
}
