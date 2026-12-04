import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildFont, fontBytes, traceOutlines, UNITS_PER_EM } from "../../scripts/build-font.js";
import { ALIASES, GLYPHS } from "../../src/client/font/glyphs.js";

/** Nonzero winding at point (x, y) for polylines with vertical/horizontal edges. */
function winding(loops: [number, number][][], x: number, y: number): number {
  let w = 0;
  for (const loop of loops) {
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length]!;
      if (a[0] !== b[0] || a[0] <= x) return; // only vertical edges right of the point
      if (a[1] <= y && b[1] > y) w++;
      else if (b[1] <= y && a[1] > y) w--;
    });
  }
  return w;
}

describe("pixel font", () => {
  it("every character is an 8x8 grid of # and .", () => {
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      expect(rows, ch).toHaveLength(8);
      for (const row of rows) expect(row, ch).toMatch(/^[#.]{8}$/);
    }
  });

  it("covers all printable ASCII characters and German umlauts", () => {
    const covered = (ch: string) => ch in GLYPHS || (ALIASES[ch] !== undefined && ALIASES[ch] in GLYPHS);
    for (let c = 0x20; c <= 0x7e; c++) expect(covered(String.fromCharCode(c)), String.fromCharCode(c)).toBe(true);
    for (const ch of "ÄÖÜäöüß") expect(covered(ch), ch).toBe(true);
  });

  it("characters are distinguishable (no two identical grids)", () => {
    const seen = new Map<string, string>();
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      const key = rows.join("");
      expect(seen.get(key), `${ch} gleicht ${seen.get(key)}`).toBeUndefined();
      seen.set(key, ch);
    }
  });

  it("outlines cover exactly the set pixels", () => {
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      const loops = traceOutlines(rows);
      rows.forEach((row, y) =>
        [...row].forEach((c, x) => expect(winding(loops, x + 0.5, y + 0.5) !== 0, `${ch} at ${x},${y}`).toBe(c === "#")),
      );
    }
  });

  it("merges pixels into outlines: block = 1 rectangle, O = outside and hole", () => {
    const block = ["##", "##"];
    expect(traceOutlines(block)).toEqual([[[0, 0], [2, 0], [2, 2], [0, 2]]]);
    expect(traceOutlines(GLYPHS.O!)).toHaveLength(2);
  });

  it("the font has 1 em = 8 pixels, fixed width and the aliases", () => {
    const font = buildFont();
    expect(font.unitsPerEm).toBe(UNITS_PER_EM);
    expect(font.ascender - font.descender).toBe(UNITS_PER_EM);
    for (const ch of [..."AZ09!ÄÖÜß", "a", "ä"]) expect(font.charToGlyph(ch).advanceWidth, ch).toBe(UNITS_PER_EM);
    expect(font.charToGlyph("a").name).toBe(font.charToGlyph("A").name);
    expect(font.charToGlyph("ü").name).toBe(font.charToGlyph("Ü").name);
  });

  it("the committed font file is up to date (otherwise: npm run font)", () => {
    const committed = readFileSync("src/client/font/pixycles.otf");
    expect(fontBytes().equals(committed)).toBe(true);
  });
});
