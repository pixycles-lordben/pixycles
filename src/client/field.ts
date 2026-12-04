import { particlePath } from "../game/explosion.js";
import { BORDER, EMPTY, Grid, trailCell } from "../game/grid.js";
import { decodeCells, type RoundPlayer, type ServerMessage } from "../shared/protocol.js";

type RoundStartMsg = Extract<ServerMessage, { t: "roundStart" }>;
type TickMsg = Extract<ServerMessage, { t: "tick" }>;
type SnapshotMsg = Extract<ServerMessage, { t: "snapshot" }>;

/**
 * Particle speed in cells per millisecond (clearly faster than the players).
 * After play testing slower than at first (0.15), so the particles can be seen flying apart:
 * the farthest particles (24 cells) fly for 0.6 s.
 */
export const PARTICLE_SPEED = 0.04;

/**
 * How many cells a particle has covered after `elapsed` ms. The small tolerance compensates for
 * rounding errors (2 / 0.105 * 0.105 gives 1.999…), so particle and delayed clearing
 * reach the same cell at the same time.
 */
function particleSteps(elapsed: number): number {
  return Math.floor(elapsed * PARTICLE_SPEED + 1e-9);
}

/** Links of a cell to its neighbors (bitmask), so lines can be drawn thinner than a cell. */
export const LINK_UP = 1;
export const LINK_RIGHT = 2;
export const LINK_DOWN = 4;
export const LINK_LEFT = 8;
/** Bit, opposite bit and offset per direction. */
export const LINK_DIRS = [
  { bit: LINK_UP, opposite: LINK_DOWN, dx: 0, dy: -1 },
  { bit: LINK_RIGHT, opposite: LINK_LEFT, dx: 1, dy: 0 },
  { bit: LINK_DOWN, opposite: LINK_UP, dx: 0, dy: 1 },
  { bit: LINK_LEFT, opposite: LINK_RIGHT, dx: -1, dy: 0 },
] as const;

export interface ActiveParticle {
  slot: number;
  start: number;
  path: { x: number; y: number }[];
}

export interface PlayerView {
  id: string;
  name: string;
  slot: number;
  x: number;
  y: number;
  alive: boolean;
}

/**
 * What the client knows about the field. Built from `roundStart` and updated with every `tick`.
 * The server stays authoritative: deleted cells are removed from `grid` right away
 * but are still drawn until a particle has reached them.
 */
export class Field {
  readonly grid: Grid;
  readonly players: Map<string, PlayerView>;
  readonly startsAt: number;
  /** Cell index -> {old cell value, time from which the cell is drawn empty}. */
  readonly pendingClears = new Map<number, { value: number; at: number }>();
  particles: ActiveParticle[] = [];
  lastTick = 0;
  /**
   * Per cell the directions in which it is linked to its neighbor: along the driven
   * path and around the border. Trails running side by side are therefore not linked.
   */
  readonly links: Uint8Array;

  constructor(msg: RoundStartMsg, now: number) {
    this.grid = Grid.withBorder(msg.width, msg.height);
    this.players = new Map(
      msg.players.map((p: RoundPlayer) => [p.id, { id: p.id, name: p.name, slot: p.slot, x: p.x, y: p.y, alive: true }]),
    );
    for (const p of msg.players) this.grid.set(p.x, p.y, trailCell(p.slot));
    this.startsAt = now + msg.startsInMs;
    this.links = new Uint8Array(this.grid.cells.length);
    this.linkEqualNeighbors((v) => v === BORDER);
  }

  /** Rejoin in the middle of a round: complete state from the server. */
  static fromSnapshot(msg: SnapshotMsg, now: number): Field {
    const f = new Field({ ...msg, t: "roundStart" }, now);
    const cells = decodeCells(msg.cells);
    if (cells.length !== f.grid.cells.length) throw new Error("Snapshot does not match the field size");
    f.grid.cells.set(cells);
    // The driven path is unknown: neighbors of the same color count as linked.
    f.links.fill(0);
    f.linkEqualNeighbors((v) => v !== EMPTY);
    for (const p of msg.players) f.players.get(p.id)!.alive = p.alive;
    f.lastTick = msg.tick;
    return f;
  }

  get width(): number {
    return this.grid.width;
  }

  get height(): number {
    return this.grid.height;
  }

