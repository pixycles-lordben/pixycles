import { BORDER, EMPTY, MAX_PLAYERS, trailCell } from "../game/grid.js";
import { LINK_DIRS, LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP, type Field } from "./field.js";
import { pixelOf, type ColorScheme } from "./palette.js";

/** Largest integer factor with which w x h fits into the available space (at least 1). */
export function fitScale(availW: number, availH: number, w: number, h: number): number {
  return Math.max(1, Math.floor(Math.min(availW / w, availH / h)));
}

/** Blink rate of the own start position during the countdown. */
const BLINK_MS = 120;

/**
 * Position of the line within a cell of k x k screen pixels: about 2/3 of the cell,
 * the rest stays free as a gap to the neighboring cell (for k = 3: 2 pixels line, 1 pixel gap).
 */
export function lineGeometry(k: number): { offset: number; thickness: number } {
  const thickness = Math.max(1, Math.round((k * 2) / 3));
  return { offset: Math.floor((k - thickness) / 2), thickness };
}

/**
 * Draws a cell as a k x k block into `buf` (row length `stride`): background, on top the
 * line piece in the middle, extended to the cell edge in every linked direction (`mask`).
 */
export function drawCell(
  buf: Uint32Array,
  stride: number,
  cx: number,
  cy: number,
  k: number,
  color: number,
  background: number,
  mask: number,
): void {
  const x0 = cx * k;
  const y0 = cy * k;
  for (let y = 0; y < k; y++) buf.fill(background, (y0 + y) * stride + x0, (y0 + y) * stride + x0 + k);
  if (color === background) return;

  const { offset: o, thickness: t } = lineGeometry(k);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++) buf.fill(color, (y0 + yy) * stride + x0 + x, (y0 + yy) * stride + x0 + x + w);
  };
  rect(o, o, t, t);
  if (mask & LINK_UP) rect(o, 0, t, o);
  if (mask & LINK_DOWN) rect(o, o + t, t, k - o - t);
  if (mask & LINK_LEFT) rect(0, o, o, t);
  if (mask & LINK_RIGHT) rect(o + t, o, k - o - t, t);
}

/**
 * Draws the field at full screen resolution: every cell as a block of k x k device pixels,
 * lines thinner than the cell. Only cells whose look has changed are redrawn.
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private buf: Uint32Array | null = null;
  /** Cell value -> pixel color. */
  private readonly lut = new Uint32Array(256);
  /** Pixels per cell (integer, in device pixels). */
  private k = 1;
  /** Per cell, what was drawn last (value | mask << 8); -1 = redraw. */
  private drawn = new Int32Array(0);
  /** Visible value per cell in the current frame (reused). */
  private visible = new Uint8Array(0);

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is not supported");
    this.ctx = ctx;
  }

  setScheme(s: ColorScheme): void {
    this.lut.fill(pixelOf(s.background));
    this.lut[EMPTY] = pixelOf(s.background);
    this.lut[BORDER] = pixelOf(s.border);
    for (let i = 0; i < MAX_PLAYERS; i++) this.lut[trailCell(i)] = pixelOf(s.players[i] ?? 1);
    this.drawn.fill(-1);
  }

  /** Pixels per cell; comes from the layout (integer scale factor). */
  setCellSize(k: number): void {
    this.k = Math.max(1, Math.floor(k));
  }

  private ensureSize(w: number, h: number): void {
    const pw = w * this.k;
    const ph = h * this.k;
    if (this.canvas.width !== pw || this.canvas.height !== ph || !this.image || this.drawn.length !== w * h) {
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.image = this.ctx.createImageData(pw, ph);
      this.buf = new Uint32Array(this.image.data.buffer);
      this.drawn = new Int32Array(w * h).fill(-1);
      this.visible = new Uint8Array(w * h);
    }
  }

  /**
   * @param blinkId Player whose position blinks during the countdown (one's own).
   */
  draw(field: Field, now: number, blinkId: string | null): void {
    const w = field.width;
    const h = field.height;
    this.ensureSize(w, h);
    const { k, lut, drawn, visible } = this;
    const buf = this.buf!;
    const stride = w * k;
    const cells = field.grid.cells;
    const links = field.links;

    if (field.pendingClears.size === 0) visible.set(cells);
    else for (let i = 0; i < cells.length; i++) visible[i] = field.visibleCell(i, now);

    // Particles and the blinking start position lie above the field, without links
    const overlay = new Map<number, number>();
    for (const p of field.particles) {
      const pos = field.particlePosition(p, now);
      if (pos) overlay.set(pos.y * w + pos.x, trailCell(p.slot));
    }
    if (blinkId && now < field.startsAt) {
      const me = field.players.get(blinkId);
      if (me && Math.floor(now / BLINK_MS) % 2 === 0) overlay.set(me.y * w + me.x, EMPTY);
    }

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let value = visible[i]!;
        let mask = 0;
        const over = overlay.get(i);
        if (over !== undefined) value = over;
        else if (value !== EMPTY) {
          const l = links[i]!;
          // Linked only if both cells agree and the neighbor is still visible
          for (const d of LINK_DIRS) {
            if (!(l & d.bit)) continue;
            const j = i + d.dy * w + d.dx;
            if (links[j]! & d.opposite && visible[j] !== EMPTY) mask |= d.bit;
          }
        }
        const key = value | (mask << 8);
        if (drawn[i] === key) continue;
        drawn[i] = key;
        drawCell(buf, stride, x, y, k, lut[value]!, lut[EMPTY]!, mask);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    if (maxX >= 0) {
      this.ctx.putImageData(this.image!, 0, 0, minX * k, minY * k, (maxX - minX + 1) * k, (maxY - minY + 1) * k);
    }
  }
}
