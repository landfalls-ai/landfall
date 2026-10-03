// shapes.ts: the `kubernetes` source's shape adapters (task S7). Pure functions of the raw
// payload the agent returned (contracts/agent-protocol.md "Operations"), so the
// credential-free shape registry can hold them too. Best effort: anything that is not the
// shape they know answers `undefined`, and the caller falls back to raw.
//
//   toSeries   k8s.resources `{ items: [{ kind, namespace?, name, cpuMillicores, memoryBytes }] }`:
//              a snapshot, so each series is one point stamped with the read's time. The
//              ten busiest items by CPU, CPU and memory as separate series (separate units).
//              And k8s.workloads.status `{ workloads: [{ kind, namespace, name, available, ready, restarts }] }`,
//              also a snapshot: each workload's available replicas, then each one's restarts, so a stat
//              over one named workload reads its available replicas and follows a fix.
//   toEntries  k8s.logs `{ lines: [{ at, line }] }` and k8s.events
//              `{ events: [{ at, type, reason, message, object: { kind, namespace, name }, count }] }`,
//              both as time-ordered entries.
import type { LogEntry, RawSeries } from '../../model/shapes';
import { asArray, finiteNumber, isRecord } from '../shape-utils';

const MAX_RESOURCE_ITEMS = 10;

/** Accept either the `RawResult` envelope or its bare `raw`. */
function payloadOf(input: unknown): { raw: Record<string, unknown>; at?: string } | undefined {
  if (!isRecord(input)) return undefined;
  if (isRecord(input['raw']) && typeof input['operation'] === 'string') {
    const at = typeof input['fetchedAt'] === 'string' && Number.isFinite(Date.parse(input['fetchedAt'])) ? input['fetchedAt'] : undefined;
    return { raw: input['raw'], ...(at ? { at } : {}) };
  }
  return { raw: input };
}

function iso(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function kubernetesToSeries(input: unknown): RawSeries[] | undefined {
  const payload = payloadOf(input);
  if (payload && Array.isArray(payload.raw['workloads'])) return workloadSeries(payload.raw['workloads'], payload.at);
  if (!payload || !Array.isArray(payload.raw['items'])) return undefined;
  const t = payload.at ? new Date(payload.at).toISOString() : new Date().toISOString();
  const items = asArray(payload.raw['items'])
    .filter(isRecord)
    .map((item) => ({
      name: str(item['name']),
      namespace: str(item['namespace']),
      cpu: finiteNumber(item['cpuMillicores']),
      memory: finiteNumber(item['memoryBytes']),
    }))
    .filter((item): item is { name: string; namespace: string | undefined; cpu: number | undefined; memory: number | undefined } => !!item.name)
    .sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0))
    .slice(0, MAX_RESOURCE_ITEMS);
  const series: RawSeries[] = [];
  for (const item of items) {
    const label = item.namespace ? `${item.namespace}/${item.name}` : item.name;
    if (item.cpu !== undefined) series.push({ label: `${label} cpu`, unit: 'millicores', points: [{ t, v: item.cpu }] });
    if (item.memory !== undefined) series.push({ label: `${label} memory`, unit: 'bytes', points: [{ t, v: item.memory }] });
  }
  return series.length > 0 ? series : undefined;
}

// Found on production 2026-10-04: a stat Beacon built over `k8s.workloads.status` had no numbers to
// read and showed 0 replicas while the deployment was down and after it recovered alike.
function workloadSeries(workloads: unknown, at: string | undefined): RawSeries[] | undefined {
  const t = at ? new Date(at).toISOString() : new Date().toISOString();
  const items = asArray(workloads)
    .filter(isRecord)
    .map((w) => ({
      label: str(w['namespace']) ? `${str(w['namespace'])}/${str(w['name'])}` : str(w['name']),
      available: finiteNumber(w['available']),
      restarts: finiteNumber(w['restarts']),
    }))
    .filter((w): w is { label: string; available: number | undefined; restarts: number | undefined } => !!w.label)
    .slice(0, MAX_RESOURCE_ITEMS);
  const series: RawSeries[] = [];
  for (const w of items) if (w.available !== undefined) series.push({ label: `${w.label} available`, unit: 'replicas', points: [{ t, v: w.available }] });
  for (const w of items) if (w.restarts !== undefined) series.push({ label: `${w.label} restarts`, unit: 'restarts', points: [{ t, v: w.restarts }] });
  return series.length > 0 ? series : undefined;
}

export function kubernetesToEntries(input: unknown): LogEntry[] | undefined {
  const payload = payloadOf(input);
  if (!payload) return undefined;
  const out: LogEntry[] = [];
  if (Array.isArray(payload.raw['lines'])) {
    for (const row of asArray(payload.raw['lines'])) {
      if (!isRecord(row) || typeof row['line'] !== 'string') continue;
      const t = iso(row['at']);
      if (t) out.push({ t, line: row['line'] });
    }
  } else if (Array.isArray(payload.raw['events'])) {
    for (const row of asArray(payload.raw['events'])) {
      if (!isRecord(row)) continue;
      const t = iso(row['at']);
      if (!t) continue;
      const object = isRecord(row['object']) ? row['object'] : {};
      const kind = str(object['kind']);
      const namespace = str(object['namespace']);
      const name = str(object['name']);
      const target = [kind, [namespace, name].filter(Boolean).join('/')].filter(Boolean).join(' ');
      const count = finiteNumber(row['count']);
      const words = [str(row['type']), str(row['reason'])].filter(Boolean).join(' ');
      const message = str(row['message']) ?? '';
      const line = `${words}${target ? ` ${target}` : ''}: ${message}${count && count > 1 ? ` (x${count})` : ''}`.trim();
      const labels: Record<string, string> = {};
      for (const [key, value] of [
        ['type', str(row['type'])],
        ['reason', str(row['reason'])],
        ['kind', kind],
        ['namespace', namespace],
      ] as const) {
        if (value) labels[key] = value;
      }
      out.push({ t, line, ...(Object.keys(labels).length > 0 ? { labels } : {}) });
    }
  } else {
    return undefined;
  }
  out.sort((a, b) => a.t.localeCompare(b.t));
  return out.length > 0 ? out : undefined;
}
