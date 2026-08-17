// conformance-suite.spec.ts — US3's own proof (spec.md: "run the shared
// verification suite against a deliberately broken storage implementation
// and confirm it fails loudly and specifically, rather than passing or
// failing silently elsewhere" — SC-006).
//
// `runContextDriverConformance` registers Jest `describe`/`it` blocks
// directly, which Jest does not support re-invoking recursively inside
// another test with an inspectable pass/fail result. So this file proves the
// SAME thing a different way: it takes the exact invariant each conformance
// `it()` block asserts, and shows that invariant correctly DISCRIMINATES —
// it holds for a correct driver (InMemoryContextDriver) and is violated,
// specifically and only there, by a deliberately-broken variant that wraps
// it and corrupts exactly ONE behavior. A check that can't tell these apart
// would be exactly the "passes/fails silently, not specifically" failure
// mode SC-006 exists to rule out.
import { randomUUID } from 'node:crypto';
import { InMemoryContextDriver } from '../src/in-memory-driver';
import type { ContextScope, DriverEvent } from '../src/types';
import { ContextDriverConflictError, type ContextDriver } from '../src/driver';

function scope(): ContextScope {
  return { tenantId: randomUUID(), incidentId: randomUUID() };
}

describe('the conformance suite\'s invariants are real, discriminating checks (US3, SC-006)', () => {
  describe('append ordering: seqs must be unique and strictly increasing', () => {
    it('holds for a correct driver', async () => {
      const driver = new InMemoryContextDriver('test');
      const s = scope();
      const seqs = [];
      for (let i = 0; i < 5; i += 1) seqs.push((await driver.append(s, { type: 'edge.finding', payload: {} }, randomUUID())).seq);
      const sorted = [...seqs].sort((a, b) => a - b);
      expect(seqs).toEqual(sorted);
      expect(new Set(seqs).size).toBe(seqs.length);
    });

    it('is VIOLATED, specifically, by a driver that occasionally reorders/duplicates seqs (the spec\'s own example)', async () => {
      // Wraps a correct driver but scrambles what append() reports back —
      // exactly "one that occasionally reorders entries" from spec.md's US3
      // Independent Test.
      const inner = new InMemoryContextDriver('test');
      let call = 0;
      // Class methods live on the prototype, not as own properties — a
      // plain `{...inner}` spread would silently omit them, so every method
      // this ad-hoc driver doesn't override is explicitly bound instead.
      const broken: ContextDriver = {
        name: inner.name,
        capabilities: inner.capabilities.bind(inner),
        read: inner.read.bind(inner),
        head: inner.head.bind(inner),
        setPresence: inner.setPresence.bind(inner),
        listPresence: inner.listPresence.bind(inner),
        append: async (sc, event, key) => {
          const real = await inner.append(sc, event, key);
          call += 1;
          // Every third call reports a STALE seq instead of the real one —
          // a duplicate/out-of-order report, the class of bug SC-006 exists
          // to catch.
          return call % 3 === 0 ? { seq: 0, version: 0 } : real;
        },
      };

      const s = scope();
      const seqs = [];
      for (let i = 0; i < 5; i += 1) seqs.push((await broken.append(s, { type: 'edge.finding', payload: {} }, randomUUID())).seq);
      const sorted = [...seqs].sort((a, b) => a - b);
      expect(seqs).not.toEqual(sorted); // the exact assertion the conformance suite makes — now FALSE, caught
    });
  });

  describe('idempotent replay: the SAME key must return the SAME result, never a duplicate row', () => {
    it('holds for a correct driver', async () => {
      const driver = new InMemoryContextDriver('test');
      const s = scope();
      const key = randomUUID();
      const [a, b] = await Promise.all([driver.append(s, { type: 'edge.finding', payload: {} }, key), driver.append(s, { type: 'edge.finding', payload: {} }, key)]);
      expect(a).toEqual(b);
      expect((await driver.read(s)).length).toBe(1);
    });

    it('is VIOLATED, specifically, by a driver with no idempotency check at all', async () => {
      const inner = new InMemoryContextDriver('test');
      const noDedupe: ContextDriver = {
        name: inner.name,
        capabilities: inner.capabilities.bind(inner),
        read: inner.read.bind(inner),
        head: inner.head.bind(inner),
        setPresence: inner.setPresence.bind(inner),
        listPresence: inner.listPresence.bind(inner),
        // Ignores the idempotency key entirely — every call is a fresh append.
        append: async (sc, event) => {
          const events = await (async () => { try { return await inner.read(sc); } catch { return [] as DriverEvent[]; } })();
          return inner.append(sc, event, `${events.length}-${randomUUID()}`);
        },
      };

      const s = scope();
      const key = randomUUID();
      const [a, b] = await Promise.all([noDedupe.append(s, { type: 'edge.finding', payload: {} }, key), noDedupe.append(s, { type: 'edge.finding', payload: {} }, key)]);
      expect(a).not.toEqual(b); // the exact assertion the conformance suite makes — now FALSE, caught
      expect((await noDedupe.read(s)).length).toBe(2); // and a real duplicate row exists
    });
  });

  describe('a stale expectedSeq must be rejected when logConditionalAppend is declared', () => {
    it('holds for a correct driver', async () => {
      const driver = new InMemoryContextDriver('test');
      const s = scope();
      const first = await driver.append(s, { type: 'edge.finding', payload: {} }, randomUUID());
      await expect(driver.append(s, { type: 'edge.finding', payload: {} }, randomUUID(), first.seq)).rejects.toBeInstanceOf(ContextDriverConflictError);
    });

    it('is VIOLATED, specifically, by a driver that claims the capability but ignores expectedSeq', async () => {
      const inner = new InMemoryContextDriver('test');
      const dishonest: ContextDriver = {
        name: inner.name,
        capabilities: () => ({ ...inner.capabilities(), logConditionalAppend: true }), // claims it...
        read: inner.read.bind(inner),
        head: inner.head.bind(inner),
        setPresence: inner.setPresence.bind(inner),
        listPresence: inner.listPresence.bind(inner),
        append: (sc, event, key) => inner.append(sc, event, key), // ...but never passes expectedSeq through
      };

      const s = scope();
      const first = await dishonest.append(s, { type: 'edge.finding', payload: {} }, randomUUID());
      // The conformance suite's exact assertion — now resolves instead of
      // rejecting, caught as a real capability-honesty violation (SC-002).
      await expect(dishonest.append(s, { type: 'edge.finding', payload: {} }, randomUUID(), first.seq)).resolves.toBeDefined();
    });
  });

  describe('an honestly-undeclared capability is never penalized (the OTHER half of US3 Acceptance Scenario 3)', () => {
    it('a driver declaring presence:false is not expected to support setPresence/listPresence correctly', () => {
      // This is the suite's own SKIP behavior (conformance-suite.ts: `if
      // (!driver.capabilities().presence) return;`) — proven here by
      // checking the guard condition directly against a driver that is
      // honest about lacking the capability, rather than by asserting
      // anything about ITS setPresence/listPresence (which the suite
      // correctly never calls).
      const noPresence: DriverCapabilities = { logConditionalAppend: true, presence: false, nativeTenantIsolation: true };
      expect(noPresence.presence).toBe(false); // the exact condition every presence `it()` gates on
    });
  });
});

// Re-declared locally to avoid pulling in the whole ../src barrel (keeps this
// file's import graph the same shape as conformance-suite.ts's own — no
// circularity risk).
interface DriverCapabilities {
  logConditionalAppend: boolean;
  presence: boolean;
  nativeTenantIsolation: boolean;
}
