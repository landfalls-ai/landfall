// native-schedule.ts — PURE, time-zone-correct on-call schedule engine for
// Landfall's own on-call (specs/20261017-130858-native-oncall, research.md R3 and
// the binding senior design review, findings 6 and 8).
//
// No I/O and no clock read: every function takes the moment it answers for as
// data, the same posture as escalation.ts and handoff.ts. Zone and daylight
// saving arithmetic is luxon's (research.md R2), never hand-rolled.
//
// THE RULES, in one place:
//
//   * A layer rotates through its ordered members one shift each. Its first
//     handoff (the "anchor") is the first `handoffTime` at or after its local
//     start. If the start is earlier than the anchor, members[0] covers the
//     lead-in and hands off at the anchor; otherwise members[0] takes shift 0
//     starting at the anchor. Shift k starts at `anchor + k * length`.
//   * `daily` and `weekly` shifts add calendar days or weeks in the schedule's
//     zone, so a 09:00 handoff stays 09:00 local across daylight saving.
//     `hours` shifts are absolute durations (PagerDuty parity, review #8).
//   * A local time that does not exist (spring forward) resolves the way luxon
//     resolves it, pushed forward by the gap; an ambiguous one (fall back)
//     resolves to its first occurrence. Both are pinned by tests.
//   * Restrictions are windows of local wall time on given weekdays. A window
//     whose `to` is at or before its `from` wraps midnight and belongs to the
//     weekday its `from` falls on. No restrictions means always.
//   * Who is on call at t: the newest-created override whose [start, end)
//     contains t; else the highest-precedence layer that is active at t, has
//     members, covers t by its restrictions, and whose current member is still
//     an active member of the organization; else nobody (a gap, never silent).

import { DateTime, IANAZone } from 'luxon';

export type NativeWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export const NATIVE_WEEKDAYS: readonly NativeWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export type NativeShift = { kind: 'daily' } | { kind: 'weekly' } | { kind: 'hours'; hours: number };

export interface NativeRestriction {
  days: NativeWeekday[];
  /** `HH:mm`, local to the schedule's zone. */
  from: string;
  /** `HH:mm`; at or before `from` wraps midnight. */
  to: string;
}

export interface NativeLayer {
  id: string;
  name?: string;
  /** Higher wins. */
  precedence: number;
  /** `YYYY-MM-DDTHH:mm`, local to the schedule's zone. */
  startsAtLocal: string;
  endsAtLocal?: string | null;
  shift: NativeShift;
  /** `HH:mm`, local. */
  handoffTime: string;
  /** Ordered; rotation is members[n mod length]. */
  memberUserIds: string[];
  restrictions: NativeRestriction[];
}

export interface NativeOverride {
  id: string;
  userId: string;
  /** UTC instants (review #8: overrides are stored as instants). */
  startsAt: string;
  endsAt: string;
  /** The newest-created override wins on overlap. */
  createdAt: string;
}

export interface NativeSchedule {
  timeZone: string;
  layers: NativeLayer[];
  overrides: NativeOverride[];
}

export type SegmentSource = 'layer' | 'override' | 'gap';

export interface Segment {
  start: string;
  end: string;
  userId: string | null;
  source: SegmentSource;
  layerId?: string;
  overrideId?: string;
}

export interface OnCallAnswer {
  userId: string | null;
  source: SegmentSource;
  layerId?: string;
  overrideId?: string;
  /** When this answer stops being guaranteed: the next boundary of any kind. */
  segmentEnd: string;
}

export interface EngineOptions {
  /** When given, a layer member for whom this returns false contributes nobody
   * (FR-006: a member who left shows as a gap until fixed), and an override
   * naming them is ignored. */
  isActive?: (userId: string) => boolean;
}

/** Longest window `shiftsMerged`/`shiftsUnmerged` accept (FR-004). */
export const MAX_SHIFT_WINDOW_DAYS = 90;
/** Most segments one listing returns; the rest is cut off. */
export const MAX_SEGMENTS = 2000;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** True when `zone` is an IANA zone luxon (and so the engine) can compute in. */
export function isValidTimeZone(zone: string): boolean {
  return typeof zone === 'string' && zone.length > 0 && IANAZone.isValidZone(zone);
}

function parseHm(hm: string): { hour: number; minute: number } {
  const m = /^(\d{2}):(\d{2})$/.exec(hm);
  if (!m) throw new RangeError(`invalid HH:mm time "${hm}"`);
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) throw new RangeError(`invalid HH:mm time "${hm}"`);
  return { hour, minute };
}

