// terminal/widgets.ts - the widget stories' bookkeeping: which widget was added
// by whom and where, how to find its event on the timeline, and the report's
// table of how long each one took to show on each edge. Pure, so the tests
// need no room.
import type { Measure, TimelineRow } from './measure';
import { occurredAtMs } from './measure';

/** Where a widget lives: the shared wall, or one person's own dashboard. */
export type WidgetPlace = 'main' | string;

export interface WidgetRecord {
  /** The story's name for it; the report's row key. */
  tag: string;
  title: string;
  widgetType: string;
  /** Who added it: a person (through the API) or a person's agent. */
  by: string;
  /** `main`, or the owner of the sub-investigation it sits in. */
  where: WidgetPlace;
  /** The timeline event the latency is measured from, and when the server wrote it. */
  eventType?: string;
  seq?: number;
  appendedAt?: number | null;
  /** Free text for the report (how it was added). */
  via: string;
}

/** Titles are compared without case or surrounding space: an agent asked for
 * an exact title sometimes adds a trailing full stop or changes the case. */
export function sameTitle(a: string, b: string): boolean {
  const norm = (t: string): string => t.trim().replace(/[.\s]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** The newest `edge.widget` after `afterSeq` that an agent posted, by the label
 * its `landfall serve` joined with (and by title, when the story knows it). */
export function findAgentWidget(
  rows: TimelineRow[],
  opts: { label?: string; humanActorId?: string; title?: string; afterSeq: number },
): TimelineRow | undefined {
  const candidates = rows
    .filter((e) => e.type === 'edge.widget' && (e.seq ?? -1) > opts.afterSeq)
    .filter((e) => {
      const p = e.payload ?? {};
      if (opts.title !== undefined && sameTitle(String(p['title'] ?? ''), opts.title) === false) return false;
      if (opts.label !== undefined) return String(p['edgeAgentLabel'] ?? '') === opts.label;
      if (opts.humanActorId !== undefined) return String(p['humanActorId'] ?? '') === opts.humanActorId;
      return true;
    })
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return candidates[candidates.length - 1];
}

/** The record for a widget found on the timeline. */
export function recordFromEvent(tag: string, by: string, where: WidgetPlace, via: string, row: TimelineRow): WidgetRecord {
  const p = row.payload ?? {};
  return {
    tag,
    title: String(p['title'] ?? ''),
    widgetType: String(p['widgetType'] ?? ''),
    by,
    where,
    eventType: row.type,
    ...(row.seq !== undefined ? { seq: row.seq } : {}),
    appendedAt: occurredAtMs(row, Date.now()),
    via,
  };
}

function cell(m: Measure | undefined): string {
  if (!m) return 'not run';
  if (m.seenAt === null) return `not seen in ${Math.round(m.timeoutMs / 1000)} s`;
  if (m.latencyMs === null) return 'seen (no anchor)';
  return `${(m.latencyMs / 1000).toFixed(1)} s`;
}

/** pass: every edge that was tried saw the widget; fail: one did not; n/a: none tried. */
export function widgetVerdict(rows: Measure[]): 'pass' | 'fail' | 'n/a' {
  if (!rows.length) return 'n/a';
  return rows.every((m) => m.seenAt !== null) ? 'pass' : 'fail';
}

/** The report's widget table: widget, who added it, where, time to visible in
 * alice's terminal and on bob's desktop, and the verdict. */
export function widgetTable(records: WidgetRecord[], measures: Measure[]): string[] {
  const esc = (s: string): string => s.replace(/\|/g, '\\|');
  const rows = records.map((w) => {
    const mine = measures.filter((m) => m.widget === w.tag);
    const term = mine.find((m) => m.edge === 'terminal');
    const desk = mine.find((m) => m.edge === 'desktop');
    const where = w.where === 'main' ? 'main (shared wall)' : `${w.where}'s sub-investigation`;
    return `| ${esc(w.title)} | ${esc(w.by)} (${esc(w.via)}) | ${esc(where)} | ${cell(term)} | ${cell(desk)} | ${widgetVerdict(mine)} |`;
  });
  return [
    '| widget | added by | where | visible in alice\'s terminal | visible on bob\'s desktop | result |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    'Latency runs from the widget\'s own timeline event (`occurredAt` of the `edge.widget` event, or of the `agent.widget.executed` event for a widget put on the shared wall) to the first poll of the screen that showed its title: the terminal pane every 250 ms, the desktop window from frames of that window only (2 to 4 a second, `screencapture -l`) read with OCR. "not run" means that edge had no step for the widget (or `--no-desktop`).',
  ];
}

/** The console pane's side of a tmux capture: the left of the screen carries the
 * conversation and the band's toast ("New on the wall: <title>"), the pane starts
 * after the first `│` that sits in the left third. A widget's title must be found
 * here, or the toast that announces it would pass for the wall showing it. A
 * screen with no such border (no console open) comes back whole. */
export function consoleSide(screen: string): string {
  return screen
    .split('\n')
    .map((line) => {
      const i = line.indexOf('│', 28);
      return i >= 28 && i <= 40 ? line.slice(i + 1) : line;
    })
    .join('\n');
}
