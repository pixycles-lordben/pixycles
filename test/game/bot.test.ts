import { describe, expect, it } from "vitest";
import { botTurn, escapeDirection, hasHole, reachableArea } from "../../src/game/bot.js";
import { BORDER, Grid } from "../../src/game/grid.js";
import { seededRng } from "../../src/game/rng.js";
import { Round } from "../../src/game/round.js";
import { Dir, makeRound, players, testConfig } from "./helpers.js";

const noRandom = { areaLimit: 600, escapeSearchLimit: 8000, minStraightRun: 4, randomTurnChance: 0 };

/** Lets all living players of a round drive as bots until it ends. */
function playBots(r: Round, seed: number, maxTicks = 20_000) {
  const rng = seededRng(seed);
  while (!r.ended) {
    for (const p of r.players) {
      if (!p.alive) continue;
      const t = botTurn(r, p.id, rng);
      if (t) r.queueInput(p.id, t, r.tickCount);
    }
    r.tick();
    if (r.tickCount > maxTicks) throw new Error("round does not end");
  }
  return r.outcome!;
}

describe("bot helpers", () => {
  it("detects holes in the border", () => {
    const g = Grid.withBorder(21, 11);
    expect(hasHole(g)).toBe(false);
    g.set(0, 5, 0);
    expect(hasHole(g)).toBe(true);
  });

  it("counts the reachable area, limited", () => {
    const g = Grid.withBorder(21, 11); // interior 19 x 9 = 171
    expect(reachableArea(g, 5, 5, 1000)).toBe(171);
    expect(reachableArea(g, 5, 5, 50)).toBe(50);
    expect(reachableArea(g, 0, 0, 1000)).toBe(0); // wall
    for (let y = 1; y < 10; y++) g.set(10, y, BORDER); // dividing wall
    expect(reachableArea(g, 5, 5, 1000)).toBe(81); // 9 x 9
  });

  it("finds the shortest path through a hole", () => {
    const g = Grid.withBorder(21, 11);
    g.set(20, 3, 0);
    // head at (15,5) facing right: first straight on (further right) or up
    const d = escapeDirection(g, 15, 5, Dir.Right, 8000);
    expect([Dir.Right, Dir.Up]).toContain(d);
    expect(escapeDirection(Grid.withBorder(21, 11), 15, 5, Dir.Right, 8000)).toBeNull();
  });
});

describe("bot", () => {
  it("turns in front of a wall instead of driving into it", () => {
    const r = makeRound([
      { x: 18, y: 5, dir: Dir.Right },
      { x: 2, y: 9, dir: Dir.Right },
    ]);
    const t = botTurn(r, "anna", seededRng(1), noRandom);
    expect(t).not.toBeNull();
  });

  it("drives straight when the way is clear", () => {
    const r = makeRound([
      { x: 5, y: 5, dir: Dir.Right },
      { x: 2, y: 9, dir: Dir.Right },
    ]);
    expect(botTurn(r, "anna", seededRng(1), noRandom)).toBeNull();
  });

  it("picks the side with more space", () => {
    // Anna's trail (here as a wall) splits the field in row 5; straight ahead is blocked.
    // Above only row 4 remains (19 cells), below rows 6-9 (76 cells).
    const grid = Grid.withBorder(21, 11);
    for (let x = 1; x < 18; x++) grid.set(x, 5, BORDER);
    grid.set(19, 5, BORDER);
    for (let x = 1; x < 20; x++) grid.set(x, 3, BORDER);
    const r = makeRound(
      [
        { x: 18, y: 5, dir: Dir.Right },
        { x: 2, y: 9, dir: Dir.Right },
      ],
      { grid },
    );
    expect(botTurn(r, "anna", seededRng(1), noRandom)).toBe("right"); // downwards
  });

  it("survives alone much longer than driving straight", () => {
    const r = new Round({
      players: players(1),
      config: testConfig({ width: 60, height: 40, startInset: 5 }),
      rng: seededRng(3),
    });
    const end = playBots(r, 3);
    expect(end.players[0]!.deathTick).toBeGreaterThan(300); // driving straight it would be ~50 ticks
  });

  it("uses a hole in the border to escape", () => {
    const grid = Grid.withBorder(40, 20);
    grid.set(20, 0, 0);
    const r = new Round({
      players: players(2),
      grid,
      config: testConfig({ width: 40, height: 20, startInset: 4 }),
      spawns: [
        { x: 10, y: 10, dir: Dir.Right },
        { x: 30, y: 15, dir: Dir.Left },
      ],
      rng: seededRng(1),
    });
    const end = playBots(r, 1);
    expect(end.reason).toBe("escape");
  });

  it("6 bots play a complete round with explosions (reproducible)", () => {
    const run = () =>
      playBots(
        new Round({
          players: players(6),
          config: testConfig({ width: 120, height: 75, startInset: 12, explosion: { particleCount: 24 } }),
          rng: seededRng(11),
        }),
        11,
      );
    const a = run();
    expect(["survivor", "escape", "draw"]).toContain(a.reason);
    expect(run()).toEqual(a);
  });
});
