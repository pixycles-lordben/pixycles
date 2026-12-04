import { describe, expect, it } from "vitest";
import { Field, LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP } from "../../src/client/field.js";
import { drawCell, lineGeometry, Renderer } from "../../src/client/render.js";
import { BORDER, EMPTY, trailCell } from "../../src/game/grid.js";
import type { ServerMessage } from "../../src/shared/protocol.js";

type Tick = Extract<ServerMessage, { t: "tick" }>;
const tick = (t: Partial<Tick>): Tick => ({ t: "tick", tick: 1, moves: [], deaths: [], explosions: [], escapes: [], ...t });

const start: Extract<ServerMessage, { t: "roundStart" }> = {
  t: "roundStart",
  round: 1,
  width: 12,
  height: 8,
  tickRate: 42,
  startsInMs: 0,
  players: [
    { id: "a", name: "A", slot: 0, x: 3, y: 3, dir: 1 },
    { id: "b", name: "B", slot: 1, x: 3, y: 4, dir: 1 },
  ],
};

/** Zeichnet einen Block als Text: "#" Linie, "." Hintergrund. */
function block(buf: Uint32Array, stride: number, cx: number, cy: number, k: number, on: number): string[] {
  const rows: string[] = [];
  for (let y = 0; y < k; y++) {
    let r = "";
    for (let x = 0; x < k; x++) r += buf[(cy * k + y) * stride + cx * k + x] === on ? "#" : ".";
    rows.push(r);
  }
  return rows;
}

describe("Liniengeometrie", () => {
  it("Linie etwa 2/3 der Zelle, mindestens 1 Pixel", () => {
    expect(lineGeometry(1)).toEqual({ offset: 0, thickness: 1 });
    expect(lineGeometry(3)).toEqual({ offset: 0, thickness: 2 });
    expect(lineGeometry(6)).toEqual({ offset: 1, thickness: 4 });
  });

  it("drawCell verlängert die Linie nur in verbundene Richtungen", () => {
    const k = 6;
    const buf = new Uint32Array(k * k);
    drawCell(buf, k, 0, 0, k, 7, 0, 0);
    expect(block(buf, k, 0, 0, k, 7)).toEqual(["......", ".####.", ".####.", ".####.", ".####.", "......"]);
    drawCell(buf, k, 0, 0, k, 7, 0, LINK_RIGHT | LINK_DOWN);
    expect(block(buf, k, 0, 0, k, 7)).toEqual(["......", ".#####", ".#####", ".#####", ".#####", ".####."]);
    drawCell(buf, k, 0, 0, k, 7, 0, LINK_UP | LINK_LEFT);
    expect(block(buf, k, 0, 0, k, 7)).toEqual([".####.", "#####.", "#####.", "#####.", "#####.", "......"]);
  });

  it("leere Zelle ist reiner Hintergrund", () => {
    const buf = new Uint32Array(9).fill(5);
    drawCell(buf, 3, 0, 0, 3, 0, 0, LINK_RIGHT);
    expect([...buf]).toEqual(Array(9).fill(0));
  });
});

