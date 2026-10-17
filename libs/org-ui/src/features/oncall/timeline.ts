// timeline.ts — the pure helpers behind the on-call schedule timeline
// (specs/20261017-130858-native-oncall, timeline-ui.md). No React, no DOM.
//
// Positions come from real time: a bar's left and width are its instants against
// the window's instants, so a 23-hour or 25-hour day (daylight saving) is simply
// a narrower or wider column and every bar still lines up with the day it falls
// in. Day columns are labelled by the local calendar date in the schedule's zone.
import type { TimelineSeg } from '../../api/nativeOnCall';
import { utcIsoToZonedLocal, zonedLocalToUtcIso } from './zones';

export const DAY_MS = 86_400_000;

export interface TimelineDay {
  /** `YYYY-MM-DD`, the local date in the schedule's zone. */
  key: string;
  startMs: number;
  endMs: number;
  /** "Monday 29" (or "Mon 29" in a long range). */
  label: string;
  /** "Mon 12 Oct": carries the month, for narrow screens. */
  shortLabel: string;
  month: number;
  year: number;
}

export interface MonthSpan {
  label: string;
  /** Share of the window, 0..100. */
  widthPct: number;
}

export interface TimelineWindow {
  days: TimelineDay[];
  startMs: number;
  endMs: number;
}

/** `YYYY-MM-DD` plus `n` calendar days (pure date arithmetic, zone-free). */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The local calendar date of an instant in a zone. */
export function dateKeyInZone(ms: number, zone: string): string {
  return (utcIsoToZonedLocal(new Date(ms).toISOString(), zone) ?? new Date(ms).toISOString()).slice(0, 10);
}

/** The Monday of the week an instant falls in, as a local date in the zone. */
export function weekStartKey(ms: number, zone: string): string {
  const key = dateKeyInZone(ms, zone);
  const [y, m, d] = key.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(key, -((dow + 6) % 7));
}

/** The first instant of a local date in the zone. */
export function dayStartMs(key: string, zone: string): number {
  const iso = zonedLocalToUtcIso(`${key}T00:00`, zone);
  return iso ? Date.parse(iso) : Date.parse(`${key}T00:00:00Z`);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** `count` day columns starting at a local date. */
export function buildWindow(startKey: string, count: number, zone: string): TimelineWindow {
  const days: TimelineDay[] = [];
  for (let i = 0; i < count; i += 1) {
    const key = addDays(startKey, i);
    const [y, m, d] = key.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const name = WEEKDAYS_LONG[dow];
    days.push({
      key,
      startMs: dayStartMs(key, zone),
      endMs: dayStartMs(addDays(key, 1), zone),
      label: `${count > 7 ? name.slice(0, 3) : name} ${d}`,
      shortLabel: `${name.slice(0, 3)} ${d} ${MONTHS[m - 1].slice(0, 3)}`,
      month: m,
      year: y,
    });
  }
  return { days, startMs: days[0].startMs, endMs: days[days.length - 1].endMs };
}


/** The month header: consecutive days of one month, as a share of the window. */
export function monthSpans(win: TimelineWindow): MonthSpan[] {
  const total = win.endMs - win.startMs;
  const multiYear = new Set(win.days.map((d) => d.year)).size > 1;
  const spans: Array<MonthSpan & { id: string }> = [];
  for (const day of win.days) {
    const id = `${day.year}-${day.month}`;
    const pct = ((day.endMs - day.startMs) / total) * 100;
    const last = spans[spans.length - 1];
    if (last && last.id === id) last.widthPct += pct;
    else spans.push({ id, label: multiYear ? `${MONTHS[day.month - 1]} ${day.year}` : MONTHS[day.month - 1], widthPct: pct });
  }
  return spans.map(({ label, widthPct }) => ({ label, widthPct }));
}

export interface BarGeometry {
  leftPct: number;
  widthPct: number;
  /** True when the shift starts before the window, or ends after it. */
  clippedStart: boolean;
  clippedEnd: boolean;
}

/** Where a segment sits in the window, clamped to it; null when it is outside. */
export function barGeometry(seg: Pick<TimelineSeg, 'start' | 'end'>, startMs: number, endMs: number): BarGeometry | null {
  const s = Date.parse(seg.start);
  const e = Date.parse(seg.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= startMs || s >= endMs || endMs <= startMs) return null;
  const from = Math.max(s, startMs);
  const to = Math.min(e, endMs);
  const total = endMs - startMs;
  return { leftPct: ((from - startMs) / total) * 100, widthPct: ((to - from) / total) * 100, clippedStart: s < startMs, clippedEnd: e > endMs };
}

/** The red line's place in the window, or null when now is outside it. */
export function nowPct(nowMs: number, startMs: number, endMs: number): number | null {
  if (nowMs < startMs || nowMs >= endMs) return null;
  return ((nowMs - startMs) / (endMs - startMs)) * 100;
}

export type BarState = 'past' | 'current' | 'future';

export function barState(seg: Pick<TimelineSeg, 'start' | 'end'>, nowMs: number): BarState {
  if (Date.parse(seg.end) <= nowMs) return 'past';
  if (Date.parse(seg.start) > nowMs) return 'future';
  return 'current';
}

/**
 * "AB" from the first and last word, splitting on spaces and on the separators
 * account names use (`.`, `+`, `_`, `-`), so "jhonny+daniel-test2" is "JT" rather
 * than "J". A single word gives its first two letters; "" when there is no name.
 */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/[\s.+_-]+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  const first = Array.from(words[0])[0] ?? '';
  const last = Array.from(words[words.length - 1])[0] ?? '';
  return (first + last).toUpperCase();
}