  applyTick(msg: TickMsg, now: number): void {
    this.lastTick = msg.tick;

    // Same order as on the server: move first, then explode.
    for (const m of msg.moves) {
      const p = this.players.get(m.id);
      if (!p) continue;
      const fromX = p.x;
      const fromY = p.y;
      p.x = m.x;
      p.y = m.y;
      if (!this.grid.inBounds(m.x, m.y)) continue; // escaped
      this.grid.set(m.x, m.y, trailCell(p.slot));
      const index = this.grid.index(m.x, m.y);
      this.pendingClears.delete(index);
      this.unlink(index); // cell may have been occupied before (before an explosion)
      if (this.grid.inBounds(fromX, fromY) && Math.abs(m.x - fromX) + Math.abs(m.y - fromY) === 1)
        this.link(this.grid.index(fromX, fromY), index);
    }
    for (const d of msg.deaths) {
      const p = this.players.get(d.id);
      if (p) p.alive = false;
    }
    for (const id of msg.escapes) {
      const p = this.players.get(id);
      if (p) p.alive = false;
    }

    for (const ex of msg.explosions) {
      const slot = this.players.get(ex.id)?.slot ?? 0;
      // When does which particle reach which cell?
      const reach = new Map<number, number>();
      for (const part of ex.particles) {
        const path = particlePath(ex.originX, ex.originY, part.angle, part.range, this.width, this.height);
        this.particles.push({ slot, start: now, path });
        path.forEach((c, i) => {
          const key = this.grid.index(c.x, c.y);
          const at = now + (i + 1) / PARTICLE_SPEED;
          if (!reach.has(key) || reach.get(key)! > at) reach.set(key, at);
        });
      }
      for (let i = 0; i < ex.cleared.length; i += 2) {
        const x = ex.cleared[i]!;
        const y = ex.cleared[i + 1]!;
        const key = this.grid.index(x, y);
        const value = this.grid.get(x, y);
        this.grid.set(x, y, EMPTY);
        if (value === EMPTY) continue;
        const prev = this.pendingClears.get(key);
        const at = Math.min(reach.get(key) ?? now, prev?.at ?? Infinity);
        this.pendingClears.set(key, { value: prev?.value ?? value, at });
      }
    }
  }

  /** Links two adjacent cells. */
  private link(a: number, b: number): void {
    const w = this.width;
    for (const d of LINK_DIRS) {
      if (b - a !== d.dy * w + d.dx) continue;
      this.links[a]! |= d.bit;
      this.links[b]! |= d.opposite;
      return;
    }
  }

  /** Removes all links of a cell (including the opposite direction at the neighbor). */
  private unlink(index: number): void {
    const x = index % this.width;
    const y = Math.floor(index / this.width);
    for (const d of LINK_DIRS) {
      if (!(this.links[index]! & d.bit) || !this.grid.inBounds(x + d.dx, y + d.dy)) continue;
      this.links[this.grid.index(x + d.dx, y + d.dy)]! &= ~d.opposite;
    }
    this.links[index] = 0;
  }

  /** Links adjacent cells with the same value for which `which` holds. */
  private linkEqualNeighbors(which: (value: number) => boolean): void {
    const { width, height, cells } = this.grid;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = cells[y * width + x]!;
        if (!which(v)) continue;
        if (x + 1 < width && cells[y * width + x + 1] === v) this.link(y * width + x, y * width + x + 1);
        if (y + 1 < height && cells[(y + 1) * width + x] === v) this.link(y * width + x, (y + 1) * width + x);
      }
    }
  }

  /** Cell value as it is to be drawn at time `now`. */
  visibleCell(index: number, now: number): number {
    const pending = this.pendingClears.get(index);
    if (pending && pending.at > now) return pending.value;
    return this.grid.cells[index]!;
  }

  /** Current position of a particle, or null if it has vanished. */
  particlePosition(p: ActiveParticle, now: number): { x: number; y: number } | null {
    const step = particleSteps(now - p.start);
    if (step < 0 || p.path.length === 0) return null;
    if (step >= p.path.length) return null;
    return p.path[step]!;
  }

  /** Clean up expired effects. */
  prune(now: number): void {
    this.particles = this.particles.filter((p) => particleSteps(now - p.start) < p.path.length);
    for (const [k, v] of this.pendingClears) if (v.at <= now) this.pendingClears.delete(k);
  }

  /** true as long as explosions are still being animated. */
  hasEffects(): boolean {
    return this.particles.length > 0 || this.pendingClears.size > 0;
  }
}
