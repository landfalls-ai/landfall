// loop/options.ts — the incident-loop's flags, parsed and checked before any
// stack is touched, and the plan of one iteration. Pure, so a typo in a flag
// fails in milliseconds with the valid values named, not twenty minutes into a
// run that quietly ignored it.
import type { Tier } from './summary';

export const TIERS: readonly Tier[] = ['t0', 't1', 't2', 't4'];

/** Tiers that put a model behind the run: Beacon on the local Ollama, which serves one inference at a time. */
export const MODEL_TIERS: ReadonlySet<Tier> = new Set<Tier>(['t1', 't2', 't4']);

/** `libs/simulation/src/scenarios/index.ts`: the scenarios the ingest trigger can fire. */
export const REGISTRY_SCENARIOS: readonly string[] = [
  'cloudfront-5xx',
  'payments-degraded',
  'db-pool-exhaustion',
  'queue-backlog',
  'cache-stampede',
  'adversarial-misleading',
];

/** The demo sandbox's playable cards today; the catalog route is asked at start, so a new card needs no edit here. */
export const PRACTICE_SCENARIOS: readonly string[] = ['one-bad-value', 'everything-is-red'];

export interface LoopOptions {
  tiers: Tier[];
  /** Registry keys for t1 and t2, practice keys for t4. */
  scenarios: string[];
  iterations: number;
  /** Path to a users file, passed to the harnesses as --users-file; absent means --users=3. */
  personas?: string;
  org: string;
  /** Every Nth iteration's rooms are resolved, the rest archived; 0 archives every room. */
  resolveEvery: number;
  baseline?: string;
  stopOn: 'fail' | 'never';
  keepLastRoom: boolean;
  observeTimeoutMs?: number;
  /** Extra collab plays to skip, on top of what each tier already skips. */
  skip: string[];
  /** Wall-clock cap for one child harness, so an unattended loop cannot hang on a wedged one. */
  childTimeoutMs: number;
  /** t1/t4: how long to wait for Beacon to conclude before reading timings and closing the room; 0 neither
   * starts nor waits for Beacon. Default: DIAGNOSIS_RUN_TIMEOUT_MS (600000) plus 60 s. */
  beaconTimeoutMs: number;
}

/** The org the harnesses already use for loop work: collab-alice owns it (she may own at most two organizations). */
export const DEFAULT_ORG = 'loop-smoke';

/** Beacon's own run budget (core-api's DIAGNOSIS_RUN_TIMEOUT_MS, 10 minutes unless this shell says otherwise) plus a minute. */
export function defaultBeaconTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const budget = Number(env['DIAGNOSIS_RUN_TIMEOUT_MS']);
  return (Number.isFinite(budget) && budget > 0 ? budget : 600_000) + 60_000;
}

const VALUE_FLAGS = [
  '--tiers',
  '--scenarios',
  '--iterations',
  '--personas',
  '--org',
  '--resolve-every',
  '--baseline',
  '--stop-on',
  '--observe-timeout',
  '--skip',
  '--child-timeout',
  '--beacon-timeout',
] as const;
const BOOLEAN_FLAGS = ['--keep-last-room'] as const;

function split(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function intValue(name: string, raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer of at least ${min}, got "${raw}"`);
  return n;
}

/** `--name=value` or `--name value`; a flag followed by another flag has no value. */
function readFlags(args: string[]): Map<string, string | true> {
  const known = new Set<string>([...VALUE_FLAGS, ...BOOLEAN_FLAGS]);
  const out = new Map<string, string | true>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument "${arg}"`);
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    if (!known.has(name)) throw new Error(`unknown flag ${name}; known flags: ${[...known].join(' ')}`);
    if ((BOOLEAN_FLAGS as readonly string[]).includes(name)) {
      out.set(name, true);
      continue;
    }
    if (eq >= 0) {
      out.set(name, arg.slice(eq + 1));
    } else if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) {
      out.set(name, args[i + 1]);
      i += 1;
    } else {
      throw new Error(`${name} needs a value`);
    }
  }
  return out;
}

