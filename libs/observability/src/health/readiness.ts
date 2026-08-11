// readiness.ts — the contract `/health/ready` is built on (issue #161).
//
// Before this file, `ReadinessIndicator` returned `up()` unconditionally: a replica
// that had booted but could not reach Postgres, Redis or NATS still reported ready
// and still received traffic, and on the Helm path a rollout in that state completed
// green while every request 500'd.
//
// The fix is deliberately a CONTRACT rather than a fixed set of checks. `@landfall/
// observability` is imported by every service, and they do not share dependencies:
// core-api needs Postgres + Redis + NATS, `sandbox-worker` has none of them. A
// hardcoded Postgres probe here would make sandbox-worker assert — and fail on — a
// dependency it never opens. So each service declares its OWN dependency set through
// `HealthModule.forRootAsync()`, and a service that declares nothing keeps exactly
// today's behaviour (process-level readiness, no dependency asserted).
//
// TIMEOUT IS PART OF THE CONTRACT, not a caller's option to forget. An unreachable
// dependency usually does not refuse a connection — it hangs. Without a bound, the
// probe hangs with it, and a probe that never answers is worse than one that answers
// `down`: the orchestrator's own probe timeout fires with no diagnosis attached.
// Every probe is therefore raced against a deadline and a timeout is reported as
// `down` with the elapsed bound in the payload.

/**
 * One dependency whose reachability gates readiness.
 *
 * Implementations must be cheap and side-effect-free — this runs on every probe
 * interval, on every replica.
 */
export interface ReadinessCheck {
  /**
   * Name this dependency is reported under in the probe body, e.g. `'postgres'`.
   * Must be unique within a service; Terminus keys its result map by it.
   */
  readonly key: string;

  /**
   * Resolve = reachable. Throw or reject = not reachable.
   *
   * Prefer a real round trip (`SELECT 1`, `PING`) over reading a cached connection
   * flag: a socket that is open but wedged is precisely the state this probe exists
   * to catch.
   */
  probe(): Promise<void> | void;
}

/** DI token for the `ReadinessCheck[]` a service declares. Optional — absent means none. */
export const READINESS_CHECKS = 'LANDFALL_READINESS_CHECKS';

/** DI token for the per-check deadline in milliseconds. Optional — absent means the default. */
export const READINESS_TIMEOUT_MS = 'LANDFALL_READINESS_TIMEOUT_MS';

/**
 * Default per-check deadline.
 *
 * Chosen to sit comfortably inside a typical 5s orchestrator probe timeout even when
 * several checks run: they run concurrently, so the wall-clock floor is one deadline,
 * not their sum.
 */
export const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

/** Raised when a probe outlives its deadline. Reported as `down`, never swallowed. */
export class ReadinessTimeoutError extends Error {
  constructor(key: string, timeoutMs: number) {
    super(`readiness check '${key}' did not answer within ${timeoutMs}ms`);
    this.name = 'ReadinessTimeoutError';
  }
}

/**
 * Runs `check.probe()` under a deadline.
 *
 * The timer is always cleared — including on the success path — so a probe that
 * resolves quickly leaves no pending handle behind. Jest fails a run on handles that
 * outlive it, and a leak here would surface in every suite that boots the app rather
 * than in the one that tested this file.
 */
export async function runReadinessCheck(
  check: ReadinessCheck,
  timeoutMs: number = DEFAULT_READINESS_TIMEOUT_MS,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(() => check.probe()),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new ReadinessTimeoutError(check.key, timeoutMs)), timeoutMs);
        // Do not hold the event loop open purely to enforce a deadline.
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Narrow structural type for the Prisma handle this helper needs — avoids a type-only import cycle. */
interface SqlPingable {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<unknown>;
}

/**
 * Postgres reachability via `SELECT 1` on the service's own pool.
 *
 * Uses the real pool rather than a probe-only connection on purpose: the question
 * readiness answers is "can THIS replica serve a request", and a request is served
 * from this pool. A separate connection could succeed while the pool is exhausted.
 */
export function prismaReadinessCheck(prisma: SqlPingable, key = 'postgres'): ReadinessCheck {
  return {
    key,
    async probe() {
      await prisma.$queryRaw`SELECT 1`;
    },
  };
}
