import { randomBytes, timingSafeEqual } from "node:crypto";
import { botTurn } from "../game/bot.js";
import type { Turn } from "../game/direction.js";
import { defaultRng, type Rng } from "../game/rng.js";
import { Round } from "../game/round.js";
import { accumulate, DEFAULT_SCORING, roundMessages, scoreRound, type ScoreRow, type ScoringRules } from "../game/scoring.js";
import {
  encodeCells,
  MAX_NAME_LENGTH,
  sanitizeName,
  type ErrorCode,
  type Phase,
  type ServerMessage,
} from "../shared/protocol.js";
import type { FullConfig } from "./config.js";

/** Eine Verbindung zu einem Client, unabhängig vom Transport (in Tests ein Fake). */
export interface Connection {
  send(msg: ServerMessage): void;
  /** Optional: Verbindung serverseitig schließen (z. B. wenn ein Rejoin sie ersetzt). */
  close?(): void;
  /** Optional: darf diese Verbindung gerade einen neuen Raum anlegen (Limit pro IP)? */
  canCreateRoom?(): boolean;
}

/** Fehler, der als `error`-Nachricht an den Client geht. */
export class GameError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Member {
  readonly id: string;
  name: string;
  /** null = Verbindung getrennt (Spieler fährt bis Rundenende geradeaus weiter) oder Bot. */
  conn: Connection | null;
  ready: boolean;
  readonly bot: boolean;
  /** Geheimnis für den Wiedereinstieg nach Verbindungsabbruch (bei Bots leer). */
  readonly token: string;
}

type RoundEndMsg = Extract<ServerMessage, { t: "roundEnd" }>;

const newToken = () => randomBytes(16).toString("hex");

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * Ein Raum: Lobby, Runden, Scorescreen. Kennt kein Netzwerk und keine Uhr;
 * der Aufrufer reicht die aktuelle Zeit (ms) herein und ruft `update` im Tick-Takt auf.
 *
 * Ablauf: lobby -> countdown -> playing -> score -> countdown -> ... (bzw. zurück zu lobby)
 */
export class Room {
  phase: Phase = "lobby";
  readonly members: Member[] = [];
  hostId = "";
  /** Spieler-IDs, die im laufenden Spiel mitfahren (Reihenfolge = Slot). */
  participants: string[] = [];
  round: Round | null = null;
  roundNo = 0;
  standings: ScoreRow[] = [];
  private lastRoundEnd: RoundEndMsg | null = null;
  private phaseEndsAt = 0;
  private nextId = 1;
  private botSeq = 0;
  /** Wird nach jeder beendeten Runde aufgerufen (Statistik). */
  onRoundEnd?: (players: number, humans: number) => void;

  constructor(
    readonly code: string,
    private readonly cfg: FullConfig,
    private readonly rng: Rng = defaultRng,
    private readonly scoring: ScoringRules = DEFAULT_SCORING,
  ) {}

  /** true, wenn kein Mensch mehr verbunden ist. */
  get isEmpty(): boolean {
    return this.members.every((m) => m.conn === null);
  }

  /** true, wenn noch (verbundene oder getrennte) Menschen im Raum sind, die zurückkommen könnten. */
  get hasHumans(): boolean {
    return this.members.some((m) => !m.bot);
  }

  member(id: string): Member | undefined {
    return this.members.find((m) => m.id === id);
  }

  join(conn: Connection, rawName: unknown): Member {
    const base = sanitizeName(rawName);
    if (!base) throw new GameError("bad_name", "Bitte einen Namen eingeben");
    if (this.phase !== "lobby") throw new GameError("game_running", "In diesem Raum läuft gerade ein Spiel");
    this.requireSpace();

    const m: Member = { id: `p${this.nextId++}`, name: this.uniqueName(base), conn, ready: false, bot: false, token: newToken() };
    this.members.push(m);
    if (!this.hostId) this.hostId = m.id;
    conn.send({ t: "welcome", code: this.code, you: m.id, token: m.token });
    this.broadcastRoom();
    return m;
  }

