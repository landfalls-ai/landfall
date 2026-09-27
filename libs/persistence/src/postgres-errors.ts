import { Prisma } from '@prisma/client';

/** Postgres `undefined_function`: the SQL function has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

/**
 * True when a raw query failed because the SQL function it calls does not
 * exist. The SECURITY DEFINER resolvers are created by raw-SQL migrations that
 * `db push` schemas (local dev, CI) never run, so callers use this to fall
 * back to a direct read there and let every other error propagate.
 */
export function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}
