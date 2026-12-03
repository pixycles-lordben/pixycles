import type { GameConfig } from "./config.js";
import { Dir } from "./direction.js";

export interface Spawn {
  x: number;
  y: number;
  dir: Dir;
}

/**
 * Startpositionen: Spieler mit geradem Slot (0, 2, 4) starten links und fahren nach rechts,
 * ungerade Slots (1, 3, 5) starten rechts und fahren nach links. Je Seite werden die
 * Spieler gleichmäßig über die Höhe verteilt (bei 6 Spielern 3 pro Seite).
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
