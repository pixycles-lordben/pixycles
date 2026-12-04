import { Dir, step, turn, type Turn } from "./direction.js";
import { EMPTY, type Grid } from "./grid.js";
import type { Rng } from "./rng.js";
import type { Round } from "./round.js";

/**
 * Simple AI for free slots (and for tests):
 * 1. If there is a reachable hole in the border, it drives through it on the shortest path.
 * 2. Otherwise it avoids walls and picks the direction with the most free space.
 * 3. Now and then it turns at random, so bots are not predictable.
 */
export interface BotOptions {
  /** Upper limit of cells counted per direction when rating free space. */
  areaLimit: number;
  /** Upper limit of cells visited when searching for a hole. */
  escapeSearchLimit: number;
  /** From this free distance on, the bot prefers to drive straight. */
  minStraightRun: number;
  /** Probability per tick of a random turn (if it is safe). */
  randomTurnChance: number;
}

export const DEFAULT_BOT_OPTIONS: BotOptions = {
  areaLimit: 600,
  escapeSearchLimit: 8000,
  minStraightRun: 4,
  randomTurnChance: 0.03,
};

type Option = { turn: Turn | null; dir: Dir };

const OPTIONS: (Turn | null)[] = [null, "left", "right"];

/**
 * Reused buffer for breadth-first searches: instead of a set, every visited cell is
 * marked with the current search number (no cleanup needed).
 */
let marks = new Uint32Array(0);
let queue = new Int32Array(0);
let stamp = 0;

function beginSearch(size: number): number {
  if (marks.length < size) {
    marks = new Uint32Array(size);
    queue = new Int32Array(size);
    stamp = 0;
  }
  stamp++;
  if (stamp === 0xffffffff) {
    marks.fill(0);
    stamp = 1;
  }
  return stamp;
}

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

function isOut(grid: Grid, x: number, y: number): boolean {
  return !grid.inBounds(x, y);
}

function isFree(grid: Grid, x: number, y: number): boolean {
  return isOut(grid, x, y) || grid.get(x, y) === EMPTY;
}

/** Is there a free cell on the outer border (i.e. a hole)? */
export function hasHole(grid: Grid): boolean {
  const { width: w, height: h } = grid;
  for (let x = 0; x < w; x++) if (grid.get(x, 0) === EMPTY || grid.get(x, h - 1) === EMPTY) return true;
  for (let y = 1; y < h - 1; y++) if (grid.get(0, y) === EMPTY || grid.get(w - 1, y) === EMPTY) return true;
  return false;
}

/** Free cells reachable from (x, y) (at most `limit`). */
export function reachableArea(grid: Grid, x: number, y: number, limit: number): number {
  if (isOut(grid, x, y)) return limit; // outside = escaped = best possible
  if (grid.get(x, y) !== EMPTY) return 0;
  const { width: w, height: h, cells } = grid;
  const mark = beginSearch(cells.length);
  const start = y * w + x;
  marks[start] = mark;
  queue[0] = start;
  let tail = 1;
  for (let head = 0; head < tail && tail < limit; head++) {
    const k = queue[head]!;
    const cx = k % w;
    const cy = (k - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d]!;
      const ny = cy + DY[d]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return limit;
      const nk = ny * w + nx;
      if (marks[nk] === mark || cells[nk] !== EMPTY) continue;
      marks[nk] = mark;
      queue[tail++] = nk;
    }
  }
  return Math.min(tail, limit);
}

/** Number of free cells straight ahead up to the next wall (at most `max`). */
function straightRun(grid: Grid, x: number, y: number, dir: Dir, max: number): number {
  let n = 0;
  let p = step(x, y, dir);
  while (n < max && isFree(grid, p.x, p.y)) {
    if (isOut(grid, p.x, p.y)) return max;
    n++;
    p = step(p.x, p.y, dir);
  }
  return n;
}

/**
 * Shortest path from the head through a hole to the outside (breadth-first search).
 * Returns the direction of the first step or null.
 */
export function escapeDirection(grid: Grid, x: number, y: number, heading: Dir, limit: number): Dir | null {
  const { width: w, height: h, cells } = grid;
  const mark = beginSearch(cells.length);
  // First direction per cell, encoded in the queue entry: index * 4 + dir
  let tail = 0;
  for (const t of OPTIONS) {
    const d = t ? turn(heading, t) : heading;
    const n = step(x, y, d);
    if (isOut(grid, n.x, n.y)) return d;
    const k = n.y * w + n.x;
    if (cells[k] !== EMPTY || marks[k] === mark) continue;
    marks[k] = mark;
    queue[tail++] = k * 4 + d;
  }
  for (let head = 0; head < tail && tail < limit; head++) {
    const entry = queue[head]!;
    const via = (entry & 3) as Dir;
    const k = entry >> 2;
    const cx = k % w;
    const cy = (k - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d]!;
      const ny = cy + DY[d]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return via;
      const nk = ny * w + nx;
      if (marks[nk] === mark || cells[nk] !== EMPTY) continue;
      marks[nk] = mark;
      queue[tail++] = nk * 4 + via;
    }
  }
  return null;
}

/** Decides for a bot whether it turns in this tick. */
export function botTurn(round: Round, playerId: string, rng: Rng, opts: BotOptions = DEFAULT_BOT_OPTIONS): Turn | null {
  const p = round.player(playerId);
  if (!p.alive) return null;
  const grid = round.grid;

  const toTurn = (target: Dir): Turn | null =>
    target === p.dir ? null : target === turn(p.dir, "left") ? "left" : "right";

  // 1. Escape if possible
  if (hasHole(grid)) {
    const d = escapeDirection(grid, p.x, p.y, p.dir, opts.escapeSearchLimit);
    if (d !== null) return toTurn(d);
  }

  // 2. Avoid walls: rate the free space per direction
  const scored = OPTIONS.map((t): Option & { area: number } => {
    const dir = t ? turn(p.dir, t) : p.dir;
    const n = step(p.x, p.y, dir);
    return { turn: t, dir, area: reachableArea(grid, n.x, n.y, opts.areaLimit) };
  });
  const best = Math.max(...scored.map((o) => o.area));
  if (best === 0) return null; // lost, whatever the direction
  const good = scored.filter((o) => o.area >= best * 0.8 && o.area > 0);
  const straight = scored[0]!;

  // 3. turn at random now and then
  if (rng() < opts.randomTurnChance) {
    const turns = good.filter((o) => o.turn !== null);
    if (turns.length > 0) return turns[Math.floor(rng() * turns.length)]!.turn;
  }

  if (good.includes(straight) && straightRun(grid, p.x, p.y, p.dir, opts.minStraightRun) >= opts.minStraightRun) return null;

  // Among the good directions the one with the longest free run, on a tie the largest area
  good.sort(
    (a, b) =>
      straightRun(grid, p.x, p.y, b.dir, 64) - straightRun(grid, p.x, p.y, a.dir, 64) || b.area - a.area,
  );
  return good[0]!.turn;
}
