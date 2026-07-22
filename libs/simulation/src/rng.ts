// Seeded pseudo-random generator (feature 002, US3).
//
// The only source of "randomness" in a scenario is this seeded PRNG. It is
// consumed in a fixed order (phase order → metric order → datapoint index), so
// a given `seed` yields the exact same jitter sequence on every run — the
// replayability guarantee (SC-008, FR-017). `Math.random()` is never used.

/** A deterministic number source. `next()` returns a float in [0, 1). */
export interface Rng {
  next(): number;
}

/**
 * `mulberry32` — a tiny, fast, well-distributed 32-bit PRNG. Deterministic for a
 * given seed and consumed in a fixed order by the simulator.
 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next(): number {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}
