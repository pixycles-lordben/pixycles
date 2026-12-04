import { particlePath } from "../game/explosion.js";
import { BORDER, EMPTY, Grid, trailCell } from "../game/grid.js";
import { decodeCells, type RoundPlayer, type ServerMessage } from "../shared/protocol.js";

type RoundStartMsg = Extract<ServerMessage, { t: "roundStart" }>;
type TickMsg = Extract<ServerMessage, { t: "tick" }>;
type SnapshotMsg = Extract<ServerMessage, { t: "snapshot" }>;

/**
 * Partikelgeschwindigkeit in Zellen pro Millisekunde (deutlich schneller als die Spieler).
 * Nach Spieltest langsamer als anfangs (0,15), damit das Auseinanderfliegen sichtbar ist:
 * die weitesten Partikel (24 Zellen) fliegen 0,6 s.
 */
export const PARTICLE_SPEED = 0.04;

/**
 * Wie viele Zellen ein Partikel nach `elapsed` ms zurückgelegt hat. Die kleine Toleranz gleicht
 * Rundungsfehler aus (2 / 0.105 * 0.105 ergibt 1.999…), damit Partikel und verzögertes Löschen
 * dieselbe Zelle zum selben Zeitpunkt erreichen.
 */
function particleSteps(elapsed: number): number {
  return Math.floor(elapsed * PARTICLE_SPEED + 1e-9);
}

/** Verbindungen einer Zelle zu ihren Nachbarn (Bitmaske), damit Linien dünner als eine Zelle gezeichnet werden können. */
export const LINK_UP = 1;
export const LINK_RIGHT = 2;
export const LINK_DOWN = 4;
export const LINK_LEFT = 8;
/** Bit, Gegenbit und Versatz je Richtung. */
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
  /**
   * Je Zelle die Richtungen, in denen sie mit dem Nachbarn verbunden ist: entlang des gefahrenen
   * Weges und rund um den Rand. Nebeneinander verlaufende Spuren sind so nicht verbunden.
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

  /** Wiedereinstieg mitten in der Runde: kompletter Zustand vom Server. */
  static fromSnapshot(msg: SnapshotMsg, now: number): Field {
    const f = new Field({ ...msg, t: "roundStart" }, now);
    const cells = decodeCells(msg.cells);
    if (cells.length !== f.grid.cells.length) throw new Error("Snapshot passt nicht zur Feldgröße");
    f.grid.cells.set(cells);
    // Der gefahrene Weg ist nicht bekannt: gleichfarbige Nachbarn gelten als verbunden.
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

    // Reihenfolge wie auf dem Server: erst bewegen, dann explodieren.
    for (const m of msg.moves) {
      const p = this.players.get(m.id);
      if (!p) continue;
      const fromX = p.x;
      const fromY = p.y;
      p.x = m.x;
      p.y = m.y;
      if (!this.grid.inBounds(m.x, m.y)) continue; // entkommen
      this.grid.set(m.x, m.y, trailCell(p.slot));
      const index = this.grid.index(m.x, m.y);
      this.pendingClears.delete(index);
      this.unlink(index); // Zelle war evtl. schon einmal belegt (vor einer Explosion)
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

  /** Verbindet zwei benachbarte Zellen. */
  private link(a: number, b: number): void {
    const w = this.width;
    for (const d of LINK_DIRS) {
      if (b - a !== d.dy * w + d.dx) continue;
      this.links[a]! |= d.bit;
      this.links[b]! |= d.opposite;
      return;
    }
  }

  /** Löst alle Verbindungen einer Zelle (auch die Gegenrichtung beim Nachbarn). */
  private unlink(index: number): void {
    const x = index % this.width;
    const y = Math.floor(index / this.width);
    for (const d of LINK_DIRS) {
      if (!(this.links[index]! & d.bit) || !this.grid.inBounds(x + d.dx, y + d.dy)) continue;
      this.links[this.grid.index(x + d.dx, y + d.dy)]! &= ~d.opposite;
    }
    this.links[index] = 0;
  }

  /** Verbindet benachbarte Zellen mit gleichem Wert, für die `which` gilt. */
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

  /** Zellwert, wie er zum Zeitpunkt `now` gezeichnet werden soll. */
  visibleCell(index: number, now: number): number {
    const pending = this.pendingClears.get(index);
    if (pending && pending.at > now) return pending.value;
    return this.grid.cells[index]!;
  }

  /** Aktuelle Position eines Partikels oder null, wenn es verschwunden ist. */
  particlePosition(p: ActiveParticle, now: number): { x: number; y: number } | null {
    const step = particleSteps(now - p.start);
    if (step < 0 || p.path.length === 0) return null;
    if (step >= p.path.length) return null;
    return p.path[step]!;
  }

  /** Abgelaufene Effekte aufräumen. */
  prune(now: number): void {
    this.particles = this.particles.filter((p) => particleSteps(now - p.start) < p.path.length);
    for (const [k, v] of this.pendingClears) if (v.at <= now) this.pendingClears.delete(k);
  }

  /** true, solange noch Explosionen animiert werden. */
  hasEffects(): boolean {
    return this.particles.length > 0 || this.pendingClears.size > 0;
  }
}
