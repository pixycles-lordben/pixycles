/** Zufallsquelle: liefert gleichverteilte Zahlen in [0, 1). Injizierbar für Tests. */
export type Rng = () => number;

/** Echter Zufall für das Spiel. */
export const defaultRng: Rng = Math.random;

/** Deterministischer Generator (mulberry32) für Tests mit festem Seed. */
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

/** Ganze Zufallszahl in [min, max] (beide inklusive). */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}
