// conformance-suite.ts — the CXI-1 driver-agnostic conformance battery
// (research.md R6; contracts/cxi-driver-interface.md is the behavioral spec
// this file turns into assertions). One `it()` per required behavior, never
// one aggregate check (FR-010/SC-006) — mirrors CSI's own `csi-sanity`
// precedent. Runs against BOTH shipped drivers via two thin spec files:
// libs/cxi/test/in-memory-driver.conformance.spec.ts and core-api's
// postgres-context-driver.conformance.spec.ts.
//
// Ordering/density assertions are BASELINE-RELATIVE, never absolute (research.md
// R6's own correction): a driver's `read()`/`head()` can legitimately see
// events this suite's own `append()` calls never produced (another domain
// writing into the same Postgres-backed scope), so "the first append has seq
// 0" is never asserted — only "N appends made back-to-back from a freshly-
// read baseline produce N strictly-increasing, unique seqs."
// Import from the concrete modules, not the package barrel (../src/index.ts)
// — the barrel re-exports THIS file, so importing it here would be circular.
import type { ContextDriver } from '../src/driver';
import type { ContextScope } from '../src/types';

/** What a spec file wires up per driver — scope creation is driver-specific
 * (Postgres needs a REAL incident row; in-memory creates one implicitly on
 * first write — contracts doc's own "created implicitly on first write"),
 * so the suite asks for scopes rather than assuming how to make one. */
export interface ConformanceHarness {
  readonly driver: ContextDriver;
  /** A fresh, valid scope nothing has written to yet — a NEW one per call, so
   * tests never interfere with each other. */
  freshScope(): Promise<ContextScope> | ContextScope;
  /** Given a scope `freshScope()` returned, a scope with the SAME incidentId
   * under a DIFFERENT (but real, for a driver that has a notion of "real")
   * tenantId — the cross-tenant refusal battery (SC-004). */
  crossTenantScope(scope: ContextScope): Promise<ContextScope> | ContextScope;
}

function human(seqSuffix: number): { type: string; payload: Record<string, unknown> } {
  return { type: 'edge.finding', payload: { text: `conformance event ${seqSuffix}` } };
}

