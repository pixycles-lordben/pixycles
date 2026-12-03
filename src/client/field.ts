import { particlePath } from "../game/explosion.js";
import { EMPTY, Grid, trailCell } from "../game/grid.js";
import { decodeCells, type RoundPlayer, type ServerMessage } from "../shared/protocol.js";

type RoundStartMsg = Extract<ServerMessage, { t: "roundStart" }>;
type TickMsg = Extract<ServerMessage, { t: "tick" }>;
type SnapshotMsg = Extract<ServerMessage, { t: "snapshot" }>;

/** Partikelgeschwindigkeit in Zellen pro Millisekunde (deutlich schneller als die Spieler). */
export const PARTICLE_SPEED = 0.15;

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
 * Was der Client vom Spielfeld weiß. Wird aus `roundStart` aufgebaut und mit jedem `tick`
 * fortgeschrieben. Der Server bleibt maßgeblich: gelöschte Zellen sind sofort aus `grid`
 * entfernt, werden aber noch so lange gezeichnet, bis ein Partikel sie erreicht hat.
 */
export class Field {
  readonly grid: Grid;
  readonly players: Map<string, PlayerView>;
  readonly startsAt: number;
  /** Zellindex -> {alter Zellwert, Zeitpunkt, ab dem die Zelle leer gezeichnet wird}. */
  readonly pendingClears = new Map<number, { value: number; at: number }>();
  particles: ActiveParticle[] = [];
  lastTick = 0;

  constructor(msg: RoundStartMsg, now: number) {
    this.grid = Grid.withBorder(msg.width, msg.height);
    this.players = new Map(
      msg.players.map((p: RoundPlayer) => [p.id, { id: p.id, name: p.name, slot: p.slot, x: p.x, y: p.y, alive: true }]),
    );
    for (const p of msg.players) this.grid.set(p.x, p.y, trailCell(p.slot));
    this.startsAt = now + msg.startsInMs;
  }

  /** Wiedereinstieg mitten in der Runde: kompletter Zustand vom Server. */
  static fromSnapshot(msg: SnapshotMsg, now: number): Field {
    const f = new Field({ ...msg, t: "roundStart" }, now);
    const cells = decodeCells(msg.cells);
    if (cells.length !== f.grid.cells.length) throw new Error("Snapshot passt nicht zur Feldgröße");
    f.grid.cells.set(cells);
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

    // Reihenfolge wie auf dem Server: erst bewegen, dann explodieren.
    for (const m of msg.moves) {
      const p = this.players.get(m.id);
      if (!p) continue;
      p.x = m.x;
      p.y = m.y;
      if (!this.grid.inBounds(m.x, m.y)) continue; // entkommen
      this.grid.set(m.x, m.y, trailCell(p.slot));
      this.pendingClears.delete(this.grid.index(m.x, m.y));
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
      // Wann erreicht welches Partikel welche Zelle?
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

  /** Zellwert, wie er zum Zeitpunkt `now` gezeichnet werden soll. */
  visibleCell(index: number, now: number): number {
    const pending = this.pendingClears.get(index);
    if (pending && pending.at > now) return pending.value;
    return this.grid.cells[index]!;
  }

  /** Aktuelle Position eines Partikels oder null, wenn es verschwunden ist. */
  particlePosition(p: ActiveParticle, now: number): { x: number; y: number } | null {
    const step = Math.floor((now - p.start) * PARTICLE_SPEED);
    if (step < 0 || p.path.length === 0) return null;
    if (step >= p.path.length) return null;
    return p.path[step]!;
  }

  /** Abgelaufene Effekte aufräumen. */
  prune(now: number): void {
    this.particles = this.particles.filter((p) => (now - p.start) * PARTICLE_SPEED < p.path.length);
    for (const [k, v] of this.pendingClears) if (v.at <= now) this.pendingClears.delete(k);
  }

  /** true, solange noch Explosionen animiert werden. */
  hasEffects(): boolean {
    return this.particles.length > 0 || this.pendingClears.size > 0;
  }
}
