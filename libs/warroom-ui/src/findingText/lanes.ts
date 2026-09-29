// lanes.ts — the timeline over a finding's lines (spec
// 20260929-230000-finding-text-timeline, FR-008 to FR-010, FR-014).
//
// Each numbered line of the brief becomes a step; a step's times and spans are
// its lane. The timeline is only worth drawing when it says something: two
// distinct times or any span. Tone comes from the line's own words, so the
// colour always repeats what the text already says. Pure.
import type { Brief } from './structure';
import { clockSeconds, rangeSeconds, tokenize } from './tokenize';

export type Tone = 'err' | 'warn' | 'info' | null;

export interface LaneEvent {
  /** Seconds since the first day's midnight (UTC). */
  a: number;
  /** End of a span; absent for a moment. */
  b?: number;
  /** The token as written. */
  text: string;
  /** The words that precede it in its clause: what happened then. */
  label: string;
}

export interface Step {
  /** 0 is the headline; lines follow in order. */
  index: number;
  kind: 'lead' | 'kv' | 'log' | 'text';
  /** A short name for the lane. */
  name: string;
  tone: Tone;
  events: LaneEvent[];
  /** The earliest time in the step, if any. */
  first: number | null;
}

export interface Scale {
  lo: number;
  hi: number;
  ticks: number[];
}

const ERR = /\b5\d\d\b|\berror|\bfail|crash|unhealthy|refused|exits? (?:with )?code [1-9]/i;
const WARN = /\bwarn|elevated|degrad|paused|rising|throttl/i;

export function toneOf(kind: Step['kind'], words: string, logLevel?: string | null): Tone {
  if (kind === 'log') {
    if (logLevel && /^(ERROR|ERR|CRITICAL|FATAL)$/.test(logLevel)) return 'err';
    if (logLevel === 'WARN') return 'warn';
    return 'info';
  }
  if (ERR.test(words)) return 'err';
  if (WARN.test(words)) return 'warn';
  return null;
}

