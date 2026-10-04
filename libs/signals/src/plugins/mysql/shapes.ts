// shapes.ts: the `mysql` source's shape adapter. `mysql.status` series (the MySQL receiver's
// metrics, counters already per-second rates) and `mysql.error_spikes`' per-error series
// become RawSeries; anything else returns undefined, which means "use the raw path".
import type { RawSeries } from '../../model/shapes';

type Point = [unknown, unknown];

function points(raw: unknown): Array<{ t: string; v: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ t: string; v: number }> = [];
  for (const p of raw as Point[]) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const t = typeof p[0] === 'string' ? p[0] : undefined;
    const v = typeof p[1] === 'number' ? p[1] : Number(p[1]);
    if (t && Number.isFinite(Date.parse(t)) && Number.isFinite(v)) out.push({ t: new Date(Date.parse(t)).toISOString(), v });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

export function mysqlToSeries(input: unknown): RawSeries[] | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const raw = input as { series?: unknown; window?: { errors?: unknown } };
  if (Array.isArray(raw.series)) {
    const out: RawSeries[] = [];
    for (const s of raw.series as Array<{ metric?: unknown; attributes?: unknown; unit?: unknown; kind?: unknown; points?: unknown }>) {
      if (typeof s?.metric !== 'string') continue;
      const attrs =
        s.attributes && typeof s.attributes === 'object'
          ? Object.entries(s.attributes as Record<string, unknown>)
              .map(([k, v]) => `${k}=${String(v)}`)
              .sort()
              .join(', ')
          : '';
      const unit = typeof s.unit === 'string' && s.unit ? (s.kind === 'rate' ? `${s.unit}/s` : s.unit) : undefined;
      out.push({ label: attrs ? `${s.metric} {${attrs}}` : s.metric, ...(unit ? { unit } : {}), points: points(s.points) });
    }
    return out.length ? out : undefined;
  }
  const errors = raw.window?.errors;
  if (Array.isArray(errors)) {
    const out: RawSeries[] = [];
    for (const e of errors as Array<{ number?: unknown; name?: unknown; series?: unknown }>) {
      if (!Array.isArray(e?.series)) continue;
      out.push({ label: `${String(e.number)} ${String(e.name ?? '')}`.trim(), unit: 'errors', points: points(e.series) });
    }
    return out.length ? out : undefined;
  }
  return undefined;
}
