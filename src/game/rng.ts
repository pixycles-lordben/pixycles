/** Source of randomness: returns uniformly distributed numbers in [0, 1). Injectable for tests. */
export type Rng = () => number;

/** Real randomness for the game. */
export const defaultRng: Rng = Math.random;

/** Deterministic generator (mulberry32) for tests with a fixed seed. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random integer in [min, max] (both inclusive). */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}