export function parseOptions(args: string[]): LoopOptions {
  const flags = readFlags(args);
  const str = (name: string): string | undefined => {
    const v = flags.get(name);
    return typeof v === 'string' ? v : undefined;
  };

  const tiers = [...new Set(split(str('--tiers') ?? 't0'))] as Tier[];
  if (tiers.length === 0) throw new Error('--tiers is empty');
  for (const t of tiers) if (!TIERS.includes(t)) throw new Error(`unknown tier "${t}"; valid tiers: ${TIERS.join(', ')} (t3 is the attended pair-harness and is never looped)`);

  const scenarios = [...new Set(split(str('--scenarios')))];
  const registry = scenarios.filter((s) => REGISTRY_SCENARIOS.includes(s));
  const practice = scenarios.filter((s) => !REGISTRY_SCENARIOS.includes(s));
  if (tiers.includes('t1') || tiers.includes('t2')) {
    if (registry.length === 0) throw new Error(`t1 and t2 need --scenarios with at least one of: ${REGISTRY_SCENARIOS.join(', ')} (a model run is never started on a default scenario)`);
  }
  if (tiers.includes('t4') && practice.length === 0) {
    throw new Error(`t4 needs --scenarios with at least one demo sandbox card, e.g. ${PRACTICE_SCENARIOS.join(', ')}`);
  }
  // A key that no selected tier can use is a typo, not a spare.
  const usable = new Set<string>([...(tiers.includes('t1') || tiers.includes('t2') ? registry : []), ...(tiers.includes('t4') ? practice : [])]);
  const unused = scenarios.filter((s) => !usable.has(s));
  if (unused.length) {
    throw new Error(`--scenarios ${unused.join(', ')}: no selected tier can use ${unused.length === 1 ? 'it' : 'them'} (registry keys: ${REGISTRY_SCENARIOS.join(', ')}; sandbox cards go with t4)`);
  }

  const stopOn = (str('--stop-on') ?? 'never') as LoopOptions['stopOn'];
  if (stopOn !== 'fail' && stopOn !== 'never') throw new Error(`--stop-on must be fail or never, got "${stopOn}"`);
  const org = str('--org') ?? DEFAULT_ORG;
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(org)) throw new Error(`--org must be a lowercase slug, got "${org}"`);

  const observe = str('--observe-timeout');
  return {
    tiers,
    scenarios,
    iterations: intValue('--iterations', str('--iterations'), 1, 1),
    personas: str('--personas'),
    org,
    resolveEvery: intValue('--resolve-every', str('--resolve-every'), 1, 0),
    baseline: str('--baseline'),
    stopOn,
    keepLastRoom: flags.get('--keep-last-room') === true,
    observeTimeoutMs: observe === undefined ? undefined : intValue('--observe-timeout', observe, 0, 1),
    skip: split(str('--skip')),
    childTimeoutMs: intValue('--child-timeout', str('--child-timeout'), 30 * 60_000, 1),
    beaconTimeoutMs: intValue('--beacon-timeout', str('--beacon-timeout'), defaultBeaconTimeoutMs(), 0),
  };
}

export interface Step {
  tier: Tier;
  /** null for t0, which declares its own room. */
  scenario: string | null;
}

/** The rooms one iteration opens, in order. */
export function planIteration(o: Pick<LoopOptions, 'tiers' | 'scenarios'>): Step[] {
  const steps: Step[] = [];
  for (const tier of o.tiers) {
    if (tier === 't0') steps.push({ tier, scenario: null });
    else if (tier === 't4') for (const s of o.scenarios.filter((k) => !REGISTRY_SCENARIOS.includes(k))) steps.push({ tier, scenario: s });
    else for (const s of o.scenarios.filter((k) => REGISTRY_SCENARIOS.includes(k))) steps.push({ tier, scenario: s });
  }
  return steps;
}

export type EndMode = 'resolve' | 'archive' | 'keep';

/** How a room ends: resolved on every Nth iteration (the run feeds the postmortem and the second brain),
 * archived on the rest (it does not), and the loop's very last room is left open on request. */
export function endModeFor(iteration: number, o: Pick<LoopOptions, 'resolveEvery' | 'keepLastRoom'>, isLastRoom: boolean): EndMode {
  if (isLastRoom && o.keepLastRoom) return 'keep';
  return o.resolveEvery > 0 && iteration % o.resolveEvery === 0 ? 'resolve' : 'archive';
}

export function bearsModel(tiers: readonly Tier[]): boolean {
  return tiers.some((t) => MODEL_TIERS.has(t));
}
