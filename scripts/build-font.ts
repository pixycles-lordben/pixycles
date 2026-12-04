/**
 * Generates the PIXYCLES pixel font from the 8x8 grids in src/client/font/glyphs.ts.
 * Usage: npm run font  ->  src/client/font/pixycles.otf
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";
import { ALIASES, GLYPHS } from "../src/client/font/glyphs.js";

/** 1 em = 8 pixels. */
export const UNITS_PER_EM = 1024;
const PX = UNITS_PER_EM / 8;
/** Row 6 sits on the baseline, row 7 is the descender. */
const BASELINE_ROW = 7;

type Point = [number, number];

/**
 * Outlines of the set pixels as closed polylines (grid coordinates, y downwards).
 * Edges between two set pixels cancel out; what remains is the border of the area,
 * outside clockwise, holes counterclockwise.
 */
export function traceOutlines(rows: readonly string[]): Point[][] {
  const edges = new Map<string, [Point, Point]>();
  const key = (a: Point, b: Point) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
  const add = (a: Point, b: Point) => {
    const reverse = key(b, a);
    if (edges.has(reverse)) edges.delete(reverse);
    else edges.set(key(a, b), [a, b]);
  };
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c !== "#") return;
      add([x, y], [x + 1, y]);
      add([x + 1, y], [x + 1, y + 1]);
      add([x + 1, y + 1], [x, y + 1]);
      add([x, y + 1], [x, y]);
    }),
  );

  const from = new Map<string, [Point, Point][]>();
  for (const e of edges.values()) {
    const k = `${e[0][0]},${e[0][1]}`;
    from.set(k, [...(from.get(k) ?? []), e]);
  }

  const loops: Point[][] = [];
  for (;;) {
    const first = [...from.values()].find((list) => list.length > 0)?.[0];
    if (!first) break;
    const loop: Point[] = [];
    let edge = first;
    for (;;) {
      const startKey = `${edge[0][0]},${edge[0][1]}`;
      const list = from.get(startKey)!;
      list.splice(list.indexOf(edge), 1);
      loop.push(edge[0]);
      const next = from.get(`${edge[1][0]},${edge[1][1]}`);
      if (!next || next.length === 0) break;
      edge = next[0]!;
    }
    loops.push(simplify(loop));
  }
  return loops;
}

/** Removes points lying in the middle of a straight edge. */
function simplify(loop: Point[]): Point[] {
  return loop.filter((p, i) => {
    const prev = loop[(i - 1 + loop.length) % loop.length]!;
    const next = loop[(i + 1) % loop.length]!;
    return !((prev[0] === p[0] && p[0] === next[0]) || (prev[1] === p[1] && p[1] === next[1]));
  });
}

function glyphPath(rows: readonly string[]): opentype.Path {
  const path = new opentype.Path();
  for (const loop of traceOutlines(rows)) {
    loop.forEach(([x, y], i) => {
      const fx = x * PX;
      const fy = (BASELINE_ROW - y) * PX;
      if (i === 0) path.moveTo(fx, fy);
      else path.lineTo(fx, fy);
    });
    path.close();
  }
  return path;
}

export function buildFont(): opentype.Font {
  const aliasesOf = new Map<string, number[]>();
  for (const [alias, target] of Object.entries(ALIASES))
    aliasesOf.set(target, [...(aliasesOf.get(target) ?? []), alias.codePointAt(0)!]);

  const glyphs = [new opentype.Glyph({ name: ".notdef", advanceWidth: UNITS_PER_EM, path: new opentype.Path() })];
  for (const [ch, rows] of Object.entries(GLYPHS)) {
    const code = ch.codePointAt(0)!;
    glyphs.push(
      new opentype.Glyph({
        name: `uni${code.toString(16).toUpperCase().padStart(4, "0")}`,
        unicode: code,
        unicodes: [code, ...(aliasesOf.get(ch) ?? [])],
        advanceWidth: UNITS_PER_EM,
        path: glyphPath(rows),
      }),
    );
  }

  return new opentype.Font({
    familyName: "Pixycles",
    styleName: "Regular",
    unitsPerEm: UNITS_PER_EM,
    ascender: BASELINE_ROW * PX,
    descender: -PX,
    designer: "LordBen",
    description: "8x8 pixel font for PIXYCLES, own design",
    version: "1.0",
    glyphs,
  } as ConstructorParameters<typeof opentype.Font>[0]);
}

/** Fixed timestamp in the font header, so the file stays byte-identical for the same content. */
const FONT_DATE = Date.UTC(2026, 11, 4) / 1000;
/** Seconds between 1904-01-01 (OpenType epoch) and 1970-01-01. */
const OPENTYPE_EPOCH_OFFSET = 2082844800;

/**
 * Font file as bytes. opentype.js writes the current time into the head table;
 * it is replaced by FONT_DATE here and the checksums are recomputed.
 */
export function fontBytes(font: opentype.Font = buildFont()): Buffer {
  const buf = Buffer.from(font.toArrayBuffer());
  const numTables = buf.readUInt16BE(4);
  let head = -1;
  for (let i = 0; i < numTables; i++) {
    const entry = 12 + 16 * i;
    if (buf.toString("latin1", entry, entry + 4) !== "head") continue;
    head = entry;
  }
  if (head < 0) throw new Error("head-Table fehlt");
  const offset = buf.readUInt32BE(head + 8);
  const length = buf.readUInt32BE(head + 12);
  const stamp = BigInt(FONT_DATE + OPENTYPE_EPOCH_OFFSET);
  buf.writeBigUInt64BE(stamp, offset + 20); // created
  buf.writeBigUInt64BE(stamp, offset + 28); // modified
  buf.writeUInt32BE(0, offset + 8); // checkSumAdjustment set to 0 for the calculation
  buf.writeUInt32BE(checksum(buf, offset, length), head + 4);
  buf.writeUInt32BE((0xb1b0afba - checksum(buf, 0, buf.length)) >>> 0, offset + 8);
  return buf;
}

/** OpenType checksum: sum of the 32 bit words (padded with zeros), modulo 2^32. */
function checksum(buf: Buffer, offset: number, length: number): number {
  let sum = 0;
  for (let i = offset; i < offset + length; i += 4) {
    let word = 0;
    for (let j = 0; j < 4; j++) word = (word << 8) | (i + j < buf.length && i + j < offset + length ? buf[i + j]! : 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = "src/client/font/pixycles.otf";
  const buffer = fontBytes();
  writeFileSync(out, buffer);
  console.log(`${out}: ${Object.keys(GLYPHS).length} glyphs, ${buffer.length} bytes`);
}
