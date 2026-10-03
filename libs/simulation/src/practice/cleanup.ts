// Cleanup that finishes what it can. A scenario's cleanup is a list of independent
// steps (each log group, the bucket, the network). One step failing must not strand
// the others: a step that throws is tried once more, a step that fails twice is
// noted, and every remaining step still runs. Whatever could not be removed is
// reported at the end, in one error, so the caller can log it.

export interface CleanupStep {
  /** What the step removes, for the report. */
  what: string;
  run: () => Promise<unknown>;
}

/** Some steps of a cleanup failed twice. Everything else was removed. */
export class CleanupIncomplete extends Error {
  constructor(readonly failed: ReadonlyArray<{ what: string; error: string }>) {
    super(`could not remove: ${failed.map((f) => `${f.what} (${f.error})`).join('; ')}`);
    this.name = 'CleanupIncomplete';
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Run every step, each with one retry. Throws `CleanupIncomplete` at the end if any step failed twice. */
export async function runCleanup(steps: readonly CleanupStep[]): Promise<void> {
  const failed: Array<{ what: string; error: string }> = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch {
      try {
        await step.run();
      } catch (error) {
        failed.push({ what: step.what, error: messageOf(error) });
      }
    }
  }
  if (failed.length > 0) throw new CleanupIncomplete(failed);
}