  /**
   * Wiedereinstieg mit ID und Token. Der Client bekommt den aktuellen Stand:
   * mitten in der Runde einen Snapshot des Feldes, im Scorescreen das letzte Rundenende.
   * Gibt die bisherige Verbindung zurück, falls der Spieler noch als verbunden galt.
   */
  rejoin(conn: Connection, id: string, token: string, now: number): { member: Member; replaced: Connection | null } {
    const m = this.member(id);
    if (!m || m.bot || !sameToken(m.token, token)) throw new GameError("rejoin_failed", "Wiedereinstieg nicht möglich");
    const replaced = m.conn;
    m.conn = conn;
    if (this.round && this.participants.includes(m.id)) this.round.resetInputSequence(m.id);
    if (!this.hostId || !this.member(this.hostId)?.conn) this.hostId = m.id;
    conn.send({ t: "welcome", code: this.code, you: m.id, token: m.token });
    this.broadcastRoom();

    if (this.round && (this.phase === "countdown" || this.phase === "playing")) {
      conn.send(this.snapshot(now));
    } else if (this.phase === "score" && this.lastRoundEnd) {
      conn.send({ ...this.lastRoundEnd, continueInMs: Math.max(0, this.phaseEndsAt - now) });
    }
    return { member: m, replaced };
  }

  /** Verlassen oder Verbindungsabbruch. Wer in einer Runde mitfährt, bleibt als getrennt im Raum. */
  leave(id: string): void {
    const m = this.member(id);
    if (!m || m.bot) return;
    m.conn = null;
    m.ready = false;
    if (this.phase === "lobby" || !this.participants.includes(id)) {
      this.members.splice(this.members.indexOf(m), 1);
    }
    if (this.hostId === id) this.hostId = this.members.find((q) => q.conn)?.id ?? "";
    this.broadcastRoom();
  }

