import type { ExplosionConfig } from "./config.js";
import { EMPTY, type Grid } from "./grid.js";
import { randInt, type Rng } from "./rng.js";

export interface Particle {
  /** Flight direction in radians (0 = right, PI/2 = down). */
  angle: number;
  /** Rolled range in cells. */
  range: number;
  /** Last cell inside the field that the particle reached. */
  endX: number;
  endY: number;
}

export interface ExplosionResult {
  originX: number;
  originY: number;
  particles: Particle[];
  /** Deleted wall cells as a flat list [x0, y0, x1, y1, ...], without duplicates. */
  cleared: number[];
}

/**
 * The cells a particle passes one after another (step t = 1..range)
 * until it leaves the field. Server (calculation) and client (animation) use the same path.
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
 * Sets off an explosion at the origin: every particle gets a random direction
 * (0..360 degrees) and a random range in [minRange, maxRange]. It flies straight in
 * steps of 1 cell; every wall cell it hits (trail or border) is deleted.
 * If a particle leaves the field, it ends there.
 *
 * Modifies `grid` directly. All dice rolls come from `rng` only.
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