export function runContextDriverConformance(getHarness: () => Promise<ConformanceHarness> | ConformanceHarness): void {
  const harness = async (): Promise<ConformanceHarness> => getHarness();

  describe('CXI-1 conformance', () => {
    it('append() returns strictly-increasing, unique seqs across a batch made from one baseline', async () => {
      const { driver, freshScope } = await harness();
      const scope = await freshScope();

      const results = [];
      for (let i = 0; i < 5; i += 1) {
        results.push(await driver.append(scope, human(i), `k-${i}-${Math.random()}`));
      }

      const seqs = results.map((r) => r.seq);
      const sorted = [...seqs].sort((a, b) => a - b);
      expect(seqs).toEqual(sorted); // already in increasing order as appended
      expect(new Set(seqs).size).toBe(seqs.length); // all unique
      for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
      // AppendResult.version === seq at the driver level (data-model.md).
      for (const r of results) expect(r.version).toBe(r.seq);
    });

    it('idempotent replay: N concurrent append() calls sharing one key resolve to exactly one winner (SC-003)', async () => {
      const { driver, freshScope } = await harness();
      const scope = await freshScope();
      const key = `shared-key-${Math.random()}`;

      const results = await Promise.all(Array.from({ length: 8 }, () => driver.append(scope, human(0), key)));

      const uniqueSeqs = new Set(results.map((r) => r.seq));
      expect(uniqueSeqs.size).toBe(1); // every call agrees on the same {seq, version}
      const uniqueVersions = new Set(results.map((r) => r.version));
      expect(uniqueVersions.size).toBe(1);

      // Exactly ONE durable row exists for this key — not one per caller.
      const events = await driver.read(scope);
      const matching = events.filter((e) => e.payload['text'] === human(0).payload['text']);
      expect(matching.length).toBe(1);
    });

    it('a repeat call with the same key, even with a different payload, returns the ORIGINAL result and does not create a second row', async () => {
      const { driver, freshScope } = await harness();
      const scope = await freshScope();
      const key = `replay-key-${Math.random()}`;

      const first = await driver.append(scope, human(1), key);
      const second = await driver.append(scope, { type: 'edge.hypothesis', payload: { statement: 'a totally different payload' } }, key);

      expect(second).toEqual(first);
      const events = await driver.read(scope);
      expect(events.filter((e) => (e.seq ?? -1) === first.seq).length).toBe(1);
      expect(events.find((e) => (e.seq ?? -1) === first.seq)?.type).toBe('edge.finding'); // the ORIGINAL payload, not the replay's
    });

    it('a stale expectedSeq is rejected distinguishably, when the driver declares logConditionalAppend', async () => {
      const { driver, freshScope } = await harness();
      if (!driver.capabilities().logConditionalAppend) return; // honestly-undeclared capability — skip, never fail (US3 Acceptance Scenario 3)
      const scope = await freshScope();

      const first = await driver.append(scope, human(2), `cond-${Math.random()}`);
      // first.seq is now STALE — the log has already moved past it (this IS
      // the event at that seq). The correct next expectedSeq is first.seq+1;
      // passing first.seq itself is what "stale" means here.
      await expect(driver.append(scope, human(3), `cond-2-${Math.random()}`, first.seq)).rejects.toMatchObject({ name: 'ContextDriverConflictError' });
    });

    it('a CORRECT expectedSeq (head + 1) is accepted — added post-merge (Fable review): the rejection test above alone cannot distinguish a driver that honors expectedSeq from one that rejects every conditional append', async () => {
      const { driver, freshScope } = await harness();
      if (!driver.capabilities().logConditionalAppend) return;
      const scope = await freshScope();

      const first = await driver.append(scope, human(2), `cond-ok-${Math.random()}`);
      const second = await driver.append(scope, human(3), `cond-ok-2-${Math.random()}`, first.seq + 1);
      expect(second.seq).toBe(first.seq + 1);
    });

    it("head().seq/version never decrease across calls and are unaffected by setPresence()", async () => {
      const { driver, freshScope } = await harness();
      if (!driver.capabilities().presence) return;
      const scope = await freshScope();

      // Establish the scope with a real append first — a driver is not
      // required to answer head() for a scope NOTHING has ever written to
      // (a genuinely fresh scope may legitimately not exist yet; see the
      // cross-tenant test below for the refusal case this baseline is NOT
      // testing). The property under test is relative: head() only ever
      // moves forward, and presence never moves it.
      await driver.append(scope, human(4), `head-baseline-${Math.random()}`);
      const baseline = await driver.head(scope);

      await driver.append(scope, human(4), `head-${Math.random()}`);
      const afterAppend = await driver.head(scope);
      expect(afterAppend.seq).toBeGreaterThan(baseline.seq);

      await driver.setPresence(scope, presenceRecord(), 60_000);
      const afterPresence = await driver.head(scope);
      expect(afterPresence.seq).toBe(afterAppend.seq); // presence never advances head()
      expect(afterPresence.version).toBe(afterAppend.version);
    });

    it('presence appears before TTL and is gone after it', async () => {
      const { driver, freshScope } = await harness();
      if (!driver.capabilities().presence) return;
      const scope = await freshScope();
      const record = presenceRecord();

      await driver.setPresence(scope, record, 50);
      const immediate = await driver.listPresence(scope);
      expect(immediate.some((p) => p.humanActorId === record.humanActorId)).toBe(true);

      await new Promise((r) => setTimeout(r, 120));
      const later = await driver.listPresence(scope);
      expect(later.some((p) => p.humanActorId === record.humanActorId)).toBe(false);
    });

    it('a cross-tenant read/head is refused by a NATIVELY-isolating driver (SC-004)', async () => {
      // Deliberately conditional on nativeTenantIsolation, corrected against
      // an earlier draft that asserted this unconditionally (found by running
      // this suite against InMemoryContextDriver, not caught by the doc
      // review — that pass reviewed the design, not the running code). A
      // driver honestly declaring `nativeTenantIsolation: false` (research.md
      // R5) has NO ground truth to refuse against: it cannot tell "a
      // legitimately new incident's first write" apart from "a wrong-tenant
      // guess at someone else's incidentId" — that is EXACTLY the point of
      // declaring the capability false, and FR-012's guarantee for such a
      // driver is that the APPLICATION layer (RoomStateService) never
      // constructs a wrong scope in the first place, not that the bare
      // driver call refuses one it is handed directly. Proven instead by:
      // (a) this test, for the ONE driver that claims otherwise; (b) a
      // dedicated Postgres-RLS adversarial integration test (US2, T024);
      // (c) the platform's existing tenant-resolution/session-auth guarantee
      // that a caller cannot address another org's incident by slug at all
      // (spec.md Assumptions — "the existing multi-tenant isolation
      // mechanism... remains the source of truth").
      const { driver, freshScope, crossTenantScope } = await harness();
      if (!driver.capabilities().nativeTenantIsolation) return;
      const scope = await freshScope();
      await driver.append(scope, human(5), `xt-${Math.random()}`);
      const wrongTenant = await crossTenantScope(scope);

      await expect(driver.read(wrongTenant)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
      await expect(driver.head(wrongTenant)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
      await expect(driver.append(wrongTenant, human(6), `xt-2-${Math.random()}`)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
    });

    it('capabilities().nativeTenantIsolation is declared honestly (US2 Acceptance Scenario 2)', async () => {
      const { driver } = await harness();
      // No assertion on the VALUE here (each driver declares its own truth) —
      // this just proves the field exists and is a boolean, so a reviewer can
      // rely on it per SC-002 ("determine capabilities from a single
      // structured declaration, without reading internal code").
      expect(typeof driver.capabilities().nativeTenantIsolation).toBe('boolean');
    });

    it('listPresence for a cross-tenant scope never returns the other tenant\'s records', async () => {
      const { driver, freshScope, crossTenantScope } = await harness();
      if (!driver.capabilities().presence) return;
      const scope = await freshScope();
      await driver.setPresence(scope, presenceRecord(), 60_000);
      const wrongTenant = await crossTenantScope(scope);

      const leaked = await driver.listPresence(wrongTenant);
      expect(leaked).toEqual([]);
    });

    it('sinceSeq filters to strictly-newer events only', async () => {
      const { driver, freshScope } = await harness();
      const scope = await freshScope();
      const a = await driver.append(scope, human(7), `since-a-${Math.random()}`);
      await driver.append(scope, human(8), `since-b-${Math.random()}`);

      const since = await driver.read(scope, { sinceSeq: a.seq });
      expect(since.every((e) => (e.seq ?? -1) > a.seq)).toBe(true);
      expect(since.some((e) => (e.seq ?? -1) === a.seq)).toBe(false);
    });
  });
}

let presenceCounter = 0;
function presenceRecord() {
  presenceCounter += 1;
  return {
    humanActorId: `u-conformance-${presenceCounter}`,
    agentInstanceId: `a-conformance-${presenceCounter}`,
    displayName: 'Conformance Tester',
    kind: 'agent' as const,
    lastActiveMs: Date.now(),
  };
}
