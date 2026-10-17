// zones.ts — time-zone helpers for the On-call tab (specs/20261017-130858-native-oncall).
//
// A schedule lives in one IANA zone and an override's times are typed in that
// zone, but the server stores UTC instants. luxon is not available in this lib,
// so the conversion is done with Intl, which knows the zone rules:
//   - a local time that does not exist (spring forward) resolves to the next
//     valid local time, and an ambiguous one (fall back) to its first occurrence,
//     the same defaults the server's engine uses.

export const FALLBACK_ZONES: readonly string[] = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Athens',
  'Asia/Jerusalem',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
];

/** Every zone the runtime knows, or a short list where `Intl.supportedValuesOf` is missing. */
export function supportedZones(): string[] {
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    const list = fn ? fn('timeZone') : [];
    if (list.length > 0) return list.includes('UTC') ? list : ['UTC', ...list];
  } catch {
    // fall through to the short list
  }
  return [...FALLBACK_ZONES];
}

/** The viewer's own zone, or UTC when the runtime will not say. */
export function viewerZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function isValidZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function partsIn(ms: number, zone: string): Parts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour === 24 ? 0 : out.hour, minute: out.minute };
}

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetMs(ms: number, zone: string): number {
  const p = partsIn(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  // The formatted parts drop seconds, so compare against the minute-truncated instant.
  return asUtc - Math.floor(ms / 60000) * 60000;
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** `YYYY-MM-DDTHH:mm` typed in `zone` -> a UTC ISO instant, or null when it is not a date. */
export function zonedLocalToUtcIso(local: string, zone: string): string | null {
  const m = LOCAL_RE.exec(local);
  if (!m || !isValidZone(zone)) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(wall)) return null;
  // Round-trip guard against 31 February and the like.
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  // The offsets a day either side bracket any single transition. An instant is a
  // match when it reads back as the typed wall clock; an ambiguous time has two
  // (take the first), a missing one has none (use the offset from before the gap,
  // which lands after it).
  const before = wall - offsetMs(wall - 86400000, zone);
  const after = wall - offsetMs(wall + 86400000, zone);
  const matches = [before, after]
    .filter((u, i, all) => all.indexOf(u) === i)
    .filter((u) => utcIsoToZonedLocal(new Date(u).toISOString(), zone) === local)
    .sort((a, b) => a - b);
  const utc = matches.length > 0 ? matches[0] : before;
  return new Date(utc).toISOString();
}

/** A UTC instant -> `YYYY-MM-DDTHH:mm` on the wall clock of `zone`. */
export function utcIsoToZonedLocal(iso: string, zone: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !isValidZone(zone)) return null;
  const p = partsIn(ms, zone);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${String(p.year).padStart(4, '0')}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}

/** "Mon 20 Oct, 09:00" on the wall clock of `zone`. */
export function formatInZone(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !isValidZone(zone)) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms));
}