function localMs(local: string, zone: string): number {
  const dt = DateTime.fromISO(local, { zone });
  if (!dt.isValid) throw new RangeError(`invalid local date-time "${local}" in ${zone}`);
  return dt.toMillis();
}

function parseInstant(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new RangeError(`invalid instant "${iso}"`);
  return ms;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** The precomputed shape of one layer, so a walk over many boundaries does not
 * re-parse it at every step. */
interface PreparedLayer {
  layer: NativeLayer;
  startMs: number;
  endMs: number;
  /** First handoff at or after the start. */
  anchor: DateTime;
  anchorMs: number;
  /** 1 when members[0] covers a lead-in before the anchor, else 0. */
  offset: number;
}

function prepareLayer(layer: NativeLayer, zone: string): PreparedLayer {
  const startMs = localMs(layer.startsAtLocal, zone);
  const endMs = layer.endsAtLocal ? localMs(layer.endsAtLocal, zone) : Number.POSITIVE_INFINITY;
  const { hour, minute } = parseHm(layer.handoffTime);
  const start = DateTime.fromMillis(startMs, { zone });
  let anchor = start.set({ hour, minute, second: 0, millisecond: 0 });
  if (anchor.toMillis() < startMs) anchor = start.plus({ days: 1 }).set({ hour, minute, second: 0, millisecond: 0 });
  const anchorMs = anchor.toMillis();
  return { layer, startMs, endMs, anchor, anchorMs, offset: anchorMs > startMs ? 1 : 0 };
}

/** Start instant of rotation shift k (k >= 0). */
function shiftStartMs(p: PreparedLayer, k: number): number {
  const shift = p.layer.shift;
  if (shift.kind === 'daily') return p.anchor.plus({ days: k }).toMillis();
  if (shift.kind === 'weekly') return p.anchor.plus({ weeks: k }).toMillis();
  return p.anchorMs + k * shift.hours * 3_600_000;
}

function nominalShiftMs(shift: NativeShift): number {
  if (shift.kind === 'daily') return DAY_MS;
  if (shift.kind === 'weekly') return WEEK_MS;
  return shift.hours * 3_600_000;
}

/** The rotation shift index containing t (-1 for the lead-in before the anchor). */
function shiftIndexAt(p: PreparedLayer, t: number): number {
  if (t < p.anchorMs) return -1;
  let k = Math.floor((t - p.anchorMs) / nominalShiftMs(p.layer.shift));
  // Daylight saving moves a calendar shift by at most an hour either way.
  while (k > 0 && shiftStartMs(p, k) > t) k--;
  while (shiftStartMs(p, k + 1) <= t) k++;
  return k;
}

function memberFor(p: PreparedLayer, k: number): string {
  const members = p.layer.memberUserIds;
  const n = members.length;
  return members[(((k + p.offset) % n) + n) % n];
}

const WEEKDAY_INDEX: Record<NativeWeekday, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

/** Every restriction window instance whose `from` falls on `localDay`. */
function windowsOnDay(restrictions: NativeRestriction[], localDay: DateTime): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const r of restrictions) {
    if (!r.days.some((d) => WEEKDAY_INDEX[d] === localDay.weekday)) continue;
    const from = parseHm(r.from);
    const to = parseHm(r.to);
    const startDt = localDay.set({ hour: from.hour, minute: from.minute, second: 0, millisecond: 0 });
    const wraps = to.hour * 60 + to.minute <= from.hour * 60 + from.minute;
    const endDay = wraps ? localDay.plus({ days: 1 }) : localDay;
    const endDt = endDay.set({ hour: to.hour, minute: to.minute, second: 0, millisecond: 0 });
    const s = startDt.toMillis();
    const e = endDt.toMillis();
    if (e > s) out.push([s, e]);
  }
  return out;
}

function restrictionCovers(p: PreparedLayer, t: number, zone: string): boolean {
  const restrictions = p.layer.restrictions ?? [];
  if (restrictions.length === 0) return true;
  const today = DateTime.fromMillis(t, { zone }).startOf('day');
  for (const day of [today, today.minus({ days: 1 })]) {
    for (const [s, e] of windowsOnDay(restrictions, day)) if (s <= t && t < e) return true;
  }
  return false;
}

interface Answer {
  userId: string | null;
  source: SegmentSource;
  layerId?: string;
  overrideId?: string;
  /** The deciding layer's rotation shift index; part of the unmerged key. */
  shiftIndex?: number;
}

interface Prepared {
  zone: string;
  layers: PreparedLayer[];
  overrides: Array<NativeOverride & { s: number; e: number; c: number }>;
  isActive: (userId: string) => boolean;
}

