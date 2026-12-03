import { describe, expect, it } from "vitest";
import { BORDER, Grid } from "../../src/game/grid.js";
import { Round } from "../../src/game/round.js";
import { seededRng } from "../../src/game/rng.js";
import { Dir, makeRound, players, sequenceRng, testConfig, ticks } from "./helpers.js";

describe("Entkommen", () => {
  it("wer durch ein Loch im Rand fährt, ist entkommen und die Runde endet sofort", () => {
    const grid = Grid.withBorder(21, 11);
    grid.set(20, 5, 0); // Loch im rechten Rand
    const r = makeRound(
      [
        { x: 18, y: 5, dir: Dir.Right },
        { x: 2, y: 8, dir: Dir.Right },
      ],
      { grid },
    );
    const [e1, e2] = ticks(r, 2);
    expect(e1!.end).toBeNull();
    expect(e2!.end).toBeNull();
    expect(r.player("anna").x).toBe(20); // steht jetzt im Loch (20,5)
    const e3 = r.tick();
    expect(e3.escapes).toEqual(["anna"]);
    expect(e3.end).toMatchObject({ reason: "escape", winners: ["anna"], tick: 3 });
    const a = r.player("anna");
    expect(a.escaped).toBe(true);
    expect(a.deathTick).toBeNull();
    expect(r.ended).toBe(true);
    expect(r.player("bob").alive).toBe(true);
  });

  it("Entkommen schlägt Überleben, auch wenn im selben Tick jemand stirbt", () => {
    const grid = Grid.withBorder(21, 11);
    grid.set(20, 5, 0);
    const r = makeRound(
      [
        { x: 18, y: 5, dir: Dir.Right },
        { x: 3, y: 8, dir: Dir.Left },
        { x: 10, y: 2, dir: Dir.Right },
      ],
      { grid },
    );
    const events = ticks(r, 3);
    const last = events[2]!;
    expect(last.deaths.map((d) => d.id)).toEqual(["bob"]);
    expect(last.end).toMatchObject({ reason: "escape", winners: ["anna"] });
  });

  it("Löcher aus einer Explosion lassen sich zum Entkommen nutzen", () => {
    const grid = Grid.withBorder(21, 11);
    grid.set(10, 2, BORDER); // Hindernis, an dem Bob zerschellt
    const r = makeRound(
      [
        { x: 5, y: 1, dir: Dir.Right },
        { x: 10, y: 4, dir: Dir.Up },
        { x: 2, y: 9, dir: Dir.Right },
      ],
      // Ein Partikel, Winkel 270 Grad (nach oben), Reichweite 3
      { grid, config: { explosion: { particleCount: 1, minRange: 3, maxRange: 3 } }, rng: sequenceRng([0.75, 0]) },
    );
    const [, e2] = ticks(r, 2);
    expect(e2!.deaths.map((d) => d.id)).toEqual(["bob"]);
    expect(e2!.explosions[0]!.cleared).toEqual([10, 2, 10, 0]);
    expect(r.grid.get(10, 0)).toBe(0); // Loch im oberen Rand

    ticks(r, 3); // Anna steht jetzt auf (10,1)
    expect([r.player("anna").x, r.player("anna").y]).toEqual([10, 1]);
    r.queueInput("anna", "left", 1); // nach oben ins Loch
    const [e6, e7] = ticks(r, 2);
    expect(e6!.moves).toContainEqual({ id: "anna", x: 10, y: 0, dir: Dir.Up });
    expect(e7!.end).toMatchObject({ reason: "escape", winners: ["anna"] });
  });
});

describe("Rundenende", () => {
  it("alle bis auf einen tot: der Überlebende gewinnt", () => {
    const r = makeRound([
      { x: 18, y: 3, dir: Dir.Right },
      { x: 2, y: 8, dir: Dir.Right },
    ]);
    const [, e2] = ticks(r, 2);
    expect(e2!.end).toMatchObject({ reason: "survivor", winners: ["bob"], tick: 2 });
  });

  it("alle sterben gleichzeitig: Unentschieden", () => {
    const r = makeRound([
      { x: 18, y: 3, dir: Dir.Right },
      { x: 2, y: 8, dir: Dir.Left },
    ]);
    const [, e2] = ticks(r, 2);
    expect(e2!.end).toMatchObject({ reason: "draw", winners: [] });
  });

  it("bei 3 Spielern läuft die Runde nach dem ersten Tod weiter", () => {
    const r = makeRound([
      { x: 18, y: 3, dir: Dir.Right },
      { x: 2, y: 5, dir: Dir.Right },
      { x: 2, y: 8, dir: Dir.Right },
    ]);
    const [, e2] = ticks(r, 2);
    expect(e2!.deaths).toHaveLength(1);
    expect(e2!.end).toBeNull();
  });

  it("nach dem Rundenende sind keine Ticks und Eingaben mehr möglich", () => {
    const r = makeRound([
      { x: 18, y: 3, dir: Dir.Right },
      { x: 2, y: 8, dir: Dir.Right },
    ]);
    ticks(r, 2);
    expect(() => r.tick()).toThrow();
    expect(r.queueInput("bob", "left", 1)).toBe(false);
  });

  it("das Ergebnis enthält Kills, Tode und Todeszeitpunkte aller Spieler", () => {
    const r = makeRound([
      { x: 5, y: 3, dir: Dir.Right },
      { x: 8, y: 7, dir: Dir.Up },
    ]);
    const end = ticks(r, 4)[3]!.end!;
    expect(end.players).toEqual([
      { id: "anna", name: "Anna", slot: 0, deathTick: null, deathCause: null, escaped: false, kills: ["bob"], killedBy: [] },
      { id: "bob", name: "Bob", slot: 1, deathTick: 4, deathCause: "trail", escaped: false, kills: [], killedBy: ["anna"] },
    ]);
  });

  it("eine komplette Runde mit Standardfeld endet und ist mit festem Seed reproduzierbar", () => {
    const play = () => {
      const r = new Round({ players: players(6), config: testConfig({ width: 80, height: 50, startInset: 8, explosion: { particleCount: 20 } }), rng: seededRng(5) });
      const log = [];
      while (!r.ended) {
        // deterministische "Steuerung": jeder Spieler biegt alle 7+slot Ticks rechts ab
        for (const p of r.players) if (p.alive && r.tickCount % (7 + p.slot) === 0) r.queueInput(p.id, "right", r.tickCount);
        log.push(r.tick());
        if (log.length > 10_000) throw new Error("Runde endet nicht");
      }
      return log;
    };
    const a = play();
    expect(a.at(-1)!.end).not.toBeNull();
    expect(play()).toEqual(a);
  });
});
