import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/game/config.js";
import { Dir } from "../../src/game/direction.js";
import { trailCell } from "../../src/game/grid.js";
import { Round } from "../../src/game/round.js";
import { spawnPositions } from "../../src/game/spawn.js";
import { players } from "./helpers.js";

describe("start positions", () => {
  it("2 players: one left and one right, centered, driving towards each other", () => {
    expect(spawnPositions(2, DEFAULT_CONFIG)).toEqual([
      { x: 32, y: 100, dir: Dir.Right },
      { x: 287, y: 100, dir: Dir.Left },
    ]);
  });

  it("6 players: 3 per side, spread vertically", () => {
    const s = spawnPositions(6, DEFAULT_CONFIG);
    const left = s.filter((p) => p.dir === Dir.Right);
    const right = s.filter((p) => p.dir === Dir.Left);
    expect(left.map((p) => [p.x, p.y])).toEqual([[32, 50], [32, 100], [32, 150]]);
    expect(right.map((p) => [p.x, p.y])).toEqual([[287, 50], [287, 100], [287, 150]]);
  });

  it("odd number: the left side gets one more", () => {
    const s = spawnPositions(3, DEFAULT_CONFIG);
    expect(s).toEqual([
      { x: 32, y: 67, dir: Dir.Right },
      { x: 287, y: 100, dir: Dir.Left },
      { x: 32, y: 133, dir: Dir.Right },
    ]);
  });

  it("Round uses the default start positions and marks them as trail", () => {
    const r = new Round({ players: players(4) });
    for (const p of r.players) expect(r.grid.get(p.x, p.y)).toBe(trailCell(p.slot));
    expect(r.grid.width).toBe(320);
    expect(r.grid.height).toBe(200);
  });

  it("rejects too many players", () => {
    expect(() => new Round({ players: [...players(6), { id: "x", name: "X" }] })).toThrow();
  });
});
