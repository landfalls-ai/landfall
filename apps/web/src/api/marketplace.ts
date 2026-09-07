// Data source marketplace (20260906-204144-data-source-sdk, US5): which
// sources an organization has enabled. Listing is a member read; install and
// uninstall are admin writes, and an uninstall is refused with a 409 while a
// configured connection of that source still exists.
import type { MarketplaceListing } from '@landfall/contracts';
import { authHeaders, fetchJson, orgPath, refreshSession } from './client';

export type { MarketplaceListing } from '@landfall/contracts';

/**
 * The server's refusal to uninstall a source that still has connections,
 * carried as a typed error so the panel can show the count inline instead of
 * the generic "Request failed (409)" that `fetchJson` would produce from a
 * body with no `message`.
 */
export class UninstallRefusedError extends Error {
  readonly reason = 'has-connections' as const;
  constructor(readonly connectionCount: number) {
    super(
      connectionCount === 1
        ? 'Remove its 1 connection first, then uninstall.'
        : `Remove its ${connectionCount} connections first, then uninstall.`,
    );
    this.name = 'UninstallRefusedError';
  }
}

export function isUninstallRefused(error: unknown): error is UninstallRefusedError {
  return error instanceof UninstallRefusedError;
}

export async function listListings(slug: string): Promise<MarketplaceListing[]> {
  const r = await fetchJson<{ listings?: MarketplaceListing[] }>(`${orgPath(slug)}/marketplace`);
  return r.listings ?? [];
}

export async function installSource(slug: string, sourceId: string): Promise<{ installed: boolean }> {
  return fetchJson(`${orgPath(slug)}/marketplace/${encodeURIComponent(sourceId)}/install`, {
    method: 'POST',
  });
}

/**
 * Same request shape as `fetchJson` (auth header, one silent session refresh
 * on a 401), but the 409 body is read as data rather than as an error message:
 * `{ reason: 'has-connections', connectionCount }` becomes an
 * `UninstallRefusedError`. Everything else falls through to the shared
 * behaviour so the two paths never disagree about a 401.
 */
export async function uninstallSource(slug: string, sourceId: string): Promise<{ installed: boolean }> {
  const url = `${orgPath(slug)}/marketplace/${encodeURIComponent(sourceId)}/uninstall`;
  const request = (): Promise<Response> => fetch(url, { method: 'POST', headers: authHeaders() });
  let res = await request();
  if (res.status === 401 && (await refreshSession())) {
    res = await request();
  }
  if (res.status === 409) {
    let count = 0;
    try {
      const body = (await res.json()) as { reason?: unknown; connectionCount?: unknown };
      if (typeof body.connectionCount === 'number') count = body.connectionCount;
    } catch {
      /* a bodiless 409 still means "has connections" */
    }
    throw new UninstallRefusedError(count);
  }
  if (!res.ok) {
    // Delegate the message shape to the shared client by re-issuing through
    // it; cheaper than duplicating `parseError` here and it keeps one
    // definition of what an API failure reads like.
    return fetchJson(url, { method: 'POST' });
  }
  return (await res.json()) as { installed: boolean };
}
