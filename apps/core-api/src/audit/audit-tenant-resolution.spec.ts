// Specs for the audit interceptor's tenant resolution (issue #159).
//
// The bug: the global `AuditInterceptor` could not resolve a tenant on ANY core-api
// request, so every audit-by-default record was persisted with `tenantId: null` — the
// PLATFORM chain — while `GET /o/:slug/audit` filters on `tenantId`. US9 therefore
// returned none of the records audit-by-default produced.
//
// Every candidate in the old chain was structurally empty here: `SessionUser` has no
// `tenantId` (it has `tid`), `request.tenantId` was set only by a middleware mounted
// solely in the deleted `apps/gateway`, and `x-tenant-id` was sent by nothing.
//
// These specs live in core-api rather than beside the interceptor because core-api is
// the app that mounts it globally and the app whose requests were mis-attributed —
// and `@landfall/observability` has no jest target of its own on this branch.

import { of, throwError } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { AuditInterceptor } from '@landfall/observability';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';

interface RecordedEntry {
  tenantId: string | null;
  actorId: string;
  action: string;
  targetId: string;
  outcome: string;
}

/** Captures what the interceptor tried to persist, and how the slug lookup was used. */
function harness(options: { slugResolvesTo?: string | undefined; slugThrows?: boolean } = {}) {
  const entries: RecordedEntry[] = [];
  const audit = {
    record: jest.fn(async (entry: RecordedEntry) => {
      entries.push(entry);
    }),
  };

  // Typed variadic so the spec can assert on the tagged-template values below.
  const queryRaw = jest.fn(async (..._args: unknown[]) => {
    if (options.slugThrows) throw new Error('database is down');
    return [{ id: options.slugResolvesTo ?? null }];
  });
  const prisma = { $queryRaw: queryRaw };

  const interceptor = new AuditInterceptor(audit as never, prisma as never);
  return { interceptor, entries, audit, queryRaw };
}

function ctx(request: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const okHandler: CallHandler = { handle: () => of({ ok: true }) };
const failHandler: CallHandler = { handle: () => throwError(() => new Error('boom')) };

/** Runs the interceptor and waits for the fire-and-forget persist to settle. */
async function run(
  interceptor: AuditInterceptor,
  request: Record<string, unknown>,
  handler: CallHandler = okHandler,
): Promise<void> {
  await new Promise<void>((resolve) => {
    interceptor.intercept(ctx(request), handler).subscribe({
      next: () => resolve(),
      error: () => resolve(),
    });
  });
  // `persist()` is intentionally not awaited by the request path; drain the
  // microtask queue so the assertion sees its result.
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

describe('AuditInterceptor tenant resolution (#159)', () => {
  it('resolves the tenant from the /o/:slug path segment — the regression', async () => {
    // A native (unpinned) session carries no tenant at all; the path is the only
    // signal, and this is the case that produced tenantId: null for every request.
    const { interceptor, entries, queryRaw } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, {
      method: 'POST',
      originalUrl: '/o/acme/incidents',
      user: { id: 'user-1' },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].tenantId).toBe(TENANT);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('uses the session org pin without a lookup when one is present', async () => {
    const { interceptor, entries, queryRaw } = harness({ slugResolvesTo: OTHER_TENANT });

    await run(interceptor, {
      method: 'PATCH',
      originalUrl: '/o/acme/incidents/abc',
      user: { id: 'user-1', tid: TENANT },
    });

    expect(entries[0].tenantId).toBe(TENANT);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('ignores a caller-supplied x-tenant-id header', async () => {
    // Previously consulted, sent by nothing, and a way to write an audit entry
    // attributed to an organization the caller has nothing to do with.
    const { interceptor, entries } = harness({ slugResolvesTo: undefined });

    await run(interceptor, {
      method: 'POST',
      originalUrl: '/onboarding/organizations',
      user: { id: 'user-1' },
      headers: { 'x-tenant-id': OTHER_TENANT },
    });

    expect(entries[0].tenantId).toBeNull();
  });

  it('keeps a genuinely platform-level action on the platform chain', async () => {
    const { interceptor, entries, queryRaw } = harness();

    await run(interceptor, { method: 'POST', originalUrl: '/auth/login' });

    expect(entries[0].tenantId).toBeNull();
    expect(entries[0].actorId).toBe('anonymous');
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('records an unknown organization on the platform chain rather than dropping it', async () => {
    const { interceptor, entries } = harness({ slugResolvesTo: undefined });

    await run(interceptor, { method: 'POST', originalUrl: '/o/no-such-org/incidents' });

    expect(entries).toHaveLength(1);
    expect(entries[0].tenantId).toBeNull();
  });

  it('still records when the tenant lookup itself fails', async () => {
    // Losing the audit record entirely is worse than filing it platform-level.
    const { interceptor, entries } = harness({ slugThrows: true });

    await run(interceptor, { method: 'DELETE', originalUrl: '/o/acme/incidents/abc' });

    expect(entries).toHaveLength(1);
    expect(entries[0].tenantId).toBeNull();
  });

  it('caches the slug lookup across requests', async () => {
    const { interceptor, entries, queryRaw } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, { method: 'POST', originalUrl: '/o/acme/incidents' });
    await run(interceptor, { method: 'POST', originalUrl: '/o/acme/incidents' });
    await run(interceptor, { method: 'PATCH', originalUrl: '/o/acme/incidents/x' });

    expect(entries.map((e) => e.tenantId)).toEqual([TENANT, TENANT, TENANT]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps two organizations apart', async () => {
    const { interceptor, entries } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, {
      method: 'POST',
      originalUrl: '/o/acme/incidents',
      user: { id: 'u1' },
    });
    await run(interceptor, {
      method: 'POST',
      originalUrl: '/o/globex/incidents',
      user: { id: 'u2', tid: OTHER_TENANT },
    });

    expect(entries[0].tenantId).toBe(TENANT);
    expect(entries[1].tenantId).toBe(OTHER_TENANT);
  });

  it('records a failed request against the same tenant, marked denied', async () => {
    const { interceptor, entries } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, { method: 'POST', originalUrl: '/o/acme/incidents' }, failHandler);

    expect(entries[0]).toMatchObject({ tenantId: TENANT, outcome: 'denied' });
  });

  it('audits no read', async () => {
    const { interceptor, entries, queryRaw } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, { method: 'GET', originalUrl: '/o/acme/incidents' });

    expect(entries).toHaveLength(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('reads the slug from a nested org-scoped path and url-decodes it', async () => {
    const { interceptor, queryRaw } = harness({ slugResolvesTo: TENANT });

    await run(interceptor, {
      method: 'POST',
      originalUrl: '/o/acme%20co/incidents/abc/events?replay=1',
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    // The template values are the second argument of the tagged-template call.
    expect(queryRaw.mock.calls[0][1]).toBe('acme co');
  });
});