function prepare(schedule: NativeSchedule, opts: EngineOptions = {}): Prepared {
  const zone = schedule.timeZone;
  if (!isValidTimeZone(zone)) throw new RangeError(`invalid time zone "${zone}"`);
  const layers = [...(schedule.layers ?? [])]
    .sort((a, b) => b.precedence - a.precedence)
    .map((l) => prepareLayer(l, zone));
  const overrides = (schedule.overrides ?? [])
    .map((o) => ({ ...o, s: parseInstant(o.startsAt), e: parseInstant(o.endsAt), c: parseInstant(o.createdAt) }))
    .filter((o) => o.e > o.s)
    // Newest first; ties broken by id so the answer never depends on input order.
    .sort((a, b) => b.c - a.c || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return { zone, layers, overrides, isActive: opts.isActive ?? (() => true) };
}

function answerAt(p: Prepared, t: number): Answer {
  for (const o of p.overrides) {
    if (o.s <= t && t < o.e && p.isActive(o.userId)) return { userId: o.userId, source: 'override', overrideId: o.id };
  }
  for (const l of p.layers) {
    if (t < l.startMs || t >= l.endMs) continue;
    if (l.layer.memberUserIds.length === 0) continue;
    if (!restrictionCovers(l, t, p.zone)) continue;
    const k = shiftIndexAt(l, t);
    const userId = memberFor(l, k);
    if (!p.isActive(userId)) continue;
    return { userId, source: 'layer', layerId: l.layer.id, shiftIndex: k };
  }
  return { userId: null, source: 'gap' };
}

/** Every instant in [from, to) at which the answer may change. */
function boundaries(p: Prepared, from: number, to: number): number[] {
  const set = new Set<number>([from]);
  const add = (ms: number) => {
    if (ms > from && ms < to) set.add(ms);
  };
  for (const o of p.overrides) {
    add(o.s);
    add(o.e);
  }
  for (const l of p.layers) {
    add(l.startMs);
    if (Number.isFinite(l.endMs)) add(l.endMs);
    const lo = Math.max(from, l.startMs);
    const hi = Math.min(to, l.endMs);
    if (lo < hi) {
      add(l.anchorMs);
      const kStart = Math.max(0, shiftIndexAt(l, lo));
      for (let k = kStart; ; k++) {
        const s = shiftStartMs(l, k);
        if (s >= hi) break;
        add(s);
      }
      if ((l.layer.restrictions ?? []).length > 0) {
        let day = DateTime.fromMillis(lo, { zone: p.zone }).startOf('day').minus({ days: 1 });
        const lastDay = DateTime.fromMillis(hi, { zone: p.zone }).startOf('day');
        while (day.toMillis() <= lastDay.toMillis()) {
          for (const [s, e] of windowsOnDay(l.layer.restrictions, day)) {
            add(s);
            add(e);
          }
          day = day.plus({ days: 1 });
        }
      }
    }
  }
  return [...set].sort((a, b) => a - b);
}

function boundedWindow(fromIso: string, toIso: string, maxDays: number): [number, number] {
  const from = parseInstant(fromIso);
  const to = parseInstant(toIso);
  if (to <= from) throw new RangeError('the window must end after it starts');
  if (to - from > maxDays * DAY_MS) throw new RangeError(`the window is longer than ${maxDays} days`);
  return [from, to];
}

function walk(
  p: Prepared,
  from: number,
  to: number,
  sameShift: (a: Answer, b: Answer) => boolean,
  cap = MAX_SEGMENTS,
): Array<Segment & { shiftIndex?: number }> {
  const points = boundaries(p, from, to);
  const out: Array<Segment & { shiftIndex?: number }> = [];
  let current: (Answer & { start: number }) | undefined;
  const flush = (end: number) => {
    if (!current) return;
    out.push({
      start: iso(current.start),
      end: iso(end),
      userId: current.userId,
      source: current.source,
      ...(current.layerId ? { layerId: current.layerId } : {}),
      ...(current.overrideId ? { overrideId: current.overrideId } : {}),
      ...(current.shiftIndex !== undefined ? { shiftIndex: current.shiftIndex } : {}),
    });
  };
  for (const t of points) {
    const a = answerAt(p, t);
    if (current && sameShift(current, a)) continue;
    flush(t);
    if (out.length >= cap) return out;
    current = { ...a, start: t };
  }
  flush(to);
  return out.slice(0, cap);
}

const stripIndex = (s: Segment & { shiftIndex?: number }): Segment => {
  const { shiftIndex: _drop, ...rest } = s;
  void _drop;
  return rest;
};

/**
 * Who is on call at `atIso`, and until when that answer is guaranteed.
 * `segmentEnd` is looked up at most 45 days ahead (longer than any shift or
 * override can last); beyond that it is the lookahead's edge.
 */
export function whoIsOnCall(schedule: NativeSchedule, atIso: string, opts: EngineOptions = {}): OnCallAnswer {
  const p = prepare(schedule, opts);
  const t = parseInstant(atIso);
  const a = answerAt(p, t);
  const horizon = t + 45 * DAY_MS;
  const next = boundaries(p, t, horizon).find((b) => b > t && !sameUnmerged(a, answerAt(p, b)));
  return {
    userId: a.userId,
    source: a.source,
    ...(a.layerId ? { layerId: a.layerId } : {}),
    ...(a.overrideId ? { overrideId: a.overrideId } : {}),
    segmentEnd: iso(next ?? horizon),
  };
}

/** Two answers belong to the same unmerged shift: same person, from the same
 * override or the same rotation shift of the same layer. */
function sameUnmerged(a: Answer, b: Answer): boolean {
  return (
    a.userId === b.userId &&
    a.source === b.source &&
    a.layerId === b.layerId &&
    a.overrideId === b.overrideId &&
    a.shiftIndex === b.shiftIndex
  );
}

/** Two answers read the same in a list a person scans: same person, same kind. */
function sameMerged(a: Answer, b: Answer): boolean {
  return a.userId === b.userId && a.source === b.source && a.layerId === b.layerId && a.overrideId === b.overrideId;
}

/**
 * Per-shift segments for [fromIso, toIso): split at every rotation handoff,
 * override edge and coverage change, even when the same person continues.
 * This is what the on-call port reports (review #6), so `endsAt` is always a
 * real shift boundary and a repeated read gives the same answer.
 */
export function shiftsUnmerged(schedule: NativeSchedule, fromIso: string, toIso: string, opts: EngineOptions = {}): Segment[] {
  const [from, to] = boundedWindow(fromIso, toIso, MAX_SHIFT_WINDOW_DAYS);
  return walk(prepare(schedule, opts), from, to, sameUnmerged).map(stripIndex);
}

/**
 * Segments for a person to read: adjacent segments with the same person from
 * the same layer or override are merged, so a one-person week is one row.
 * Gaps are segments too, never omitted (FR-004, spec US1 scenario 5).
 */
export function shiftsMerged(schedule: NativeSchedule, fromIso: string, toIso: string, opts: EngineOptions = {}): Segment[] {
  const [from, to] = boundedWindow(fromIso, toIso, MAX_SHIFT_WINDOW_DAYS);
  return walk(prepare(schedule, opts), from, to, sameMerged).map(stripIndex);
}

export interface PortShift {
  userId: string;
  startsAt: string;
  endsAt: string;
}

/**
 * The on-call port's current and next shift (review #6): current is the
 * unmerged shift containing now (null in a gap), next is the shift that
 * immediately follows it, even when it is the same person, and null when a gap
 * follows. In a gap, next is the first covered shift within the horizon.
 */
export function portCurrentNext(
  schedule: NativeSchedule,
  nowIso: string,
  horizonDays = 14,
  opts: EngineOptions = {},
): { current: PortShift | null; next: PortShift | null } {
  const now = parseInstant(nowIso);
  // Walk from before now and past the horizon by the longest override (31
  // days) plus a day, so the current shift's start and end are its real
  // boundaries rather than the walk's edges: a repeated read inside one shift
  // gives the same answer (`sameScheduleAnswer`, `handoffIdempotencyKey`).
  const from = now - 32 * DAY_MS;
  const to = now + (horizonDays + 32) * DAY_MS;
  const p = prepare(schedule, opts);
  const all = walk(p, from, to, sameUnmerged, Number.POSITIVE_INFINITY);
  const at = all.findIndex((s) => Date.parse(s.start) <= now && now < Date.parse(s.end));
  const segs = at >= 0 ? all.slice(at) : [];
  const toShift = (s: Segment | undefined): PortShift | null =>
    s && s.userId ? { userId: s.userId, startsAt: s.start, endsAt: s.end } : null;
  const horizonEnd = now + horizonDays * DAY_MS;
  const first = segs[0];
  if (first?.userId) {
    const following = segs[1];
    const next = following && Date.parse(following.start) <= horizonEnd ? toShift(following) : null;
    return { current: toShift(first), next };
  }
  const nextCovered = segs.find((s) => s.userId && Date.parse(s.start) <= horizonEnd);
  return { current: null, next: toShift(nextCovered) };
}
