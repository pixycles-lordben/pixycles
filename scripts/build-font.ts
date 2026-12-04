/**
 * Erzeugt die PIXYCLES-Pixelschrift aus den 8x8-Rastern in src/client/font/glyphs.ts.
 * Aufruf: npm run font  ->  src/client/font/pixycles.otf
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";
import { ALIASES, GLYPHS } from "../src/client/font/glyphs.js";

/** 1 em = 8 Pixel. */
export const UNITS_PER_EM = 1024;
const PX = UNITS_PER_EM / 8;
/** Zeile 6 sitzt auf der Grundlinie, Zeile 7 ist Unterlänge. */
const BASELINE_ROW = 7;

type Point = [number, number];

/**
 * Umrisse der gesetzten Pixel als geschlossene Linienzüge (Rasterkoordinaten, y nach unten).
 * Kanten zwischen zwei gesetzten Pixeln heben sich auf; übrig bleibt der Rand der Fläche,
 * außen im Uhrzeigersinn, Löcher gegen den Uhrzeigersinn.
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

/** Entfernt Punkte, die mitten auf einer geraden Kante liegen. */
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
    description: "8x8-Pixelschrift für PIXYCLES, eigener Entwurf",
    version: "1.0",
    glyphs,
  } as ConstructorParameters<typeof opentype.Font>[0]);
}

/** Fester Zeitstempel im Font-Header, damit die Datei bei gleichem Inhalt bytegleich bleibt. */
const FONT_DATE = Date.UTC(2026, 11, 4) / 1000;
/** Sekunden zwischen 1904-01-01 (OpenType-Epoche) und 1970-01-01. */
const OPENTYPE_EPOCH_OFFSET = 2082844800;

/**
 * Schriftdatei als Bytes. opentype.js schreibt die aktuelle Uhrzeit in den head-Table;
 * die wird hier durch FONT_DATE ersetzt und die Prüfsummen neu berechnet.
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
  buf.writeUInt32BE(0, offset + 8); // checkSumAdjustment für die Berechnung auf 0
  buf.writeUInt32BE(checksum(buf, offset, length), head + 4);
  buf.writeUInt32BE((0xb1b0afba - checksum(buf, 0, buf.length)) >>> 0, offset + 8);
  return buf;
}

/** OpenType-Prüfsumme: Summe der 32-Bit-Wörter (mit Nullen aufgefüllt), modulo 2^32. */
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
  console.log(`${out}: ${Object.keys(GLYPHS).length} Zeichen, ${buffer.length} Bytes`);
}
