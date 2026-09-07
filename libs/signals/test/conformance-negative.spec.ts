// conformance-negative.spec.ts, 20260906-204144-data-source-sdk (T069, spec US6 scenarios 1
// and 2): the conformance suite is only a contract if a broken source FAILS it, by name.
// This spec builds a deliberately broken plugin (an advertised operation its invoke does
// not handle; a windowed operation whose descriptor carries no window although one is
// registered for it) and runs `sourceConformance` against it under a captured runner, so
// the suite's own `describe`/`it` calls land in a list this spec then executes and
// inspects. What is asserted is the violation text: each failure names the operation.
//
// Captured rather than run under Jest directly because a failing `it` inside the real
// runner would fail THIS spec; the suite reads `describe`/`it` off the global scope at
// call time (see the `declare const` block in `testing/conformance.ts`), which is what
// makes the temporary override possible.
import { sourceConformance } from '../src/testing/conformance';
import { registerWindows } from '../src/model/window';
import type { OperationDescriptor, RawResult, TenantContext } from '../src/model/raw';
import type { SourcePlugin } from '../src/plugins/plugin';

const BROKEN_SOURCE = 'conformance-broken';

/** Advertises three operations; handles one. `windowed` is registered with a window it does not declare. */
class BrokenPlugin implements SourcePlugin {
  readonly source = BROKEN_SOURCE;

  operations(): OperationDescriptor[] {
    return [
      { operation: 'handled', kind: 'metrics', description: 'works', params: {} },
      { operation: 'ghost', kind: 'metrics', description: 'advertised, never handled', params: {} },
      { operation: 'windowed', kind: 'metrics', description: 'registered window, no declaration', params: { start: '', end: '' } },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    if (operation !== 'handled') throw new Error(`Unknown ${this.source} operation: ${operation}`);
    return { source: this.source, operation, params, fetchedAt: new Date().toISOString(), raw: { ok: true } };
  }
}

interface CapturedTest {
  name: string;
  fn: () => void | Promise<void>;
}

type Runner = { describe: unknown; it: unknown };

/** Run `register` with `describe`/`it` swapped for collectors; restore the real ones after. */
function capture(register: () => void): CapturedTest[] {
  const g = globalThis as unknown as Runner;
  const saved = { describe: g.describe, it: g.it };
  const tests: CapturedTest[] = [];
  g.describe = (_name: string, body: () => void) => body();
  g.it = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };
  try {
    register();
  } finally {
    g.describe = saved.describe;
    g.it = saved.it;
  }
  return tests;
}

async function failuresOf(tests: CapturedTest[]): Promise<Map<string, string>> {
  const failures = new Map<string, string>();
  for (const t of tests) {
    try {
      await t.fn();
    } catch (error) {
      failures.set(t.name, error instanceof Error ? error.message : String(error));
    }
  }
  return failures;
}

describe('conformance suite against a deliberately broken source (20260906-204144-data-source-sdk, T069)', () => {
  beforeAll(() => {
    // Scenario 2's precondition: the platform knows `windowed` takes a window, the
    // plugin's descriptor does not say so.
    registerWindows(BROKEN_SOURCE, { windowed: { start: 'start', end: 'end', format: 'iso' } });
  });

  it('fails naming an advertised operation the invoke does not handle (US6 scenario 1)', async () => {
    const tests = capture(() =>
      sourceConformance('broken', () => new BrokenPlugin(), {
        invoke: { handled: { params: {} }, ghost: { params: {} } },
      }),
    );
    const failures = await failuresOf(tests);
    const invokeFailure = [...failures.values()].find((m) => m.includes('operation "ghost"'));
    expect(invokeFailure).toBeDefined();
    expect(invokeFailure).toMatch(/advertised but invoke rejected its fixture/);
    // The handled operation is not blamed.
    expect([...failures.values()].some((m) => m.includes('operation "handled"'))).toBe(false);
  });

  it('fails naming a windowed operation whose descriptor carries no window (US6 scenario 2)', async () => {
    const tests = capture(() => sourceConformance('broken', () => new BrokenPlugin(), { invoke: { handled: { params: {} } } }));
    const failures = await failuresOf(tests);
    const windowFailure = [...failures.values()].find((m) => m.includes('operation "windowed"'));
    expect(windowFailure).toBeDefined();
    expect(windowFailure).toMatch(/registered window but the descriptor carries none/);
  });

  it('the suite still registers its checks under the real runner shape (one describe, several its)', () => {
    const tests = capture(() => sourceConformance('broken', () => new BrokenPlugin(), { invoke: {} }));
    expect(tests.length).toBeGreaterThanOrEqual(7);
    expect(tests.map((t) => t.name)).toEqual(expect.arrayContaining([expect.stringContaining('invokes every advertised operation')]));
  });
});
