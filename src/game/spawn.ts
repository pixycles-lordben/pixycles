import type { GameConfig } from "./config.js";
import { Dir } from "./direction.js";

export interface Spawn {
  x: number;
  y: number;
  dir: Dir;
}

/**
 * Start positions: players with an even slot (0, 2, 4) start on the left and drive right,
 * odd slots (1, 3, 5) start on the right and drive left. On each side the players are
 * spread evenly over the height (with 6 players 3 per side).
 */
export function spawnPositions(count: number, cfg: Pick<GameConfig, "width" | "height" | "startInset">): Spawn[] {
  const leftCount = Math.ceil(count / 2);
  const rightCount = Math.floor(count / 2);
  const result: Spawn[] = [];
  for (let slot = 0; slot < count; slot++) {
    const left = slot % 2 === 0;
    const indexOnSide = Math.floor(slot / 2);
    const sideCount = left ? leftCount : rightCount;
    const y = Math.round((cfg.height * (indexOnSide + 1)) / (sideCount + 1));
    const x = left ? cfg.startInset : cfg.width - 1 - cfg.startInset;
    result.push({ x, y, dir: left ? Dir.Right : Dir.Left });
  }
  return result;
}