  addBot(id: string): void {
    this.requireHost(id);
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "Bots nur in der Lobby hinzufügen");
    this.requireSpace();
    this.botSeq++;
    const name = this.uniqueName(`BOT${this.botSeq}`);
    this.members.push({ id: `p${this.nextId++}`, name, conn: null, ready: true, bot: true, token: "" });
    this.broadcastRoom();
  }

  removeBot(id: string): void {
    this.requireHost(id);
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "Bots nur in der Lobby entfernen");
    let last = -1;
    this.members.forEach((m, i) => m.bot && (last = i));
    if (last < 0) return;
    this.members.splice(last, 1);
    this.broadcastRoom();
  }

  setReady(id: string, ready: boolean): void {
    if (this.phase !== "lobby" && this.phase !== "score")
      throw new GameError("wrong_phase", "Bereit melden geht nur in der Lobby oder im Scorescreen");
    this.requireMember(id).ready = ready;
    this.broadcastRoom();
  }

  start(id: string, now: number): void {
    this.requireHost(id);
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "Das Spiel läuft bereits");
    const ready = this.members.filter((m) => m.ready && (m.conn || m.bot));
    if (ready.length < 2) throw new GameError("not_enough_ready", "Mindestens 2 Spieler müssen bereit sein");
    this.participants = ready.map((m) => m.id);
    this.standings = [];
    this.roundNo = 0;
    this.startRound(now);
  }

  input(id: string, t: Turn, seq: number): void {
    if (!this.round || (this.phase !== "countdown" && this.phase !== "playing")) return;
    if (!this.participants.includes(id)) return;
    this.round.queueInput(id, t, seq);
  }

  toLobby(id: string): void {
    this.requireHost(id);
    if (this.phase === "lobby") throw new GameError("wrong_phase", "Schon in der Lobby");
    this.goLobby();
  }

  /** Wird im Tick-Takt aufgerufen. */
  update(now: number): void {
    switch (this.phase) {
      case "countdown":
        if (now >= this.phaseEndsAt) {
          this.phase = "playing";
          this.broadcastRoom();
        }
        break;
      case "playing":
        this.steerBots();
        this.tickRound(now);
        break;
      case "score":
        // Ist gerade kein Mensch verbunden, wartet der Scorescreen auf einen Wiedereinstieg
        // (der Raum wird nach der Gnadenfrist ohnehin gelöscht).
        if (this.connectedHumans().length === 0) break;
        if (now >= this.phaseEndsAt || this.allParticipantsReady()) {
          if (this.canContinue()) this.startRound(now);
          else this.goLobby();
        }
        break;
      case "lobby":
        break;
    }
  }

  private steerBots(): void {
    const round = this.round!;
    for (const id of this.participants) {
      const m = this.member(id);
      if (!m?.bot || !round.player(id).alive) continue;
      const t = botTurn(round, id, this.rng);
      if (t) round.queueInput(id, t, round.tickCount);
    }
  }

  private tickRound(now: number): void {
    const round = this.round!;
    const ev = round.tick();
    this.broadcast({
      t: "tick",
      tick: ev.tick,
      moves: ev.moves,
      deaths: ev.deaths,
      explosions: ev.explosions,
      escapes: ev.escapes,
    });
    if (!ev.end) return;

    const scores = scoreRound(ev.end, this.scoring);
    this.onRoundEnd?.(this.participants.length, this.participants.filter((id) => !this.member(id)?.bot).length);
    this.standings = accumulate(this.standings, scores);
    this.phase = "score";
    this.phaseEndsAt = now + this.cfg.server.scoreTimeoutMs;
    for (const m of this.members) m.ready = m.bot;
    this.lastRoundEnd = {
      t: "roundEnd",
      round: this.roundNo,
      result: ev.end,
      messages: roundMessages(ev.end),
      scores,
      standings: this.standings,
      continueInMs: this.cfg.server.scoreTimeoutMs,
    };
    this.broadcast(this.lastRoundEnd);
    this.broadcastRoom();
  }

  private startRound(now: number): void {
    this.roundNo++;
    const players = this.participants.map((id) => {
      const m = this.member(id)!;
      return { id, name: m.name };
    });
    this.round = new Round({ players, config: this.cfg.game, rng: this.rng });
    this.phase = "countdown";
    this.phaseEndsAt = now + this.cfg.server.roundStartDelayMs;
    this.lastRoundEnd = null;
    for (const m of this.members) m.ready = m.bot;
    this.broadcast({
      t: "roundStart",
      round: this.roundNo,
      width: this.cfg.game.width,
      height: this.cfg.game.height,
      tickRate: this.cfg.game.tickRate,
      startsInMs: this.cfg.server.roundStartDelayMs,
      players: this.round.players.map((p) => ({ id: p.id, name: p.name, slot: p.slot, x: p.x, y: p.y, dir: p.dir })),
    });
    this.broadcastRoom();
  }

  private snapshot(now: number): ServerMessage {
    const round = this.round!;
    return {
      t: "snapshot",
      round: this.roundNo,
      width: round.grid.width,
      height: round.grid.height,
      tickRate: this.cfg.game.tickRate,
      tick: round.tickCount,
      startsInMs: this.phase === "countdown" ? Math.max(0, this.phaseEndsAt - now) : 0,
      players: round.players.map((p) => ({
        id: p.id,
        name: p.name,
        slot: p.slot,
        x: p.x,
        y: p.y,
        dir: p.dir,
        alive: p.alive,
      })),
      cells: encodeCells(round.grid.cells),
    };
  }

  private goLobby(): void {
    this.phase = "lobby";
    this.round = null;
    this.lastRoundEnd = null;
    this.participants = [];
    for (let i = this.members.length - 1; i >= 0; i--) {
      const m = this.members[i]!;
      if (!m.conn && !m.bot) this.members.splice(i, 1);
    }
    for (const m of this.members) m.ready = m.bot;
    if (!this.member(this.hostId)?.conn) this.hostId = this.members.find((m) => m.conn)?.id ?? "";
    this.broadcastRoom();
  }

  /** Weiter mit der nächsten Runde, solange mindestens ein Mensch verbunden ist und 2 mitfahren können. */
  private canContinue(): boolean {
    const active = this.participants.map((id) => this.member(id)!).filter((m) => m.conn || m.bot);
    return active.length >= 2 && active.some((m) => m.conn);
  }

  private connectedHumans(): Member[] {
    return this.participants.map((id) => this.member(id)!).filter((m) => m.conn);
  }

  /** Getrennte Spieler und Bots blockieren den Scorescreen nicht. */
  private allParticipantsReady(): boolean {
    const humans = this.connectedHumans();
    return humans.length > 0 && humans.every((m) => m.ready);
  }

  private requireSpace(): void {
    if (this.members.length >= this.cfg.server.maxPlayersPerRoom) throw new GameError("room_full", "Der Raum ist voll");
  }

  private requireMember(id: string): Member {
    const m = this.member(id);
    if (!m) throw new GameError("not_in_room", "Nicht in diesem Raum");
    return m;
  }

  private requireHost(id: string): void {
    this.requireMember(id);
    if (id !== this.hostId) throw new GameError("not_host", "Nur der Host darf das");
  }

  private uniqueName(base: string): string {
    const taken = new Set(this.members.map((m) => m.name.toUpperCase()));
    if (!taken.has(base.toUpperCase())) return base;
    for (let i = 2; ; i++) {
      const suffix = String(i);
      const candidate = base.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
      if (!taken.has(candidate.toUpperCase())) return candidate;
    }
  }

  broadcastRoom(): void {
    this.broadcast({
      t: "room",
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      members: this.members.map((m) => ({ id: m.id, name: m.name, ready: m.ready, connected: m.conn !== null, bot: m.bot })),
      participants: this.participants,
    });
  }

  private broadcast(msg: ServerMessage): void {
    for (const m of this.members) m.conn?.send(msg);
  }
}
