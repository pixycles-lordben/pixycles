import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/game/config.js";
import { Dir } from "../../src/game/direction.js";
import { trailCell } from "../../src/game/grid.js";
import { Round } from "../../src/game/round.js";
import { spawnPositions } from "../../src/game/spawn.js";
import { players } from "./helpers.js";

describe("Startpositionen", () => {
  it("2 Spieler: je einer links und rechts, mittig, fahren aufeinander zu", () => {
    expect(spawnPositions(2, DEFAULT_CONFIG)).toEqual([
      { x: 32, y: 100, dir: Dir.Right },
      { x: 287, y: 100, dir: Dir.Left },
    ]);
  });

  it("6 Spieler: je 3 pro Seite, vertikal verteilt", () => {
    const s = spawnPositions(6, DEFAULT_CONFIG);
    const left = s.filter((p) => p.dir === Dir.Right);
    const right = s.filter((p) => p.dir === Dir.Left);
    expect(left.map((p) => [p.x, p.y])).toEqual([[32, 50], [32, 100], [32, 150]]);
    expect(right.map((p) => [p.x, p.y])).toEqual([[287, 50], [287, 100], [287, 150]]);
  });

  it("ungerade Anzahl: die linke Seite bekommt einen mehr", () => {
    const s = spawnPositions(3, DEFAULT_CONFIG);
    expect(s).toEqual([
      { x: 32, y: 67, dir: Dir.Right },
      { x: 287, y: 100, dir: Dir.Left },
      { x: 32, y: 133, dir: Dir.Right },
    ]);
  });

  it("Round nutzt die Standard-Startpositionen und markiert sie als Spur", () => {
    const r = new Round({ players: players(4) });
    for (const p of r.players) expect(r.grid.get(p.x, p.y)).toBe(trailCell(p.slot));
    expect(r.grid.width).toBe(320);
    expect(r.grid.height).toBe(200);
  });

  it("lehnt zu viele Spieler ab", () => {
    expect(() => new Round({ players: [...players(6), { id: "x", name: "X" }] })).toThrow();
  });
});
