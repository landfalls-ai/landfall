// private-cache.ts: Cache-Control for per-user reads that change slowly.
//
// For a response only the signed-in caller should reuse, in their own browser:
// `private` keeps every shared cache (a CDN, a corporate proxy) from storing
// it, and `Vary: Authorization` makes the stored copy specific to the token
// that asked, so a shared cache that ignored `private` still could not serve one
// person's copy to another. `stale-while-revalidate` lets the browser answer at
// once from a copy that just went stale and refresh it in the background.
//
// Use it ONLY on a read nothing in the app changes through a write the same
// page then re-reads (a profile edit followed by a refetch would otherwise show
// the old value for up to `maxAge` seconds). Express adds a weak ETag to JSON
// bodies on its own, so a revalidation that finds nothing changed is a 304.
import { applyDecorators, Header } from '@nestjs/common';

export function privateCache(maxAgeSeconds: number, staleWhileRevalidateSeconds: number): MethodDecorator {
  return applyDecorators(
    Header(
      'Cache-Control',
      `private, max-age=${maxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidateSeconds}`,
    ),
    Header('Vary', 'Authorization'),
  ) as MethodDecorator;
}
