import type { ExplosionConfig } from "./config.js";
import { EMPTY, type Grid } from "./grid.js";
import { randInt, type Rng } from "./rng.js";

export interface Particle {
  /** Flugrichtung in Radiant (0 = rechts, PI/2 = unten). */
  angle: number;
  /** Gewürfelte Reichweite in Zellen. */
  range: number;
  /** Letzte Zelle innerhalb des Feldes, die das Partikel erreicht hat. */
  endX: number;
  endY: number;
}

export interface ExplosionResult {
  originX: number;
  originY: number;
  particles: Particle[];
  /** Gelöschte Wand-Zellen als flache Liste [x0, y0, x1, y1, ...], ohne Duplikate. */
  cleared: number[];
}

/**
 * Die Zellen, die ein Partikel nacheinander überfliegt (Schritt t = 1..range),
 * bis es das Feld verlässt. Server (Berechnung) und Client (Animation) nutzen dieselbe Bahn.
 */
export function particlePath(
  originX: number,
  originY: number,
  angle: number,
  range: number,
  width: number,
  height: number,
): { x: number; y: number }[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cells: { x: number; y: number }[] = [];
  for (let t = 1; t <= range; t++) {
    const x = originX + Math.round(cos * t);
    const y = originY + Math.round(sin * t);
    if (x < 0 || y < 0 || x >= width || y >= height) break;
    cells.push({ x, y });
  }
  return cells;
}

/**
 * Lässt am Ursprung eine Explosion los: Jedes Partikel bekommt eine zufällige Richtung
 * (0..360 Grad) und eine zufällige Reichweite in [minRange, maxRange]. Es fliegt in
 * Schritten von 1 Zelle geradeaus; jede getroffene Wand-Zelle (Spur oder Rand) wird gelöscht.
 * Verlässt ein Partikel das Feld, endet es dort.
 *
 * Verändert `grid` direkt. Die Würfel kommen ausschließlich aus `rng`.
 */
export function explode(grid: Grid, originX: number, originY: number, cfg: ExplosionConfig, rng: Rng): ExplosionResult {
  const particles: Particle[] = [];
  const cleared: number[] = [];

  for (let i = 0; i < cfg.particleCount; i++) {
    const angle = rng() * Math.PI * 2;
    const range = randInt(rng, cfg.minRange, cfg.maxRange);
    let endX = originX;
    let endY = originY;

    for (const { x, y } of particlePath(originX, originY, angle, range, grid.width, grid.height)) {
      endX = x;
      endY = y;
      if (grid.isWall(x, y)) {
        grid.set(x, y, EMPTY);
        cleared.push(x, y);
        if (cfg.particleStopsAtWall) break;
      }
    }
    particles.push({ angle, range, endX, endY });
  }

  return { originX, originY, particles, cleared };
}
