import { describe, expect, it } from "vitest";
import { Field, PARTICLE_SPEED } from "../../src/client/field.js";
import { BORDER, EMPTY, trailCell } from "../../src/game/grid.js";
import type { ServerMessage } from "../../src/shared/protocol.js";

type Tick = Extract<ServerMessage, { t: "tick" }>;

const start: Extract<ServerMessage, { t: "roundStart" }> = {
  t: "roundStart",
  round: 1,
  width: 21,
  height: 11,
  tickRate: 60,
  startsInMs: 1000,
  players: [
    { id: "a", name: "A", slot: 0, x: 5, y: 5, dir: 1 },
    { id: "b", name: "B", slot: 1, x: 15, y: 5, dir: 3 },
  ],
};

const tick = (t: Partial<Tick>): Tick => ({ t: "tick", tick: 1, moves: [], deaths: [], explosions: [], escapes: [], ...t });

describe("Client-Feldzustand", () => {
  it("baut Rand und Startpositionen aus roundStart auf", () => {
    const f = new Field(start, 100);
    expect(f.grid.get(0, 0)).toBe(BORDER);
    expect(f.grid.get(20, 10)).toBe(BORDER);
    expect(f.grid.get(5, 5)).toBe(trailCell(0));
    expect(f.grid.get(15, 5)).toBe(trailCell(1));
    expect(f.startsAt).toBe(1100);
  });

  it("schreibt Spuren aus den Tick-Bewegungen fort; Entkommene verlassen das Feld", () => {
    const f = new Field(start, 0);
    f.applyTick(tick({ moves: [{ id: "a", x: 6, y: 5, dir: 1 }, { id: "b", x: 21, y: 5, dir: 1 }], escapes: ["b"] }), 0);
    expect(f.grid.get(6, 5)).toBe(trailCell(0));
    expect(f.players.get("b")).toMatchObject({ x: 21, alive: false });
  });

  it("gelöschte Zellen verschwinden erst, wenn ein Partikel sie erreicht", () => {
    const f = new Field(start, 0);
    f.grid.set(7, 5, trailCell(1));
    f.applyTick(
      tick({
        deaths: [{ id: "a", x: 5, y: 5, cause: "border", killedBy: [] }],
        explosions: [{ id: "a", originX: 5, originY: 5, particles: [{ angle: 0, range: 3, endX: 8, endY: 5 }], cleared: [7, 5] }],
      }),
      1000,
    );
    const idx = f.grid.index(7, 5);
    expect(f.grid.get(7, 5)).toBe(EMPTY); // logisch sofort leer
    const reach = 1000 + 2 / PARTICLE_SPEED; // zweiter Schritt des Partikels
    expect(f.visibleCell(idx, reach - 1)).toBe(trailCell(1));
    expect(f.visibleCell(idx, reach)).toBe(EMPTY);

    const p = f.particles[0]!;
    expect(f.particlePosition(p, 1000)).toEqual({ x: 6, y: 5 });
    expect(f.particlePosition(p, reach)).toEqual({ x: 8, y: 5 });
    expect(f.particlePosition(p, 1000 + 3 / PARTICLE_SPEED)).toBeNull();
    expect(f.players.get("a")!.alive).toBe(false);

    expect(f.hasEffects()).toBe(true);
    f.prune(1000 + 3 / PARTICLE_SPEED);
    expect(f.hasEffects()).toBe(false);
  });

  it("fährt ein Spieler in eine noch sichtbar gelöschte Zelle, zählt seine Spur", () => {
    const f = new Field(start, 0);
    f.grid.set(7, 5, BORDER);
    f.applyTick(
      tick({ explosions: [{ id: "b", originX: 5, originY: 3, particles: [], cleared: [7, 5] }] }),
      0,
    );
    // ohne Partikel, das die Zelle erreicht: sofort leer
    expect(f.visibleCell(f.grid.index(7, 5), 0)).toBe(EMPTY);
    f.grid.set(8, 5, BORDER);
    f.applyTick(
      tick({ explosions: [{ id: "b", originX: 5, originY: 5, particles: [{ angle: 0, range: 5, endX: 10, endY: 5 }], cleared: [8, 5] }] }),
      0,
    );
    f.applyTick(tick({ moves: [{ id: "b", x: 8, y: 5, dir: 3 }] }), 1);
    expect(f.visibleCell(f.grid.index(8, 5), 2)).toBe(trailCell(1));
  });
});

describe("Wiedereinstieg per Snapshot", () => {
  it("übernimmt Zellen, Positionen, Lebend-Status und Countdown", async () => {
    const { encodeCells } = await import("../../src/shared/protocol.js");
    const cells = new Uint8Array(21 * 11);
    cells[0] = BORDER;
    cells[5 * 21 + 9] = trailCell(1);
    const f = Field.fromSnapshot(
      {
        t: "snapshot",
        round: 2,
        width: 21,
        height: 11,
        tickRate: 60,
        tick: 42,
        startsInMs: 0,
        players: [
          { id: "a", name: "A", slot: 0, x: 3, y: 3, dir: 1, alive: false },
          { id: "b", name: "B", slot: 1, x: 9, y: 5, dir: 3, alive: true },
        ],
        cells: encodeCells(cells),
      },
      500,
    );
    expect(f.grid.cells).toEqual(cells);
    expect(f.lastTick).toBe(42);
    expect(f.players.get("a")!.alive).toBe(false);
    expect(f.players.get("b")).toMatchObject({ x: 9, y: 5, alive: true });
    expect(f.startsAt).toBe(500);
  });
});
