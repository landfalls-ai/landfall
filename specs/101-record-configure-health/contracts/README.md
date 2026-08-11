# Contracts

This feature adds no new endpoint and changes no request/response shape. `POST /o/:slug/integrations/:id/configure`'s response body is unchanged (per FR-007); the only observable difference is in a subsequent `GET /o/:slug/integrations` read, where the affected connection's already-existing `lastHealthStatus`/`healthFreshness` fields (already part of that endpoint's existing response contract, feature 019/041) are populated sooner than they used to be. No new field is added to that contract either — `healthFreshness: 'fresh'` is an existing derived value (`libs/integrations/src/health-freshness.ts`) that simply now has a non-null `lastHealthCheckAt` to derive from immediately after a verified configure, instead of only after a later manual check.

There is nothing to publish a contract for.
