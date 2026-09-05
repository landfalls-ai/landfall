// palette.ts — feature 20260904-130050. How a renderer picks a color: by series
// INDEX (fixed order, never cycled, never by title) or by the data's own TONE.
// The values live in tokens.css as --viz-* (asserted equal to the catalog's
// palette by widget-catalog's palette.spec.ts). Nothing here reads a title.
import { seriesColorVar, toneColorVar, type Tone } from '@landfall/widget-catalog';

export const seriesColor = (index: number): string => seriesColorVar(index);
export const toneColor = (tone: Tone | string | undefined): string => toneColorVar(tone);

/** Tone for a status-like cell when the data declares none: 5xx/error → critical, 4xx/warn → warning, 2xx/ok → good. */
export function toneFromValue(v: string | number): Tone {
  const s = String(v).toLowerCase();
  if (/^5\d\d$/.test(s) || /error|critical|fatal|down|unhealthy|fail/.test(s)) return 'critical';
  if (/^4\d\d$/.test(s) || /warn|degraded|elevated|drain|slow/.test(s)) return 'warning';
  if (/^[23]\d\d$/.test(s) || /ok|healthy|up|success|normal|good/.test(s)) return 'good';
  return 'neutral';
}

/** Tone for a log level. */
export function toneFromLevel(level: string | undefined): Tone {
  const s = String(level ?? '').toLowerCase();
  if (/err|crit|fatal|emerg|alert/.test(s)) return 'critical';
  if (/warn/.test(s)) return 'warning';
  if (/info|notice/.test(s)) return 'good';
  return 'neutral';
}
