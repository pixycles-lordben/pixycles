import { BORDER, EMPTY, MAX_PLAYERS, trailCell } from "../game/grid.js";
import type { Field } from "./field.js";
import { pixelOf, type ColorScheme } from "./palette.js";

/** Größter ganzzahliger Faktor, mit dem w x h in den verfügbaren Platz passt (mindestens 1). */
export function fitScale(availW: number, availH: number, w: number, h: number): number {
  return Math.max(1, Math.floor(Math.min(availW / w, availH / h)));
}

/** Blinkfrequenz der eigenen Startposition während des Countdowns. */
const BLINK_MS = 120;

/**
 * Zeichnet das Feld pixelgenau in ein Canvas der logischen Größe (z. B. 320x200).
 * Das Hochskalieren übernimmt CSS (`image-rendering: pixelated`).
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private buf: Uint32Array | null = null;
  /** Zellwert -> Pixelfarbe. */
  private readonly lut = new Uint32Array(256);
  private highlight = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D wird nicht unterstützt");
    this.ctx = ctx;
  }

  setScheme(s: ColorScheme): void {
    this.lut.fill(pixelOf(s.background));
    this.lut[EMPTY] = pixelOf(s.background);
    this.lut[BORDER] = pixelOf(s.border);
    for (let i = 0; i < MAX_PLAYERS; i++) this.lut[trailCell(i)] = pixelOf(s.players[i] ?? 1);
    // Blinkfarbe: Hintergrund, damit die Startposition "an/aus" blinkt
    this.highlight = pixelOf(s.background);
  }

  private ensureSize(w: number, h: number): void {
    if (this.canvas.width !== w || this.canvas.height !== h || !this.image) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.image = this.ctx.createImageData(w, h);
      this.buf = new Uint32Array(this.image.data.buffer);
    }
  }

  /**
   * @param blinkId Spieler, dessen Position während des Countdowns blinkt (der eigene).
   */
  draw(field: Field, now: number, blinkId: string | null): void {
    const w = field.width;
    const h = field.height;
    this.ensureSize(w, h);
    const buf = this.buf!;
    const cells = field.grid.cells;
    const lut = this.lut;

    if (field.pendingClears.size === 0) {
      for (let i = 0; i < cells.length; i++) buf[i] = lut[cells[i]!]!;
    } else {
      for (let i = 0; i < cells.length; i++) buf[i] = lut[field.visibleCell(i, now)]!;
    }

    for (const p of field.particles) {
      const pos = field.particlePosition(p, now);
      if (pos) buf[pos.y * w + pos.x] = lut[trailCell(p.slot)]!;
    }

    if (blinkId && now < field.startsAt) {
      const me = field.players.get(blinkId);
      if (me && Math.floor(now / BLINK_MS) % 2 === 0) buf[me.y * w + me.x] = this.highlight;
    }

    this.ctx.putImageData(this.image!, 0, 0);
  }
}
