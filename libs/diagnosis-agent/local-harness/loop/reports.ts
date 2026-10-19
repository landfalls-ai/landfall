// loop/reports.ts — turning what the existing harnesses write into the loop's
// own row pieces. Pure over parsed JSON (the caller reads the files), so the
// shapes are pinned by unit tests against hand-built fixtures.
//
//   collab harness   → <runDir>/report.json (a `Run` from ../report) and
//                      <runDir>/telemetry.json ({gate, joinMode, telemetry})
//   terminal harness → <runDir>/ledger.json ({gate, injections, leaks, ledger})
import type { Run } from '../report';
import type { CheckRow, DeliveryDigest } from './summary';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A collab/local `Run` reduced to the loop's check rows. A report without a
 * checks array is a harness fault and says so, rather than reading as zero checks. */
export function checksFromRun(run: Pick<Run, 'checks'>): CheckRow[] {
  if (!Array.isArray(run.checks)) throw new Error('report.json has no checks array');
  return run.checks.map((c) => ({
    id: c.id,
    verdict: c.verdict === 'pass' ? 'pass' : 'fail',
    shortfall: c.shortfall ?? null,
    durationMs: Number.isFinite(c.durationMs) ? c.durationMs : 0,
    genuineEvidence: c.genuineEvidence === true,
  }));
}

interface RawDelivery {
  play?: unknown;
  publisher?: unknown;
  visibleAt?: unknown;
  latencyMs?: unknown;
}

/** One digest per (play, publisher) with every observer's latency kept, from
 * telemetry.json's `rawDeliveries`. Observers that never saw the item count in
 * `observers` but add no latency, so a slow-to-never delivery shows as a gap
 * between `delivered` and `observers`, not as a flattering median. */
export function deliveriesFromTelemetry(doc: unknown): DeliveryDigest[] {
  const raw = isRecord(doc) && isRecord(doc['telemetry']) ? doc['telemetry']['rawDeliveries'] : undefined;
  if (!Array.isArray(raw)) return [];
  const groups = new Map<string, DeliveryDigest>();
  for (const r of raw as RawDelivery[]) {
    const play = String(r.play ?? '');
    const publisher = String(r.publisher ?? '');
    const key = `${play}\u0000${publisher}`;
    let d = groups.get(key);
    if (!d) {
      d = { play, publisher, observers: 0, delivered: 0, latenciesMs: [] };
      groups.set(key, d);
    }
    d.observers += 1;
    if (r.visibleAt !== null && r.visibleAt !== undefined) {
      d.delivered += 1;
      if (typeof r.latencyMs === 'number' && Number.isFinite(r.latencyMs)) d.latenciesMs.push(r.latencyMs);
    }
  }
  return [...groups.values()];
}

export interface TerminalParts {
  incidentId: string | null;
  checks: CheckRow[];
  timings: Record<string, number | null>;
  counts: Record<string, number>;
}

interface LedgerTotals {
  prompts?: number;
  permissionPrompts?: number;
  stopBlocks?: number;
  stopBlocksPlumbingOnly?: number;
  digests?: number;
  digestsPlumbingOnly?: number;
  questionsToHuman?: number;
  landfallCalls?: number;
  landfallLinesOnScreen?: number;
  handoffMs?: number | null;
}

interface LedgerInjection {
  id?: string;
  reachedSessionAt?: number | null;
  latencyToSessionMs?: number | null;
  latencyToHumanMs?: number | null;
}

const COUNT_KEYS = [
  'prompts',
  'permissionPrompts',
  'stopBlocks',
  'stopBlocksPlumbingOnly',
  'digests',
  'digestsPlumbingOnly',
  'questionsToHuman',
  'landfallCalls',
  'landfallLinesOnScreen',
] as const;

/** `terminal/index.ts` writes `ledger.json` as `{gate, injections, leaks, ledger}`.
 * The terminal harness has no pass/fail checks of its own, so the loop derives the
 * three things that can regress: a session happened, nothing from the investigator's
 * repository reached the room, and every injected item reached the session. The
 * interruption counts and delivery latencies ride along as numbers to diff. */
export function partsFromTerminalLedger(doc: unknown): TerminalParts {
  if (!isRecord(doc) || !isRecord(doc['ledger'])) throw new Error('ledger.json has no "ledger" object');
  const ledger = doc['ledger'];
  const turns = Array.isArray(ledger['turns']) ? ledger['turns'] : [];
  const injections = (Array.isArray(ledger['injections']) ? ledger['injections'] : []) as LedgerInjection[];
  const leaks = Array.isArray(doc['leaks']) ? doc['leaks'] : [];
  const totals = (isRecord(ledger['totals']) ? ledger['totals'] : {}) as LedgerTotals;
  const startedAt = Date.parse(String(ledger['startedAt'] ?? ''));
  const endedAt = Date.parse(String(ledger['endedAt'] ?? ''));
  const sessionMs = Number.isFinite(startedAt) && Number.isFinite(endedAt) ? Math.max(0, endedAt - startedAt) : 0;
  // The leak scan reads only the rows the session's own agent labelled `claude-code`
  // (terminal/room.ts roomLeaks), so a session that took turns but never called Landfall
  // wrote no such row and "no leaks" would hold of nothing. It needs both a turn and a
  // Landfall call before an empty scan means anything; a match is evidence either way.
  const landfallCalls = typeof totals.landfallCalls === 'number' ? totals.landfallCalls : 0;
  const scanned = turns.length > 0 && landfallCalls > 0;
  const leakShortfall =
    leaks.length > 0
      ? `${leaks.length} room event(s) carried the investigator's repository content`
      : scanned
        ? null
        : `the session shared nothing, so nothing was scanned (${turns.length} turn(s), ${landfallCalls} Landfall call(s))`;

  const checks: CheckRow[] = [
    {
      id: 'terminal-session-ran',
      verdict: turns.length > 0 ? 'pass' : 'fail',
      shortfall: turns.length > 0 ? null : 'the coding-agent session recorded no turns',
      durationMs: sessionMs,
      genuineEvidence: turns.length > 0,
    },
    {
      id: 'terminal-no-workspace-leak',
      verdict: leakShortfall === null ? 'pass' : 'fail',
      shortfall: leakShortfall,
      durationMs: 0,
      genuineEvidence: leaks.length > 0 || scanned,
    },
  ];
  if (injections.length > 0) {
    const missed = injections.filter((i) => i.reachedSessionAt === null || i.reachedSessionAt === undefined).map((i) => String(i.id ?? '?'));
    checks.push({
      id: 'terminal-injections-reached',
      verdict: missed.length === 0 ? 'pass' : 'fail',
      shortfall: missed.length === 0 ? null : `never reached the session: ${missed.join(', ')}`,
      durationMs: 0,
      genuineEvidence: true,
    });
  }

  const timings: Record<string, number | null> = { handoffMs: totals.handoffMs ?? null };
  for (const i of injections) {
    const id = String(i.id ?? '?');
    timings[`inject-${id}-toSessionMs`] = i.latencyToSessionMs ?? null;
    timings[`inject-${id}-toHumanMs`] = i.latencyToHumanMs ?? null;
  }
  const counts: Record<string, number> = {};
  for (const k of COUNT_KEYS) {
    const v = totals[k];
    if (typeof v === 'number' && Number.isFinite(v)) counts[k] = v;
  }
  const incidentId = typeof ledger['incidentId'] === 'string' ? ledger['incidentId'] : null;
  return { incidentId, checks, timings, counts };
}