/** The clause before a time, up to five words ("web-edge-origin-3 and -4 joined"). */
export function clauseBefore(before: string): string {
  // The last clause that has words: "First edge error: 09:23:37" keeps its label.
  const segs = before.split(/[;:.]\s+|\(|,\s(?=\d)/);
  let seg = [...segs].reverse().find((x) => x.trim()) ?? '';
  // Words after the last earlier time only: "paused at 09:33 and recovery
  // finished at" names the second moment "and recovery finished", not "09:33 …".
  seg = seg.replace(/^.*\b\d{1,2}:\d{2}(?::\d{2})?Z?\b\s*/, '').replace(/^(and|then|,)\s+/i, '');
  seg = seg.replace(/\b(at|from|since|until|by|to|between|on|around|about)\s*$/i, '').replace(/[\s,]+$/, '').trim();
  const w = seg.split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return w.length <= 5 ? w.join(' ') : '… ' + w.slice(-4).join(' ');
}

function nameOf(kind: Step['kind'], label: string | null, text: string): string {
  if (kind === 'lead') return 'Headline';
  const base = (label ?? text).replace(/,?\s*verbatim$/, '');
  // The words without their times: a removed time takes the word that
  // introduced it ("Rollout paused at 09:33 by the bot" is "Rollout paused by
  // the bot", never "Rollout paused at by"). Then the first clause only
  // ("Rollback ran from 09:41 to 09:52; 5xx back …" is "Rollback ran").
  let told = '';
  for (const t of tokenize(base)) {
    if (t.kind === 'time' || t.kind === 'range') told = told.replace(/\s*\b(from|at|to|until|since|by|between|on|around|about)\s*$/i, '');
    else told += t.text;
  }
  const clause = told.split(/[;]\s*|\.\s+|\.$|:\s+/).find((x) => x.trim()) ?? told;
  const words = clause
    .replace(/^\s*(From|At|Until|Between)\s+(and\s+)?/i, '')
    .replace(/[\s,:;]+/g, ' ')
    // The times are gone; so is what introduced them ("errors from 08:58 to
    // 09:14." must not leave "errors from .").
    .replace(/(?:\s+(?:from|at|to|until|since|by|between|on|and|then))*[\s.,;:]*$/i, '')
    .trim()
    .split(/\s+/);
  const out = words.slice(0, 5).join(' ');
  return (out.charAt(0).toUpperCase() + out.slice(1) || 'Line') + (words.length > 5 ? '…' : '');
}

function eventsOf(words: string): LaneEvent[] {
  const out: LaneEvent[] = [];
  let before = '';
  for (const t of tokenize(words)) {
    if (t.kind === 'time') {
      const a = clockSeconds(t.text);
      if (a != null) out.push({ a, text: t.text, label: clauseBefore(before) });
    } else if (t.kind === 'range') {
      const r = rangeSeconds(t.text);
      if (r) out.push({ a: r[0], b: r[1] < r[0] ? r[1] + 86_400 : r[1], text: t.text, label: clauseBefore(before) });
    }
    before += t.text;
  }
  return out;
}

export function stepsOf(brief: Brief): Step[] {
  const rows: Array<{ kind: Step['kind']; label: string | null; text: string; level?: string | null }> = [
    { kind: 'lead', label: null, text: brief.lead },
    ...brief.lines.map((l) =>
      l.kind === 'kv'
        ? { kind: 'kv' as const, label: l.label, text: l.value }
        : l.kind === 'log'
          ? { kind: 'log' as const, label: l.label, text: l.line, level: l.level }
          : { kind: 'text' as const, label: null, text: l.text },
    ),
  ];
  const steps = rows.map((r, index) => {
    // Label and value as two clauses, so a moment's words never borrow the label.
    const words = (r.label ? r.label + ': ' : '') + r.text;
    return { index, kind: r.kind, name: nameOf(r.kind, r.label, r.text), tone: toneOf(r.kind, words, r.level), events: eventsOf(words), first: null as number | null };
  });
  // A spread over twelve hours means the text crossed midnight: move the
  // early-morning times to the next day so the axis stays in order.
  const all = steps.flatMap((s) => s.events.map((e) => e.a));
  if (all.length && Math.max(...all) - Math.min(...all) > 12 * 3600) {
    for (const s of steps) {
      for (const e of s.events) {
        if (e.a < 12 * 3600) {
          e.a += 86_400;
          if (e.b != null) e.b += 86_400;
        }
      }
    }
  }
  for (const s of steps) s.first = s.events.length ? Math.min(...s.events.map((e) => e.a)) : null;
  return steps;
}

const TICK_STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10_800, 21_600];

/** The shared axis, or null when a timeline would say nothing (FR-008). */
export function scaleOf(steps: readonly Step[]): Scale | null {
  const pts: number[] = [];
  let spans = 0;
  for (const s of steps) {
    for (const e of s.events) {
      pts.push(e.a);
      if (e.b != null) {
        pts.push(e.b);
        spans += 1;
      }
    }
  }
  const distinct = new Set(pts);
  if (distinct.size < 2 && spans === 0) return null;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(max - min, 120);
  const pad = span * 0.05;
  const lo = min - pad;
  const hi = lo + span + 2 * pad;
  const step = TICK_STEPS.find((c) => (hi - lo) / c <= 6) ?? 43_200;
  const ticks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  return { lo, hi, ticks };
}

export function pos(scale: Scale, s: number): number {
  return ((s - scale.lo) / (scale.hi - scale.lo)) * 100;
}

function pad2(n: number): string {
  return (n < 10 ? '0' : '') + n;
}

/** "09:23" or "09:23:37", UTC, wrapping past midnight. */
export function clock(s: number, withSeconds = false): string {
  const t = Math.round(s);
  const base = pad2(Math.floor(t / 3600) % 24) + ':' + pad2(Math.floor((t % 3600) / 60));
  return withSeconds && t % 60 ? base + ':' + pad2(t % 60) : base;
}

export function duration(a: number, b: number): string {
  const s = Math.max(0, Math.round(b - a));
  if (s < 60) return s + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}

/** Lanes shown before "+N more" (FR-014). */
export const MAX_LANES = 8;
