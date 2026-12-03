import type { GameConfig } from "./config.js";
import { DEFAULT_CONFIG } from "./config.js";
import { Dir, step, turn, type Turn } from "./direction.js";
import { explode, type ExplosionResult } from "./explosion.js";
import { Grid, MAX_PLAYERS, trailCell } from "./grid.js";
import { InputBuffer } from "./input.js";
import { defaultRng, type Rng } from "./rng.js";
import { spawnPositions, type Spawn } from "./spawn.js";

export interface PlayerInfo {
  id: string;
  name: string;
}

/** Woran ein Spieler gestorben ist. */
export type DeathCause = "border" | "self" | "trail" | "headon";

export interface PlayerState {
  readonly id: string;
  readonly name: string;
  readonly slot: number;
  x: number;
  y: number;
  dir: Dir;
  alive: boolean;
  escaped: boolean;
  deathTick: number | null;
  deathCause: DeathCause | null;
  /** IDs der Spieler, die diesen Spieler getötet haben (bei Frontal-Crash ggf. mehrere). */
  killedBy: string[];
  /** IDs der Spieler, die dieser Spieler getötet hat. */
  kills: string[];
}

export interface MoveEvent {
  id: string;
  x: number;
  y: number;
  dir: Dir;
}

export interface DeathEvent {
  id: string;
  /** Position, an der der Spieler stand, als er aufprallte. */
  x: number;
  y: number;
  cause: DeathCause;
  killedBy: string[];
}

export interface PlayerExplosion extends ExplosionResult {
  id: string;
}

export type RoundEndReason = "survivor" | "escape" | "draw";

export interface RoundResult {
  reason: RoundEndReason;
  tick: number;
  /** Gewinner: der Überlebende oder der/die Entkommene(n). Leer bei Unentschieden. */
  winners: string[];
  players: PlayerOutcome[];
}

export interface PlayerOutcome {
  id: string;
  name: string;
  slot: number;
  /** Tick des Todes, null wenn bis Rundenende überlebt (oder entkommen). */
  deathTick: number | null;
  deathCause: DeathCause | null;
  escaped: boolean;
  kills: string[];
  killedBy: string[];
}

/** Alles, was in einem Tick passiert ist: Grundlage für das gebündelte Netzwerk-Paket. */
export interface TickEvents {
  tick: number;
  moves: MoveEvent[];
  deaths: DeathEvent[];
  explosions: PlayerExplosion[];
  escapes: string[];
  end: RoundResult | null;
}

export interface RoundOptions {
  players: PlayerInfo[];
  config?: GameConfig;
  rng?: Rng;
  /** Optionale feste Startpositionen (für Tests); sonst `spawnPositions`. */
  spawns?: Spawn[];
  /** Optional vorbereitetes Feld (für Tests); sonst leeres Feld mit Rand. */
  grid?: Grid;
}

/**
 * Eine Runde: reine Spiellogik ohne Netzwerk und ohne Zeitgeber.
 * Der Aufrufer (Server oder Test) ruft `tick()` in festem Takt auf.
 */
export class Round {
  readonly config: GameConfig;
  readonly grid: Grid;
  readonly players: PlayerState[];
  private readonly rng: Rng;
  private readonly inputs: Map<string, InputBuffer>;
  private currentTick = 0;
  private result: RoundResult | null = null;

  constructor(opts: RoundOptions) {
    this.config = opts.config ?? DEFAULT_CONFIG;
    this.rng = opts.rng ?? defaultRng;
    const n = opts.players.length;
    if (n < 1 || n > MAX_PLAYERS) throw new Error(`Spieleranzahl muss zwischen 1 und ${MAX_PLAYERS} liegen`);
    if (new Set(opts.players.map((p) => p.id)).size !== n) throw new Error("Spieler-IDs müssen eindeutig sein");

    this.grid = opts.grid ?? Grid.withBorder(this.config.width, this.config.height);
    const spawns = opts.spawns ?? spawnPositions(n, this.config);
    if (spawns.length !== n) throw new Error("Anzahl Startpositionen passt nicht zur Spieleranzahl");

    this.players = opts.players.map((p, slot) => {
      const s = spawns[slot]!;
      if (!this.grid.inBounds(s.x, s.y) || this.grid.isWall(s.x, s.y))
        throw new Error(`Startposition von ${p.id} liegt nicht auf einer freien Zelle`);
      this.grid.set(s.x, s.y, trailCell(slot));
      return {
        id: p.id,
        name: p.name,
        slot,
        x: s.x,
        y: s.y,
        dir: s.dir,
        alive: true,
        escaped: false,
        deathTick: null,
        deathCause: null,
        killedBy: [],
        kills: [],
      };
    });

    this.inputs = new Map(this.players.map((p) => [p.id, new InputBuffer(this.config.inputBufferSize)]));
  }

  get tickCount(): number {
    return this.currentTick;
  }

  get ended(): boolean {
    return this.result !== null;
  }

  get outcome(): RoundResult | null {
    return this.result;
  }

  player(id: string): PlayerState {
    const p = this.players.find((q) => q.id === id);
    if (!p) throw new Error(`Unbekannter Spieler ${id}`);
    return p;
  }

