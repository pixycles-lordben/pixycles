import { Dir, step, turn, type Turn } from "./direction.js";
import { EMPTY, type Grid } from "./grid.js";
import type { Rng } from "./rng.js";
import type { Round } from "./round.js";

/**
 * Einfache KI für freie Slots (und für Tests):
 * 1. Gibt es ein erreichbares Loch im Rand, fährt sie auf kürzestem Weg hindurch.
 * 2. Sonst weicht sie Wänden aus und wählt die Richtung mit dem meisten freien Platz.
 * 3. Ab und zu biegt sie zufällig ab, damit Bots nicht berechenbar sind.
 */
export interface BotOptions {
  /** Obergrenze der Zellen, die pro Richtung für die Platzbewertung gezählt werden. */
  areaLimit: number;
  /** Obergrenze der Zellen, die bei der Suche nach einem Loch besucht werden. */
  escapeSearchLimit: number;
  /** Ab dieser freien Strecke fährt der Bot bevorzugt geradeaus. */
  minStraightRun: number;
  /** Wahrscheinlichkeit pro Tick für ein zufälliges Abbiegen (wenn es sicher ist). */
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
 * Wiederverwendeter Puffer für Breitensuchen: statt eines Sets wird jede besuchte Zelle
 * mit der aktuellen Suchnummer markiert (kein Aufräumen nötig).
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

/** Gibt es eine freie Zelle am äußeren Rand (also ein Loch)? */
export function hasHole(grid: Grid): boolean {
  const { width: w, height: h } = grid;
  for (let x = 0; x < w; x++) if (grid.get(x, 0) === EMPTY || grid.get(x, h - 1) === EMPTY) return true;
  for (let y = 1; y < h - 1; y++) if (grid.get(0, y) === EMPTY || grid.get(w - 1, y) === EMPTY) return true;
  return false;
}

/** Freie Zellen, die von (x, y) aus erreichbar sind (höchstens `limit`). */
export function reachableArea(grid: Grid, x: number, y: number, limit: number): number {
  if (isOut(grid, x, y)) return limit; // draußen = entkommen = bestmöglich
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

/** Anzahl freier Zellen geradeaus bis zur nächsten Wand (höchstens `max`). */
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
 * Kürzester Weg vom Kopf durch ein Loch nach draußen (Breitensuche).
 * Liefert die Richtung des ersten Schritts oder null.
 */
export function escapeDirection(grid: Grid, x: number, y: number, heading: Dir, limit: number): Dir | null {
  const { width: w, height: h, cells } = grid;
  const mark = beginSearch(cells.length);
  // Erste Richtung je Zelle, kodiert im Queue-Eintrag: index * 4 + dir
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

/** Entscheidet für einen Bot, ob er in diesem Tick abbiegt. */
export function botTurn(round: Round, playerId: string, rng: Rng, opts: BotOptions = DEFAULT_BOT_OPTIONS): Turn | null {
  const p = round.player(playerId);
  if (!p.alive) return null;
  const grid = round.grid;

  const toTurn = (target: Dir): Turn | null =>
    target === p.dir ? null : target === turn(p.dir, "left") ? "left" : "right";

  // 1. Entkommen, wenn möglich
  if (hasHole(grid)) {
    const d = escapeDirection(grid, p.x, p.y, p.dir, opts.escapeSearchLimit);
    if (d !== null) return toTurn(d);
  }

  // 2. Ausweichen: freien Platz je Richtung bewerten
  const scored = OPTIONS.map((t): Option & { area: number } => {
    const dir = t ? turn(p.dir, t) : p.dir;
    const n = step(p.x, p.y, dir);
    return { turn: t, dir, area: reachableArea(grid, n.x, n.y, opts.areaLimit) };
  });
  const best = Math.max(...scored.map((o) => o.area));
  if (best === 0) return null; // verloren, egal wohin
  const good = scored.filter((o) => o.area >= best * 0.8 && o.area > 0);
  const straight = scored[0]!;

  // 3. ab und zu zufällig abbiegen
  if (rng() < opts.randomTurnChance) {
    const turns = good.filter((o) => o.turn !== null);
    if (turns.length > 0) return turns[Math.floor(rng() * turns.length)]!.turn;
  }

  if (good.includes(straight) && straightRun(grid, p.x, p.y, p.dir, opts.minStraightRun) >= opts.minStraightRun) return null;

  // Unter den guten Richtungen die mit der längsten freien Strecke, bei Gleichstand die größte Fläche
  good.sort(
    (a, b) =>
      straightRun(grid, p.x, p.y, b.dir, 64) - straightRun(grid, p.x, p.y, a.dir, 64) || b.area - a.area,
  );
  return good[0]!.turn;
}
