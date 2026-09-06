// conformance.ts, 20260906-204144-data-source-sdk (research R9): the one test suite every
// source runs, bundled or third-party. `sourceConformance(name, factory, fixtures)` emits a
// `describe` block against whatever test runner exposes `describe`/`it` globals (Jest here);
// the checks themselves use plain assertions so this file carries no runtime dependency on
// a test framework and compiles wherever `@landfall/signals` is imported.
//
// What it asserts is the kind contract, not provider behavior: every advertised operation
// has a valid `kind`; a `canonical` marker only appears on a kind the plugin implements as
// a capability; every windowed operation names its window params and agrees with the
// static `windowDescriptorFor` lookup; advertised operations invoke (against a fixture) or
// reject with a typed Error; an unknown operation rejects; declared capabilities are wired
// and their shape adapters produce monotonic, ISO-timestamped output on the recorded raw
// payloads; and, when an integration adapter is supplied, an empty configuration is refused
// (fails closed). Fixtures are plain values so a later phase can pass recorded provider
// payloads verbatim.

import type { OperationDescriptor, TenantContext } from '../model/raw';
import { SOURCE_KINDS } from '../model/raw';
import { applyWindow, windowDescriptorFor } from '../model/window';
import { isLogsSource, isMetricsSource } from '../plugins/kinds';
import type { SourcePlugin } from '../plugins/plugin';

// The runner's globals, declared locally so this module type-checks without `@types/jest`
// (module-scoped declarations shadow the real globals when they are present).
declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void | Promise<void>) => void;

/** One recorded call: the params to send and, optionally, the raw payload expected back. */
export interface ConformanceInvokeFixture {
  params: Record<string, unknown>;
  /** When present, `invoke()` must return exactly this as `raw`. */
  raw?: unknown;
}

/** The minimal adapter port the fail-closed check needs; structurally matches `IntegrationAdapter`. */
export interface ConformanceAdapter {
  verify(config: Record<string, unknown>, ctx: { tenantId: string }): Promise<{ ok: boolean }>;
}

/** A fixture value, or a thunk producing one (for payloads a test builds at run time). */
export type Fixture<T> = T | (() => T | Promise<T>);

export interface ConformanceFixtures {
  /** Per-operation recorded calls; an operation without one is invoked with `{}` and may reject. */
  invoke: Record<string, ConformanceInvokeFixture>;
  /** A recorded raw payload of the metrics `range` operation, for `toSeries`. */
  metricsRaw?: Fixture<unknown>;
  /** A recorded raw payload of the logs `range` operation, for `toEntries`. */
  logsRaw?: Fixture<unknown>;
  /** The source's integration adapter, when it has one; enables the fail-closed check. */
  adapter?: ConformanceAdapter;
  /** The tenant context every call is made under. */
  ctx?: TenantContext;
}

export type SourceFactory = () => SourcePlugin | Promise<SourcePlugin>;

const DEFAULT_CTX: TenantContext = { tenantId: 'conformance', actorId: 'conformance' };
const BOUNDS = { fromMs: Date.parse('2026-01-01T00:00:00Z'), toMs: Date.parse('2026-01-01T01:00:00Z') };
const CANONICAL_BY_KIND: Record<string, readonly string[]> = {
  metrics: ['list', 'range'],
  logs: ['streams', 'range'],
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`conformance: ${message}`);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    return (
      deepEqual(ka, kb) &&
      ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    );
  }
  return false;
}

async function resolveFixture<T>(fixture: Fixture<T> | undefined): Promise<T | undefined> {
  if (fixture === undefined) return undefined;
  return typeof fixture === 'function' ? await (fixture as () => T | Promise<T>)() : fixture;
}

function isIso(t: unknown): t is string {
  return typeof t === 'string' && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t;
}

function assertMonotonic(times: string[], what: string): void {
  for (let i = 1; i < times.length; i += 1) {
    assert(times[i - 1] <= times[i], `${what} not sorted ascending at index ${i} (${times[i - 1]} > ${times[i]})`);
  }
}