  /**
   * Nimmt einen Abbiege-Befehl entgegen. Er wird frühestens im nächsten Tick angewendet
   * (plus `inputDelayTicks`). Gibt false zurück, wenn er verworfen wurde.
   */
  queueInput(playerId: string, t: Turn, seq: number): boolean {
    const p = this.player(playerId);
    if (!p.alive || this.ended) return false;
    const applyAt = this.currentTick + 1 + this.config.inputDelayTicks;
    return this.inputs.get(playerId)!.push(t, seq, applyAt);
  }

  /** Nach einem Wiedereinstieg zählt der Client seine laufenden Nummern neu. */
  resetInputSequence(playerId: string): void {
    this.player(playerId);
    this.inputs.get(playerId)!.resetSequence();
  }

  /** Führt einen Tick aus. Alle Spieler bewegen sich gleichzeitig. */
  tick(): TickEvents {
    if (this.result) throw new Error("Runde ist bereits beendet");
    const tick = ++this.currentTick;
    const active = this.players.filter((p) => p.alive);

    // 1. Eingaben anwenden (höchstens ein Abbiegen pro Spieler und Tick).
    for (const p of active) {
      const t = this.inputs.get(p.id)!.take(tick);
      if (t) p.dir = turn(p.dir, t);
    }

    // 2. Zielzellen berechnen.
    const targets = new Map<PlayerState, { x: number; y: number }>();
    for (const p of active) targets.set(p, step(p.x, p.y, p.dir));

    const escapers: PlayerState[] = [];
    const deaths: DeathEvent[] = [];
    const dying = new Set<PlayerState>();

    const die = (p: PlayerState, cause: DeathCause, killedBy: string[]) => {
      dying.add(p);
      deaths.push({ id: p.id, x: p.x, y: p.y, cause, killedBy });
    };

    // Wie viele Spieler wollen in dieselbe (leere) Zelle?
    const byCell = new Map<number, PlayerState[]>();

    // 3. Entkommen und Wand-Kollisionen gegen den Stand vor diesem Tick.
    for (const p of active) {
      const { x, y } = targets.get(p)!;
      if (!this.grid.inBounds(x, y)) {
        escapers.push(p);
        continue;
      }
      if (this.grid.isWall(x, y)) {
        const owner = this.grid.trailOwner(x, y);
        if (owner === null) die(p, "border", []);
        else if (owner === p.slot) die(p, "self", []);
        else die(p, "trail", [this.players[owner]!.id]);
        continue;
      }
      const key = this.grid.index(x, y);
      const list = byCell.get(key);
      if (list) list.push(p);
      else byCell.set(key, [p]);
    }

    // 4. Frontale Kollision: mehrere Spieler fahren im selben Tick in dieselbe Zelle.
    for (const group of byCell.values()) {
      if (group.length < 2) continue;
      for (const p of group) {
        die(
          p,
          "headon",
          group.filter((q) => q !== p).map((q) => q.id),
        );
      }
    }

    // Kills und Tode eintragen.
    for (const d of deaths) {
      const p = this.player(d.id);
      p.alive = false;
      p.deathTick = tick;
      p.deathCause = d.cause;
      p.killedBy = d.killedBy;
      for (const killerId of d.killedBy) this.player(killerId).kills.push(p.id);
    }

    // 5. Überlebende bewegen sich und ziehen ihre Spur.
    const moves: MoveEvent[] = [];
    for (const p of active) {
      if (dying.has(p)) continue;
      const { x, y } = targets.get(p)!;
      p.x = x;
      p.y = y;
      if (escapers.includes(p)) {
        p.alive = false;
        p.escaped = true;
      } else {
        this.grid.set(x, y, trailCell(p.slot));
      }
      moves.push({ id: p.id, x, y, dir: p.dir });
    }

    // 6. Explosionen (in Slot-Reihenfolge, damit der Zufall reproduzierbar verbraucht wird).
    const explosions: PlayerExplosion[] = [];
    for (const p of active) {
      if (!dying.has(p)) continue;
      const ex = explode(this.grid, p.x, p.y, this.config.explosion, this.rng);
      explosions.push({ id: p.id, ...ex });
    }

    // 7. Rundenende prüfen.
    const stillRacing = this.players.filter((p) => p.alive);
    let end: RoundResult | null = null;
    if (escapers.length > 0) {
      end = this.finish("escape", escapers.map((p) => p.id));
    } else if (stillRacing.length === 0) {
      end = this.finish("draw", []);
    } else if (stillRacing.length === 1 && this.players.length > 1) {
      end = this.finish("survivor", [stillRacing[0]!.id]);
    }

    return {
      tick,
      moves,
      deaths,
      explosions,
      escapes: escapers.map((p) => p.id),
      end,
    };
  }

  private finish(reason: RoundEndReason, winners: string[]): RoundResult {
    this.result = {
      reason,
      tick: this.currentTick,
      winners,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        slot: p.slot,
        deathTick: p.deathTick,
        deathCause: p.deathCause,
        escaped: p.escaped,
        kills: [...p.kills],
        killedBy: [...p.killedBy],
      })),
    };
    for (const buf of this.inputs.values()) buf.clear();
    return this.result;
  }
}
