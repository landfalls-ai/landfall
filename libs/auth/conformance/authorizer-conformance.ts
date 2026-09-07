// authorizer-conformance.ts — the implementation-agnostic battery for the
// Authorizer port (pluggable-core T112; contracts/phase-3-ports.md
// "Authorizer" and contracts/plugin-contract.md §7). One `it()` per behaviour.
// Runs against `InMemoryAuthorizer` in this lib's own Jest project
// (test/in-memory-authorizer.conformance.spec.ts) and against `OpenFgaService`
// on a Testcontainers OpenFGA in core-api's integration project
// (openfga-authorizer-conformance.integration-spec.ts).
//
// Import from the concrete modules, not the package barrel — this file is
// deliberately NOT on the barrel (it uses Jest globals).
import type { Authorizer } from '../src/authorizer';
import { incidentObject, orgObject, userSubject } from '../src/authorizer';

/** Ids nothing else in the run has touched — a new set per call. */
export interface AuthorizerTenantFixture {
  readonly tenantId: string;
  readonly userId: string;
  readonly otherUserId: string;
  readonly incidentId: string;
}

export interface AuthorizerConformanceHarness {
  readonly authorizer: Authorizer;
  freshTenant(): AuthorizerTenantFixture;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Capability-declared skip (plugin-contract §7): the harness is resolved
 * lazily inside each `it()`, so the decision cannot be made at define time
 * with `it.skip`; the test passes vacuously and says so on stderr instead.
 */
function notDeclared(capability: string): void {
  console.warn(`authorizer conformance: implementation does not declare ${capability}; behaviour not asserted`);
}

export function runAuthorizerConformance(
  getHarness: () => Promise<AuthorizerConformanceHarness> | AuthorizerConformanceHarness,
): void {
  const harness = async (): Promise<AuthorizerConformanceHarness> => getHarness();

  /**
   * A check that must become `expected` once the preceding write settles. A
   * `strong` implementation is asserted on the first call; an `eventual` one
   * is polled briefly, and an implementation that never settles still fails.
   */
  async function settles(
    authorizer: Authorizer,
    user: string,
    relation: string,
    object: string,
    expected: boolean,
  ): Promise<boolean> {
    if (authorizer.capabilities().consistency === 'strong') {
      return authorizer.check(user, relation, object);
    }
    const deadline = Date.now() + 2_000;
    let last = await authorizer.check(user, relation, object);
    while (last !== expected && Date.now() < deadline) {
      await sleep(25);
      last = await authorizer.check(user, relation, object);
    }
    return last;
  }

  describe('Authorizer conformance', () => {
    it('declares a name and its capabilities', async () => {
      const { authorizer } = await harness();
      expect(typeof authorizer.name).toBe('string');
      expect(authorizer.name.length).toBeGreaterThan(0);
      const caps = authorizer.capabilities();
      expect(typeof caps.listObjects).toBe('boolean');
      expect(['eventual', 'strong']).toContain(caps.consistency);
      if (!caps.listObjects) notDeclared('listObjects');
    });

    it('default-denies: a user with no tuples holds nothing', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      expect(await authorizer.check(userSubject(t.userId), 'member', orgObject(t.tenantId))).toBe(false);
      expect(await authorizer.check(userSubject(t.userId), 'admin', orgObject(t.tenantId))).toBe(false);
      expect(await authorizer.check(userSubject(t.userId), 'viewer', incidentObject(t.incidentId))).toBe(false);
      expect(await authorizer.check(userSubject(t.userId), 'approver', incidentObject(t.incidentId))).toBe(false);
    });

    it('default-denies a relation or object type the model does not declare (never throws)', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      await authorizer.writeTuples([{ user: userSubject(t.userId), relation: 'admin', object: orgObject(t.tenantId) }]);
      await expect(authorizer.check(userSubject(t.userId), 'owner', orgObject(t.tenantId))).resolves.toBe(false);
      await expect(authorizer.check(userSubject(t.userId), 'admin', `widget:${t.tenantId}`)).resolves.toBe(false);
    });

    it('writeTuples then check is true for the written relation', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      await authorizer.writeTuples([{ user: userSubject(t.userId), relation: 'member', object: orgObject(t.tenantId) }]);
      expect(await settles(authorizer, userSubject(t.userId), 'member', orgObject(t.tenantId), true)).toBe(true);
    });

