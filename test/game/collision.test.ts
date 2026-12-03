import { describe, expect, it } from "vitest";
import { trailCell } from "../../src/game/grid.js";
import { Dir, makeRound, ticks } from "./helpers.js";

const idle = { x: 2, y: 9, dir: Dir.Right };

describe("Kollision", () => {
  it("Aufprall am Rand: Tod ohne Killer", () => {
    const r = makeRound([{ x: 18, y: 5, dir: Dir.Right }, idle]);
    const [e1, e2] = ticks(r, 2);
    expect(e1!.deaths).toEqual([]);
    expect(e2!.deaths).toEqual([{ id: "anna", x: 19, y: 5, cause: "border", killedBy: [] }]);
    const a = r.player("anna");
    expect(a.alive).toBe(false);
    expect(a.deathTick).toBe(2);
    expect([a.x, a.y]).toEqual([19, 5]); // betritt die Wand nicht
  });

  it("Aufprall in die eigene Spur: Tod ohne Killer", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle]);
    ticks(r, 2); // (7,5)
    r.queueInput("anna", "right", 1);
    r.queueInput("anna", "right", 2);
    r.queueInput("anna", "right", 3);
    const [e3, e4, e5] = ticks(r, 3); // (7,6) -> (6,6) -> Ziel (6,5) ist eigene Spur
    expect(e3!.deaths).toEqual([]);
    expect(e4!.deaths).toEqual([]);
    expect(e5!.deaths).toEqual([{ id: "anna", x: 6, y: 6, cause: "self", killedBy: [] }]);
    expect(r.player("bob").kills).toEqual([]);
  });

  it("Aufprall in eine fremde Spur: Kill für den Besitzer der Spur", () => {
    const r = makeRound([
      { x: 5, y: 3, dir: Dir.Right },
      { x: 8, y: 7, dir: Dir.Up },
    ]);
    ticks(r, 3); // Anna (8,3), Bob (8,4)
    const e4 = r.tick();
    expect(e4.deaths).toEqual([{ id: "bob", x: 8, y: 4, cause: "trail", killedBy: ["anna"] }]);
    expect(r.player("anna").kills).toEqual(["bob"]);
    expect(r.player("bob").killedBy).toEqual(["anna"]);
  });

  it("frontal in dieselbe Zelle: beide sterben, gegenseitiger Kill", () => {
    const r = makeRound([
      { x: 5, y: 5, dir: Dir.Right },
      { x: 9, y: 5, dir: Dir.Left },
    ]);
    ticks(r, 1);
    const e2 = r.tick(); // beide wollen nach (7,5)
    expect(e2.deaths).toEqual([
      { id: "anna", x: 6, y: 5, cause: "headon", killedBy: ["bob"] },
      { id: "bob", x: 8, y: 5, cause: "headon", killedBy: ["anna"] },
    ]);
    expect(r.player("anna").kills).toEqual(["bob"]);
    expect(r.player("bob").kills).toEqual(["anna"]);
    expect(r.grid.get(7, 5)).toBe(0); // niemand hat die Zelle betreten
  });

  it("frontal direkt nebeneinander (Platztausch): beide sterben, gegenseitiger Kill", () => {
    const r = makeRound([
      { x: 5, y: 5, dir: Dir.Right },
      { x: 8, y: 5, dir: Dir.Left },
    ]);
    ticks(r, 1); // Anna (6,5), Bob (7,5)
    const e2 = r.tick();
    expect(e2.deaths.map((d) => [d.id, d.killedBy])).toEqual([
      ["anna", ["bob"]],
      ["bob", ["anna"]],
    ]);
  });

  it("drei Spieler in dieselbe Zelle: jeder tötet die beiden anderen", () => {
    const r = makeRound([
      { x: 5, y: 5, dir: Dir.Right },
      { x: 9, y: 5, dir: Dir.Left },
      { x: 7, y: 7, dir: Dir.Up },
    ]);
    ticks(r, 2);
    expect(r.player("anna").killedBy).toEqual(["bob", "carl"]);
    expect(r.player("bob").killedBy).toEqual(["anna", "carl"]);
    expect(r.player("carl").killedBy).toEqual(["anna", "bob"]);
    expect(r.player("anna").kills).toEqual(["bob", "carl"]);
  });

  it("die Spur eines toten Spielers bleibt als Wand stehen und er bewegt sich nicht mehr", () => {
    const r = makeRound([
      { x: 16, y: 5, dir: Dir.Right },
      { x: 2, y: 2, dir: Dir.Right },
      { x: 2, y: 8, dir: Dir.Right },
    ]);
    ticks(r, 4); // Anna stirbt in Tick 4 am Rand
    expect(r.player("anna").alive).toBe(false);
    const e = r.tick();
    expect(e.moves.map((m) => m.id)).toEqual(["bob", "carl"]);
    for (let x = 16; x <= 19; x++) expect(r.grid.get(x, 5)).toBe(trailCell(0));
    expect(r.queueInput("anna", "left", 1)).toBe(false);
  });

  it("Spieler, die im selben Tick sterben, zählen ihre Spuren noch als Wand", () => {
    // Bob fährt in Annas Spur, Anna im selben Tick an den Rand.
    const r = makeRound([
      { x: 18, y: 3, dir: Dir.Right },
      { x: 18, y: 5, dir: Dir.Up },
      { x: 2, y: 8, dir: Dir.Right },
    ]);
    ticks(r, 1); // Anna (19,3), Bob (18,4)
    const e2 = r.tick(); // Anna -> (20,3) = Rand, Bob -> (18,3) = Annas Spur
    expect(e2.deaths).toEqual([
      { id: "anna", x: 19, y: 3, cause: "border", killedBy: [] },
      { id: "bob", x: 18, y: 4, cause: "trail", killedBy: ["anna"] },
    ]);
    expect(r.player("anna").kills).toEqual(["bob"]);
    expect(e2.end).toMatchObject({ reason: "survivor", winners: ["carl"] });
  });
});
