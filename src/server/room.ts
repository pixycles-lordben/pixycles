import type { Turn } from "../game/direction.js";
import { defaultRng, type Rng } from "../game/rng.js";
import { Round } from "../game/round.js";
import { accumulate, DEFAULT_SCORING, roundMessages, scoreRound, type ScoreRow, type ScoringRules } from "../game/scoring.js";
import { MAX_NAME_LENGTH, sanitizeName, type ErrorCode, type Phase, type ServerMessage } from "../shared/protocol.js";
import type { FullConfig } from "./config.js";

/** Eine Verbindung zu einem Client, unabhängig vom Transport (in Tests ein Fake). */
export interface Connection {
  send(msg: ServerMessage): void;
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
  /** null = Verbindung getrennt (Spieler fährt bis Rundenende geradeaus weiter). */
  conn: Connection | null;
  ready: boolean;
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
  private phaseEndsAt = 0;
  private nextId = 1;

  constructor(
    readonly code: string,
    private readonly cfg: FullConfig,
    private readonly rng: Rng = defaultRng,
    private readonly scoring: ScoringRules = DEFAULT_SCORING,
  ) {}

  /** true, wenn niemand mehr verbunden ist: dann kann der Raum weg. */
  get isEmpty(): boolean {
    return this.members.every((m) => m.conn === null);
  }

  member(id: string): Member | undefined {
    return this.members.find((m) => m.id === id);
  }

  join(conn: Connection, rawName: unknown): Member {
    const base = sanitizeName(rawName);
    if (!base) throw new GameError("bad_name", "Bitte einen Namen eingeben");
    if (this.phase !== "lobby") throw new GameError("game_running", "In diesem Raum läuft gerade ein Spiel");
    if (this.members.length >= this.cfg.server.maxPlayersPerRoom) throw new GameError("room_full", "Der Raum ist voll");

    const m: Member = { id: `p${this.nextId++}`, name: this.uniqueName(base), conn, ready: false };
    this.members.push(m);
    if (!this.hostId) this.hostId = m.id;
    conn.send({ t: "welcome", code: this.code, you: m.id });
    this.broadcastRoom();
    return m;
  }

  /** Verlassen oder Verbindungsabbruch. Wer in einer Runde mitfährt, bleibt als getrennt im Raum. */
  leave(id: string): void {
    const m = this.member(id);
    if (!m) return;
    m.conn = null;
    m.ready = false;
    if (this.phase === "lobby" || !this.participants.includes(id)) {
      this.members.splice(this.members.indexOf(m), 1);
    }
    if (this.hostId === id) this.hostId = this.members.find((q) => q.conn)?.id ?? "";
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
    const ready = this.members.filter((m) => m.ready && m.conn);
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
        this.tickRound(now);
        break;
      case "score":
        if (now >= this.phaseEndsAt || this.allParticipantsReady()) {
          if (this.connectedParticipants().length < 2) this.goLobby();
          else this.startRound(now);
        }
        break;
      case "lobby":
        break;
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
    this.standings = accumulate(this.standings, scores);
    this.phase = "score";
    this.phaseEndsAt = now + this.cfg.server.scoreTimeoutMs;
    for (const m of this.members) m.ready = false;
    this.broadcast({
      t: "roundEnd",
      round: this.roundNo,
      result: ev.end,
      messages: roundMessages(ev.end),
      scores,
      standings: this.standings,
      continueInMs: this.cfg.server.scoreTimeoutMs,
    });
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
    for (const m of this.members) m.ready = false;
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

  private goLobby(): void {
    this.phase = "lobby";
    this.round = null;
    this.participants = [];
    for (let i = this.members.length - 1; i >= 0; i--) if (!this.members[i]!.conn) this.members.splice(i, 1);
    for (const m of this.members) m.ready = false;
    if (!this.member(this.hostId)) this.hostId = this.members[0]?.id ?? "";
    this.broadcastRoom();
  }

  private connectedParticipants(): Member[] {
    return this.participants.map((id) => this.member(id)!).filter((m) => m.conn);
  }

  /** Getrennte Spieler blockieren den Scorescreen nicht. */
  private allParticipantsReady(): boolean {
    const connected = this.connectedParticipants();
    return connected.length > 0 && connected.every((m) => m.ready);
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
      members: this.members.map((m) => ({ id: m.id, name: m.name, ready: m.ready, connected: m.conn !== null })),
      participants: this.participants,
    });
  }

  private broadcast(msg: ServerMessage): void {
    for (const m of this.members) m.conn?.send(msg);
  }
}
