import { describe, expect, it } from "vitest";
import { makeConfig } from "../../src/game/config.js";
import { explode } from "../../src/game/explosion.js";
import { BORDER, Grid, trailCell } from "../../src/game/grid.js";
import { seededRng } from "../../src/game/rng.js";
import { Dir, makeRound, sequenceRng, ticks } from "./helpers.js";

const cfg = (o: Partial<ReturnType<typeof makeConfig>["explosion"]> = {}) => ({
  particleCount: 1,
  minRange: 3,
  maxRange: 3,
  particleStopsAtWall: false,
  ...o,
});

function pairs(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i]!, flat[i + 1]!]);
  return out;
}

describe("explosion", () => {
  it("a particle flies in the rolled direction and deletes wall cells it hits", () => {
    const g = Grid.withBorder(21, 11);
    g.set(6, 5, trailCell(1));
    g.set(8, 5, trailCell(2));
    g.set(9, 5, trailCell(2)); // outside range 3
    // rng: angle 0 (right), range = minRange
    const ex = explode(g, 5, 5, cfg(), sequenceRng([0]));
    expect(pairs(ex.cleared)).toEqual([[6, 5], [8, 5]]);
    expect(ex.particles).toEqual([{ angle: 0, range: 3, endX: 8, endY: 5 }]);
    expect(g.get(6, 5)).toBe(0);
    expect(g.get(8, 5)).toBe(0);
    expect(g.get(9, 5)).toBe(trailCell(2));
  });

  it("blasts holes into the outer border", () => {
    const g = Grid.withBorder(21, 11);
    // angle PI (left) from (2,5): hits (1,5) empty, (0,5) border, then end of field
    const ex = explode(g, 2, 5, cfg(), sequenceRng([0.5, 0]));
    expect(pairs(ex.cleared)).toEqual([[0, 5]]);
    expect(g.get(0, 5)).toBe(0);
    expect(ex.particles[0]).toMatchObject({ endX: 0, endY: 5 });
  });

  it("particleStopsAtWall: particle stops at the first wall", () => {
    const setup = () => {
      const g = Grid.withBorder(21, 11);
      g.set(6, 5, BORDER);
      g.set(7, 5, BORDER);
      return g;
    };
    const pierce = explode(setup(), 5, 5, cfg(), sequenceRng([0]));
    const stop = explode(setup(), 5, 5, cfg({ particleStopsAtWall: true }), sequenceRng([0]));
    expect(pairs(pierce.cleared)).toEqual([[6, 5], [7, 5]]);
    expect(pairs(stop.cleared)).toEqual([[6, 5]]);
  });

  it("particle count and range come from the config", () => {
    const g = Grid.withBorder(101, 101);
    const c = cfg({ particleCount: 50, minRange: 5, maxRange: 12 });
    const ex = explode(g, 50, 50, c, seededRng(1));
    expect(ex.particles).toHaveLength(50);
    for (const p of ex.particles) {
      expect(p.range).toBeGreaterThanOrEqual(5);
      expect(p.range).toBeLessThanOrEqual(12);
      expect(p.angle).toBeGreaterThanOrEqual(0);
      expect(p.angle).toBeLessThan(Math.PI * 2);
    }
  });

  it("spread is random: different seeds give different explosions", () => {
    const c = cfg({ particleCount: 16, minRange: 2, maxRange: 10 });
    const a = explode(Grid.withBorder(41, 41), 20, 20, c, seededRng(1));
    const b = explode(Grid.withBorder(41, 41), 20, 20, c, seededRng(2));
    expect(a.particles).not.toEqual(b.particles);
  });

  it("the same seed gives exactly the same explosion (reproducible)", () => {
    const c = cfg({ particleCount: 16, minRange: 2, maxRange: 10 });
    const a = explode(Grid.withBorder(41, 41), 20, 20, c, seededRng(42));
    const b = explode(Grid.withBorder(41, 41), 20, 20, c, seededRng(42));
    expect(a).toEqual(b);
  });

  it("spreads in all directions (360 degrees)", () => {
    const c = cfg({ particleCount: 400, minRange: 2, maxRange: 4 });
    const ex = explode(Grid.withBorder(41, 41), 20, 20, c, seededRng(7));
    const quadrants = new Set(ex.particles.map((p) => Math.floor(p.angle / (Math.PI / 2))));
    expect(quadrants).toEqual(new Set([0, 1, 2, 3]));
  });

  it("only deletes wall cells in range, which are empty afterwards", () => {
    const g = Grid.withBorder(41, 41);
    for (let x = 1; x < 40; x++) for (let y = 15; y <= 25; y += 2) g.set(x, y, trailCell(0));
    const before = g.clone();
    const ex = explode(g, 20, 20, cfg({ particleCount: 40, minRange: 3, maxRange: 8 }), seededRng(3));
    expect(ex.cleared.length).toBeGreaterThan(0);
    const seen = new Set<number>();
    for (const [x, y] of pairs(ex.cleared)) {
      expect(before.isWall(x, y)).toBe(true);
      expect(g.get(x, y)).toBe(0);
      expect(Math.hypot(x - 20, y - 20)).toBeLessThanOrEqual(8 + 1);
      const k = g.index(x, y);
      expect(seen.has(k)).toBe(false); // no duplicates
      seen.add(k);
    }
    // Everything not reported is unchanged.
    for (let i = 0; i < g.cells.length; i++) {
      if (!seen.has(i)) expect(g.cells[i]).toBe(before.cells[i]);
    }
  });

  it("in the round: explosion at the point of impact with injected randomness", () => {
    const run = (seed: number) => {
      const r = makeRound(
        [
          { x: 18, y: 5, dir: Dir.Right },
          { x: 2, y: 8, dir: Dir.Right },
        ],
        { config: { explosion: { particleCount: 12, minRange: 1, maxRange: 4 } }, rng: seededRng(seed) },
      );
      const events = ticks(r, 2);
      return { r, ex: events[1]!.explosions };
    };
    const { r, ex } = run(99);
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ id: "anna", originX: 19, originY: 5 });
    for (const [x, y] of pairs(ex[0]!.cleared)) expect(r.grid.get(x, y)).toBe(0);
    expect(run(99).ex).toEqual(ex);
  });
});
