# Contracts

This feature adds no new HTTP endpoint, no new realtime message, and no new external-facing schema. It is a background scheduled job that calls existing, unchanged service methods (`IntegrationsService`'s health-check plumbing) on a timer. There is nothing to publish a contract for.

The one interface worth documenting precisely, because a future caller could otherwise get it wrong, is the internal `IntegrationSweepLock` shape:

```ts
interface IntegrationSweepLock {
  /** Attempts to acquire the deployment-wide sweep-tick lock.
   *  Returns an opaque token on success, or `null` if another
   *  instance already holds it OR if the coordination backend
   *  (Redis) is unreachable — this lock fails CLOSED (see
   *  research.md R2), unlike the SLO evaluator's lease it mirrors. */
  acquire(): Promise<string | null>;

  /** Releases the lock, but only if `token` is still the current
   *  holder (compare-and-delete) — an instance can never release
   *  a lock it no longer owns. */
  release(token: string): Promise<void>;
}
```
