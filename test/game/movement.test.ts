import { describe, expect, it } from "vitest";
import { step, turn } from "../../src/game/direction.js";
import { trailCell } from "../../src/game/grid.js";
import { Dir, makeRound, ticks } from "./helpers.js";

/** Zweiter Spieler weit weg, damit die Runde nicht sofort endet. */
const idle = { x: 2, y: 9, dir: Dir.Right };

describe("Abbiegen (relativ, 90 Grad)", () => {
  it("rechts dreht im Uhrzeigersinn", () => {
    expect(turn(Dir.Up, "right")).toBe(Dir.Right);
    expect(turn(Dir.Right, "right")).toBe(Dir.Down);
    expect(turn(Dir.Down, "right")).toBe(Dir.Left);
    expect(turn(Dir.Left, "right")).toBe(Dir.Up);
  });

  it("links dreht gegen den Uhrzeigersinn", () => {
    expect(turn(Dir.Up, "left")).toBe(Dir.Left);
    expect(turn(Dir.Left, "left")).toBe(Dir.Down);
    expect(turn(Dir.Down, "left")).toBe(Dir.Right);
    expect(turn(Dir.Right, "left")).toBe(Dir.Up);
  });

  it("step bewegt um genau eine Zelle (y wächst nach unten)", () => {
    expect(step(5, 5, Dir.Up)).toEqual({ x: 5, y: 4 });
    expect(step(5, 5, Dir.Right)).toEqual({ x: 6, y: 5 });
    expect(step(5, 5, Dir.Down)).toEqual({ x: 5, y: 6 });
    expect(step(5, 5, Dir.Left)).toEqual({ x: 4, y: 5 });
  });
});

describe("Bewegung", () => {
  it("bewegt sich pro Tick 1 Zelle und zieht eine Spur", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle]);
    expect(r.grid.get(5, 5)).toBe(trailCell(0));

    const [e1] = ticks(r, 1);
    expect(e1!.moves).toContainEqual({ id: "anna", x: 6, y: 5, dir: Dir.Right });

    ticks(r, 2);
    const a = r.player("anna");
    expect([a.x, a.y]).toEqual([8, 5]);
    for (let x = 5; x <= 8; x++) expect(r.grid.get(x, 5)).toBe(trailCell(0));
    expect(r.grid.get(9, 5)).toBe(0);
  });

  it("wendet eine Eingabe im nächsten Tick an", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle]);
    r.queueInput("anna", "right", 1);
    expect(r.player("anna").dir).toBe(Dir.Right); // noch nicht sofort
    r.tick();
    const a = r.player("anna");
    expect(a.dir).toBe(Dir.Down);
    expect([a.x, a.y]).toEqual([5, 6]);
  });

  it("verliert schnelle Doppeltipps nicht: zweimal rechts = Wende über zwei Ticks", () => {
    const r = makeRound([{ x: 5, y: 4, dir: Dir.Right }, idle]);
    r.queueInput("anna", "right", 1);
    r.queueInput("anna", "right", 2);
    r.tick();
    expect(r.player("anna").dir).toBe(Dir.Down);
    r.tick();
    const a = r.player("anna");
    expect(a.dir).toBe(Dir.Left);
    expect([a.x, a.y]).toEqual([4, 5]);
  });

  it("verwirft doppelte und veraltete laufende Nummern", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle]);
    expect(r.queueInput("anna", "right", 5)).toBe(true);
    expect(r.queueInput("anna", "left", 5)).toBe(false);
    expect(r.queueInput("anna", "left", 3)).toBe(false);
    r.tick();
    r.tick();
    expect(r.player("anna").dir).toBe(Dir.Down);
  });

  it("resetInputSequence erlaubt wieder kleine laufende Nummern", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle]);
    expect(r.queueInput("anna", "right", 9)).toBe(true);
    expect(r.queueInput("anna", "right", 1)).toBe(false);
    r.resetInputSequence("anna");
    expect(r.queueInput("anna", "right", 1)).toBe(true);
  });

  it("begrenzt den Eingabepuffer", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle], { config: { inputBufferSize: 2 } });
    expect(r.queueInput("anna", "left", 1)).toBe(true);
    expect(r.queueInput("anna", "left", 2)).toBe(true);
    expect(r.queueInput("anna", "left", 3)).toBe(false);
  });

  it("berücksichtigt eine feste Eingabeverzögerung", () => {
    const r = makeRound([{ x: 5, y: 5, dir: Dir.Right }, idle], { config: { inputDelayTicks: 2 } });
    r.queueInput("anna", "right", 1);
    ticks(r, 2);
    expect(r.player("anna").dir).toBe(Dir.Right);
    r.tick();
    const a = r.player("anna");
    expect(a.dir).toBe(Dir.Down);
    expect([a.x, a.y]).toEqual([7, 6]);
  });

  it("ohne Eingabe fährt ein Spieler geradeaus", () => {
    const r = makeRound([{ x: 5, y: 3, dir: Dir.Down }, idle]);
    ticks(r, 4);
    const a = r.player("anna");
    expect([a.x, a.y, a.dir]).toEqual([5, 7, Dir.Down]);
  });
});
