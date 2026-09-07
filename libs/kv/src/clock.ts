// clock.ts — the in-memory implementations read time through this so a test
// can advance TTLs without real waiting and without timers (no `setTimeout`
// leaks into Jest's handle accounting; expiry is checked on read).

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** A clock that starts at the wall clock and can be moved forward by hand. */
export class ManualClock implements Clock {
  private offsetMs = 0;

  now(): number {
    return Date.now() + this.offsetMs;
  }

  advance(ms: number): void {
    this.offsetMs += ms;
  }
}