describe("Verbindungen im Client-Feld", () => {
  it("verbindet entlang des gefahrenen Weges, nicht mit der Nachbarspur", () => {
    const f = new Field(start, 0);
    f.applyTick(tick({ moves: [{ id: "a", x: 4, y: 3, dir: 1 }, { id: "b", x: 4, y: 4, dir: 1 }] }), 0);
    const at = (x: number, y: number) => f.links[f.grid.index(x, y)]!;
    expect(at(3, 3)).toBe(LINK_RIGHT);
    expect(at(4, 3)).toBe(LINK_LEFT);
    expect(at(4, 4)).toBe(LINK_LEFT);
    // a biegt nach unten ab? Geht nicht (b ist dort) – a biegt nach oben ab
    f.applyTick(tick({ moves: [{ id: "a", x: 4, y: 2, dir: 0 }] }), 0);
    expect(at(4, 3)).toBe(LINK_LEFT | LINK_UP);
    expect(at(4, 2)).toBe(LINK_DOWN);
  });

  it("der Rand ist ein geschlossener Ring", () => {
    const f = new Field(start, 0);
    const at = (x: number, y: number) => f.links[f.grid.index(x, y)]!;
    expect(at(0, 0)).toBe(LINK_RIGHT | LINK_DOWN);
    expect(at(5, 0)).toBe(LINK_LEFT | LINK_RIGHT);
    expect(at(11, 7)).toBe(LINK_UP | LINK_LEFT);
  });

  it("eine nach einer Explosion neu befahrene Zelle verliert ihre alten Verbindungen", () => {
    const f = new Field(start, 0);
    f.applyTick(tick({ moves: [{ id: "a", x: 4, y: 3, dir: 1 }] }), 0);
    // Zelle (4,3) wird frei gesprengt, dann fährt b von unten hinein
    f.applyTick(tick({ explosions: [{ id: "a", originX: 4, originY: 3, particles: [], cleared: [4, 3] }] }), 0);
    f.applyTick(tick({ moves: [{ id: "b", x: 4, y: 4, dir: 1 }] }), 0);
    f.applyTick(tick({ moves: [{ id: "b", x: 4, y: 3, dir: 0 }] }), 0);
    expect(f.links[f.grid.index(4, 3)]).toBe(LINK_DOWN);
    expect(f.links[f.grid.index(3, 3)]! & LINK_RIGHT).toBe(0);
  });

  it("nach einem Snapshot gelten gleichfarbige Nachbarn als verbunden", () => {
    const f0 = new Field(start, 0);
    f0.grid.set(4, 3, trailCell(0));
    f0.grid.set(4, 4, trailCell(1));
    const cells = Buffer.from(f0.grid.cells).toString("base64");
    const f = Field.fromSnapshot({ ...start, t: "snapshot", tick: 5, players: start.players.map((p) => ({ ...p, alive: true })), cells }, 0);
    expect(f.links[f.grid.index(3, 3)]).toBe(LINK_RIGHT);
    expect(f.links[f.grid.index(3, 4)]).toBe(LINK_RIGHT);
    expect(f.grid.get(0, 0)).toBe(BORDER);
  });
});

describe("Renderer", () => {
  function fakeCanvas() {
    const puts: number[][] = [];
    const ctx = {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      // (Bild, Ziel-x, Ziel-y, geänderter Ausschnitt x, y, w, h) – gemerkt wird der Ausschnitt
      putImageData: (_img: unknown, _dx: number, _dy: number, ...rect: number[]) => puts.push(rect),
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
    return { canvas, puts };
  }

  const scheme = { background: 0, border: 1, players: [7, 5, 2, 3, 4, 6] };

  it("parallele Spuren bleiben getrennt, eine Spur ist durchgehend", () => {
    const { canvas } = fakeCanvas();
    const r = new Renderer(canvas);
    r.setScheme(scheme);
    r.setCellSize(3);
    const f = new Field(start, 0);
    f.applyTick(tick({ moves: [{ id: "a", x: 4, y: 3, dir: 1 }, { id: "b", x: 4, y: 4, dir: 1 }] }), 0);
    r.draw(f, 0, null);
    expect(canvas.width).toBe(36);
    expect(canvas.height).toBe(24);

    // Pixel als Text: Ausschnitt Spalten 9..14, Zeilen 9..14 (Zellen 3-4 / 3-4)
    const buf = new Uint32Array((r as unknown as { image: ImageData }).image.data.buffer);
    const bg = buf[19 * 36 + 19]!; // Mitte der leeren Zelle (6,6)
    const rows: string[] = [];
    for (let y = 9; y < 15; y++) {
      let s = "";
      for (let x = 9; x < 15; x++) s += buf[y * 36 + x] === bg ? "." : "#";
      rows.push(s);
    }
    expect(rows).toEqual([
      "#####.", // Spur a: durchgehend über beide Zellen
      "#####.",
      "......", // Fuge zwischen den Spuren
      "#####.", // Spur b
      "#####.",
      "......",
    ]);
  });

  it("zeichnet beim nächsten Bild nur geänderte Zellen neu", () => {
    const { canvas, puts } = fakeCanvas();
    const r = new Renderer(canvas);
    r.setScheme(scheme);
    r.setCellSize(2);
    const f = new Field(start, 0);
    r.draw(f, 0, null);
    expect(puts.at(-1)).toEqual([0, 0, 24, 16]); // erstes Bild: alles
    r.draw(f, 0, null);
    expect(puts).toHaveLength(1); // nichts geändert: nichts übertragen
    f.applyTick(tick({ moves: [{ id: "a", x: 4, y: 3, dir: 1 }] }), 0);
    r.draw(f, 0, null);
    expect(puts.at(-1)).toEqual([6, 6, 4, 2]); // Zellen (3,3) und (4,3)
    expect(f.grid.get(5, 3)).toBe(EMPTY);
  });
});