/** Below this share of the window a bar shows initials; at or above it, the name. */
export const NAME_FITS_PCT = 16;

/** What a bar prints, by how wide it is. */
export function barLabel(name: string | null, widthPct: number, gap = false): string {
  if (!name) return '';
  // A gap is not a person: spell it out when it fits, never abbreviate it to "N".
  if (gap) return widthPct >= NAME_FITS_PCT ? name : '';
  if (widthPct >= NAME_FITS_PCT) return name;
  return widthPct >= 2 ? initials(name) : '';
}

/** Palette: the dataviz tokens, which carry their own light and dark values. Amber last (white text is weakest on it). */
export const PERSON_COLORS: readonly string[] = [
  'var(--viz-1)',
  'var(--viz-2)',
  'var(--viz-3)',
  'var(--viz-5)',
  'var(--viz-7)',
  'var(--viz-8)',
  'var(--viz-6)',
  'var(--viz-4)',
];

/** One stable colour per person: a hash of the id (or the name) picks a palette slot. */
export function personColor(key: string): string {
  let h = 5381;
  for (let i = 0; i < key.length; i += 1) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return PERSON_COLORS[h % PERSON_COLORS.length];
}

/**
 * Colours for one view: people get palette slots in the order they first appear
 * (across all rows), so nobody in view shares a colour until there are more than
 * eight of them; past that, the hash picks.
 */
export function assignPersonColors(keys: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const k of keys) {
    if (!k || out.has(k)) continue;
    out.set(k, out.size < PERSON_COLORS.length ? PERSON_COLORS[out.size] : personColor(k));
  }
  return out;
}

/** The key a segment's colour comes from (the person, never the layer). */
export function segPersonKey(seg: Pick<TimelineSeg, 'userId' | 'displayName'>): string {
  return seg.userId ?? seg.displayName ?? '';
}

const popoverFormat = (zone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "Thursday, 2 May, 10:00" on the wall clock of `zone`; "Today, 2 May, 10:00" for today. */
export function formatPopoverTime(iso: string, zone: string, nowMs: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    const p: Record<string, string> = {};
    for (const part of popoverFormat(zone).formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = part.value;
    const day = dateKeyInZone(ms, zone) === dateKeyInZone(nowMs, zone) ? 'Today' : p.weekday;
    return `${day}, ${p.day} ${p.month}, ${p.hour}:${p.minute}`;
  } catch {
    return iso;
  }
}

/** The popover's lines for one segment. */
export function popoverInfo(
  seg: TimelineSeg,
  zone: string,
  viewerZone: string,
  nowMs: number,
): { who: string; from: string; to: string; yourFrom?: string; yourTo?: string } {
  const out: { who: string; from: string; to: string; yourFrom?: string; yourTo?: string } = {
    who: seg.source === 'gap' ? 'Nobody on call' : (seg.displayName ?? 'Former member'),
    from: formatPopoverTime(seg.start, zone, nowMs),
    to: formatPopoverTime(seg.end, zone, nowMs),
  };
  if (viewerZone !== zone) {
    out.yourFrom = formatPopoverTime(seg.start, viewerZone, nowMs);
    out.yourTo = formatPopoverTime(seg.end, viewerZone, nowMs);
  }
  return out;
}

const MAX_OVERRIDE_MS = 31 * DAY_MS;

/**
 * The override form's fields for a segment: wall-clock `YYYY-MM-DDTHH:mm` in the
 * schedule's zone. A shift that began in the past starts now, since an override
 * cannot usefully cover time already gone; a window over 31 days is cut to it.
 */
export function overridePrefill(seg: Pick<TimelineSeg, 'start' | 'end'>, zone: string, nowMs: number): { start: string; end: string } | null {
  const startMs = Math.max(Date.parse(seg.start), nowMs);
  const endMs = Math.min(Date.parse(seg.end), startMs + MAX_OVERRIDE_MS);
  if (!(endMs > startMs)) return null;
  const start = utcIsoToZonedLocal(new Date(startMs).toISOString(), zone);
  const end = utcIsoToZonedLocal(new Date(endMs).toISOString(), zone);
  return start && end ? { start, end } : null;
}

/** "12 Oct to 18 Oct 2026", for the toolbar. */
export function rangeLabel(win: TimelineWindow): string {
  const first = win.days[0];
  const last = win.days[win.days.length - 1];
  const f = (d: TimelineDay): string => `${Number(d.key.slice(8))} ${MONTHS[d.month - 1].slice(0, 3)}`;
  return `${f(first)} to ${f(last)} ${last.year}`;
}