/** The `describe` block every source runs. */
export function sourceConformance(name: string, factory: SourceFactory, fixtures: ConformanceFixtures): void {
  const ctx = fixtures.ctx ?? DEFAULT_CTX;

  describe(`source conformance: ${name}`, () => {
    it('advertises at least one operation, each with a unique name and a valid kind', async () => {
      const plugin = await factory();
      const ops = plugin.operations();
      assert(typeof plugin.source === 'string' && plugin.source.length > 0, 'plugin.source must be a non-empty string');
      assert(ops.length > 0, 'operations() must advertise at least one operation');
      const seen = new Set<string>();
      for (const d of ops) {
        assert(typeof d.operation === 'string' && d.operation.length > 0, 'descriptor.operation must be a non-empty string');
        assert(!seen.has(d.operation), `operation "${d.operation}" advertised twice`);
        seen.add(d.operation);
        assert(SOURCE_KINDS.includes(d.kind), `operation "${d.operation}" has invalid kind "${String(d.kind)}"`);
        assert(typeof d.description === 'string', `operation "${d.operation}" has no description`);
        assert(typeof d.params === 'object' && d.params !== null, `operation "${d.operation}" has no params map`);
      }
    });

    it('marks canonical operations only on a kind the plugin implements as a capability', async () => {
      const plugin = await factory();
      const hasMetrics = isMetricsSource(plugin);
      const hasLogs = isLogsSource(plugin);
      for (const d of plugin.operations()) {
        if (d.canonical === undefined) continue;
        const allowed = CANONICAL_BY_KIND[d.kind] ?? [];
        assert(allowed.includes(d.canonical), `operation "${d.operation}" (kind ${d.kind}) cannot be canonical "${d.canonical}"`);
        if (d.kind === 'metrics') assert(hasMetrics, `operation "${d.operation}" is canonical metrics but the plugin has no metrics capability`);
        if (d.kind === 'logs') assert(hasLogs, `operation "${d.operation}" is canonical logs but the plugin has no logs capability`);
      }
    });

    it('names its window params on every windowed operation and agrees with the static lookup', async () => {
      const plugin = await factory();
      for (const d of plugin.operations()) {
        const registered = windowDescriptorFor(plugin.source, d.operation);
        if (registered === undefined && d.window === undefined) continue;
        assert(d.window !== undefined, `operation "${d.operation}" has a registered window but the descriptor carries none`);
        assert(registered !== undefined, `operation "${d.operation}" carries a window that is not registered for source "${plugin.source}"`);
        assert(deepEqual(d.window, registered), `operation "${d.operation}": descriptor window differs from the registered one`);
        const paramNames = Object.keys(d.params);
        assert(paramNames.includes(d.window.start), `operation "${d.operation}" window start "${d.window.start}" is not an advertised param`);
        assert(paramNames.includes(d.window.end), `operation "${d.operation}" window end "${d.window.end}" is not an advertised param`);
        if (d.window.step) assert(paramNames.includes(d.window.step), `operation "${d.operation}" window step "${d.window.step}" is not an advertised param`);
        const encoded = applyWindow(d.window, {}, BOUNDS);
        assert(encoded[d.window.start] !== undefined && encoded[d.window.end] !== undefined, `operation "${d.operation}": applyWindow produced no bounds`);
      }
    });

    it('invokes every advertised operation with its fixture, or rejects with an Error without one', async () => {
      const plugin = await factory();
      for (const d of plugin.operations()) {
        const fixture = fixtures.invoke[d.operation];
        if (fixture) {
          // T069: a fixture is the author's statement that this call is handled, so a
          // rejection here is the violation spec US6 scenario 1 names (an advertised
          // operation the invoke does not handle), reported with the operation's name.
          let result: Awaited<ReturnType<SourcePlugin['invoke']>>;
          try {
            result = await plugin.invoke(d.operation, fixture.params, ctx);
          } catch (error) {
            throw new Error(
              `conformance: operation "${d.operation}" is advertised but invoke rejected its fixture: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          assert(result.source === plugin.source, `operation "${d.operation}": envelope.source "${result.source}" is not "${plugin.source}"`);
          assert(result.operation === d.operation, `operation "${d.operation}": envelope.operation is "${result.operation}"`);
          assert(deepEqual(result.params, fixture.params), `operation "${d.operation}": envelope.params do not echo the request`);
          assert(isIso(result.fetchedAt), `operation "${d.operation}": fetchedAt is not ISO 8601`);
          assert('raw' in result, `operation "${d.operation}": envelope has no raw slot`);
          if (fixture.raw !== undefined) {
            assert(deepEqual(result.raw, fixture.raw), `operation "${d.operation}": raw differs from the fixture`);
          }
          continue;
        }
        try {
          const result = await plugin.invoke(d.operation, {}, ctx);
          assert(result.source === plugin.source && result.operation === d.operation, `operation "${d.operation}": malformed envelope`);
        } catch (error) {
          assert(error instanceof Error, `operation "${d.operation}" rejected with a non-Error value`);
        }
      }
    });

    it('rejects an unknown operation with an Error, never a healthy-looking result', async () => {
      const plugin = await factory();
      let threw: unknown;
      try {
        await plugin.invoke('__conformance_unknown_operation__', {}, ctx);
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof Error, 'unknown operation must reject with an Error');
    });

    it('wires a declared metrics capability to metrics descriptors and a monotonic toSeries', async () => {
      const plugin = await factory();
      if (!isMetricsSource(plugin)) return;
      const ops = plugin.operations();
      assert(ops.some((d) => d.kind === 'metrics'), 'metrics capability declared but no descriptor has kind "metrics"');
      assert(typeof plugin.metrics.window === 'object', 'metrics.window must be a WindowSpec');
      const range = ops.find((d) => d.kind === 'metrics' && d.canonical === 'range');
      if (range?.window) assert(deepEqual(range.window, plugin.metrics.window), 'metrics.window differs from the canonical range descriptor window');
      const raw = await resolveFixture(fixtures.metricsRaw);
      if (raw === undefined || !plugin.metrics.toSeries) return;
      const series = plugin.metrics.toSeries(raw);
      assert(Array.isArray(series) && series.length > 0, 'toSeries returned nothing for the metrics fixture');
      for (const s of series) {
        assert(typeof s.label === 'string', 'series.label must be a string');
        for (const p of s.points) {
          assert(isIso(p.t), `series "${s.label}": point t "${String(p.t)}" is not ISO 8601`);
          assert(Number.isFinite(p.v), `series "${s.label}": point v is not finite`);
        }
        assertMonotonic(s.points.map((p) => p.t), `series "${s.label}" points`);
      }
    });

    it('wires a declared logs capability to logs descriptors and a monotonic toEntries', async () => {
      const plugin = await factory();
      if (!isLogsSource(plugin)) return;
      const ops = plugin.operations();
      assert(ops.some((d) => d.kind === 'logs'), 'logs capability declared but no descriptor has kind "logs"');
      assert(typeof plugin.logs.window === 'object', 'logs.window must be a WindowSpec');
      const range = ops.find((d) => d.kind === 'logs' && d.canonical === 'range');
      if (range?.window) assert(deepEqual(range.window, plugin.logs.window), 'logs.window differs from the canonical range descriptor window');
      const raw = await resolveFixture(fixtures.logsRaw);
      if (raw === undefined || !plugin.logs.toEntries) return;
      const entries = plugin.logs.toEntries(raw);
      assert(Array.isArray(entries) && entries.length > 0, 'toEntries returned nothing for the logs fixture');
      for (const e of entries) {
        assert(isIso(e.t), `entry t "${String(e.t)}" is not ISO 8601`);
        assert(typeof e.line === 'string', 'entry.line must be a string');
      }
      assertMonotonic(entries.map((e) => e.t), 'log entries');
    });

    it('refuses an empty configuration through its integration adapter (fails closed)', async () => {
      if (!fixtures.adapter) return;
      const result = await fixtures.adapter.verify({}, { tenantId: ctx.tenantId });
      assert(result.ok === false, 'adapter.verify({}) must not report ok');
    });
  });
}

/** Re-exported for callers that build fixtures from a plugin's own listing. */
export type { OperationDescriptor as ConformanceDescriptor };