    it('writing the same tuple twice is idempotent (no error, still true)', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      const tuple = { user: userSubject(t.userId), relation: 'member', object: orgObject(t.tenantId) };
      await authorizer.writeTuples([tuple]);
      await expect(authorizer.writeTuples([tuple])).resolves.toBeUndefined();
      expect(await settles(authorizer, tuple.user, tuple.relation, tuple.object, true)).toBe(true);
    });

    it('admin implies member (`member: [user] or admin`), never the reverse', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      await authorizer.writeTuples([
        { user: userSubject(t.userId), relation: 'admin', object: orgObject(t.tenantId) },
        { user: userSubject(t.otherUserId), relation: 'member', object: orgObject(t.tenantId) },
      ]);
      expect(await settles(authorizer, userSubject(t.userId), 'member', orgObject(t.tenantId), true)).toBe(true);
      expect(await settles(authorizer, userSubject(t.otherUserId), 'member', orgObject(t.tenantId), true)).toBe(true);
      expect(await authorizer.check(userSubject(t.otherUserId), 'admin', orgObject(t.tenantId))).toBe(false);
    });

    it('resolves `approver: [user] or admin from parent` through the incident parent', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      await authorizer.writeTuples([
        { user: orgObject(t.tenantId), relation: 'parent', object: incidentObject(t.incidentId) },
        { user: userSubject(t.userId), relation: 'admin', object: orgObject(t.tenantId) },
        { user: userSubject(t.otherUserId), relation: 'member', object: orgObject(t.tenantId) },
      ]);
      expect(await settles(authorizer, userSubject(t.userId), 'approver', incidentObject(t.incidentId), true)).toBe(true);
      // A plain member of the parent org is not an approver; a direct viewer is not one either.
      expect(await authorizer.check(userSubject(t.otherUserId), 'approver', incidentObject(t.incidentId))).toBe(false);
      await authorizer.writeTuples([
        { user: userSubject(t.otherUserId), relation: 'viewer', object: incidentObject(t.incidentId) },
      ]);
      expect(await settles(authorizer, userSubject(t.otherUserId), 'viewer', incidentObject(t.incidentId), true)).toBe(true);
      expect(await authorizer.check(userSubject(t.otherUserId), 'approver', incidentObject(t.incidentId))).toBe(false);
    });

    it('deleteTuples then check is false; deleting an absent tuple is not an error', async () => {
      const { authorizer, freshTenant } = await harness();
      const t = freshTenant();
      const tuple = { user: userSubject(t.userId), relation: 'admin', object: orgObject(t.tenantId) };
      await authorizer.writeTuples([tuple]);
      expect(await settles(authorizer, tuple.user, tuple.relation, tuple.object, true)).toBe(true);
      await authorizer.deleteTuples([tuple]);
      expect(await settles(authorizer, tuple.user, tuple.relation, tuple.object, false)).toBe(false);
      // The derived `member` goes with it.
      expect(await authorizer.check(tuple.user, 'member', tuple.object)).toBe(false);
      await expect(authorizer.deleteTuples([tuple])).resolves.toBeUndefined();
      await expect(
        authorizer.deleteTuples([{ user: userSubject(t.otherUserId), relation: 'member', object: tuple.object }]),
      ).resolves.toBeUndefined();
    });

    it("tenant-scoped objects never satisfy another tenant's user", async () => {
      const { authorizer, freshTenant } = await harness();
      const a = freshTenant();
      const b = freshTenant();
      await authorizer.writeTuples([
        { user: userSubject(a.userId), relation: 'admin', object: orgObject(a.tenantId) },
        { user: orgObject(a.tenantId), relation: 'parent', object: incidentObject(a.incidentId) },
        { user: userSubject(b.userId), relation: 'admin', object: orgObject(b.tenantId) },
        { user: orgObject(b.tenantId), relation: 'parent', object: incidentObject(b.incidentId) },
      ]);
      expect(await settles(authorizer, userSubject(a.userId), 'approver', incidentObject(a.incidentId), true)).toBe(true);
      expect(await settles(authorizer, userSubject(b.userId), 'approver', incidentObject(b.incidentId), true)).toBe(true);
      // A's admin holds nothing on B's organization or on B's incident, and vice versa.
      expect(await authorizer.check(userSubject(a.userId), 'member', orgObject(b.tenantId))).toBe(false);
      expect(await authorizer.check(userSubject(a.userId), 'admin', orgObject(b.tenantId))).toBe(false);
      expect(await authorizer.check(userSubject(a.userId), 'approver', incidentObject(b.incidentId))).toBe(false);
      expect(await authorizer.check(userSubject(a.userId), 'viewer', incidentObject(b.incidentId))).toBe(false);
      expect(await authorizer.check(userSubject(b.userId), 'member', orgObject(a.tenantId))).toBe(false);
      expect(await authorizer.check(userSubject(b.userId), 'approver', incidentObject(a.incidentId))).toBe(false);
    });

    it('an empty write or delete is a no-op that resolves', async () => {
      const { authorizer } = await harness();
      await expect(authorizer.writeTuples([])).resolves.toBeUndefined();
      await expect(authorizer.deleteTuples([])).resolves.toBeUndefined();
    });
  });
}
