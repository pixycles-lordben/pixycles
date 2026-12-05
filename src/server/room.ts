import { randomBytes, timingSafeEqual } from "node:crypto";
import { botTurn } from "../game/bot.js";
import type { Turn } from "../game/direction.js";
import { defaultRng, type Rng } from "../game/rng.js";
import { Round } from "../game/round.js";
import { accumulate, DEFAULT_SCORING, roundMessages, scoreRound, type ScoreRow, type ScoringRules } from "../game/scoring.js";
import {
  DEFAULT_SPEED,
  encodeCells,
  MAX_NAME_LENGTH,
  sanitizeChat,
  sanitizeName,
  SPEED_FACTORS,
  type ErrorCode,
  type Phase,
  type ServerMessage,
  type Speed,
} from "../shared/protocol.js";
import type { FullConfig } from "./config.js";
import { TokenBucket } from "./limits.js";

/** A connection to a client, independent of the transport (a fake in tests). */
export interface Connection {
  send(msg: ServerMessage): void;
  /** Optional: close the connection on the server side (e.g. when a rejoin replaces it). */
  close?(): void;
  /** Optional: may this connection create a new room right now (limit per IP)? */
  canCreateRoom?(): boolean;
}

/** Error that is sent to the client as an `error` message. */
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
  /** null = disconnected (the player keeps driving straight until the end of the round) or bot. */
  conn: Connection | null;
  ready: boolean;
  readonly bot: boolean;
  /** Secret for rejoining after a dropped connection (empty for bots). */
  readonly token: string;
}

type RoundEndMsg = Extract<ServerMessage, { t: "roundEnd" }>;

const newToken = () => randomBytes(16).toString("hex");

/** Late ticks are caught up, but at most this many per `update`. */
const MAX_CATCH_UP_TICKS = 10;
/** Chat: on average 1 message per second per player, short bursts of 3. */
const CHAT_PER_SECOND = 1;
const CHAT_BURST = 3;

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * A room: lobby, rounds, score screen. Knows no network and no clock;
 * the caller passes in the current time (ms) and calls `update` often (at least at the tick rate);
 * the room ticks a running round at its own rate, which depends on the chosen speed.
 *
 * Flow: lobby -> countdown -> playing -> score -> countdown -> ... (or back to lobby)
 */
export class Room {
  phase: Phase = "lobby";
  readonly members: Member[] = [];
  hostId = "";
  /** Player IDs taking part in the running game (order = slot). */
  participants: string[] = [];
  round: Round | null = null;
  roundNo = 0;
  standings: ScoreRow[] = [];
  private lastRoundEnd: RoundEndMsg | null = null;
  private phaseEndsAt = 0;
  /** Game speed, set by the host in the lobby. */
  speed: Speed = DEFAULT_SPEED;
  /** Time of the next round tick while playing. */
  private nextTickAt = 0;
  /** Chat rate limit per player. */
  private readonly chatLimits = new Map<string, TokenBucket>();
  private nextId = 1;
  private botSeq = 0;
  /** Called after every finished round (metrics). */
  onRoundEnd?: (players: number, humans: number) => void;

  constructor(
    readonly code: string,
    private readonly cfg: FullConfig,
    private readonly rng: Rng = defaultRng,
    private readonly scoring: ScoringRules = DEFAULT_SCORING,
    /** Public room: open for strangers, no host, starts by itself, limited number of rounds. */
    readonly isPublic = false,
  ) {}

  /** Public room in the lobby: time of the automatic start (0 = not starting). */
  private autoStartAt = 0;
  /** Last time passed to `update` (for the remaining time in room messages). */
  private lastNow = 0;

  /** Rounds per game; null = unlimited (private rooms). */
  get roundLimit(): number | null {
    return this.isPublic ? this.cfg.server.publicRounds : null;
  }

  /** true if no human is connected any more. */
  get isEmpty(): boolean {
    return this.members.every((m) => m.conn === null);
  }

  /** true if there are still (connected or disconnected) humans in the room who could come back. */
  get hasHumans(): boolean {
    return this.members.some((m) => !m.bot);
  }

  member(id: string): Member | undefined {
    return this.members.find((m) => m.id === id);
  }

  join(conn: Connection, rawName: unknown): Member {
    const base = sanitizeName(rawName);
    if (!base) throw new GameError("bad_name", "Please enter a name");
    if (this.phase !== "lobby") throw new GameError("game_running", "A game is running in this room");
    this.requireSpace();

    const m: Member = { id: `p${this.nextId++}`, name: this.uniqueName(base), conn, ready: false, bot: false, token: newToken() };
    this.members.push(m);
    if (!this.hostId) this.hostId = m.id;
    conn.send({ t: "welcome", code: this.code, you: m.id, token: m.token });
    this.broadcastRoom();
    return m;
  }

  /**
   * Rejoin with ID and token. The client gets the current state:
   * in the middle of a round a snapshot of the field, on the score screen the last end of round.
   * Returns the previous connection if the player was still considered connected.
   */
  rejoin(conn: Connection, id: string, token: string, now: number): { member: Member; replaced: Connection | null } {
    const m = this.member(id);
    if (!m || m.bot || !sameToken(m.token, token)) throw new GameError("rejoin_failed", "Rejoining is not possible");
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

  /** Leaving or a dropped connection. Whoever takes part in a round stays in the room as disconnected. */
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
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "Bots can only be added in the lobby");
    this.requireSpace();
    this.botSeq++;
    const name = this.uniqueName(`BOT${this.botSeq}`);
    this.members.push({ id: `p${this.nextId++}`, name, conn: null, ready: true, bot: true, token: "" });
    this.broadcastRoom();
  }

  removeBot(id: string): void {
    this.requireHost(id);
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "Bots can only be removed in the lobby");
    let last = -1;
    this.members.forEach((m, i) => m.bot && (last = i));
    if (last < 0) return;
    this.members.splice(last, 1);
    this.broadcastRoom();
  }

  setSpeed(id: string, speed: Speed): void {
    this.requireHost(id);
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "The speed can only be changed in the lobby");
    this.speed = speed;
    this.broadcastRoom();
  }

  /** Round ticks per second at the chosen speed (1 cell per tick). */
  get tickRate(): number {
    return this.cfg.game.tickRate * SPEED_FACTORS[this.speed];
  }

  /** Relays a chat message to everybody in the room; nothing is stored. Only between rounds. */
  chat(id: string, raw: unknown, now: number): void {
    const m = this.requireMember(id);
    if (this.phase !== "lobby" && this.phase !== "score")
      throw new GameError("wrong_phase", "Chat is only open between rounds");
    const text = sanitizeChat(raw);
    if (!text) return;
    let limit = this.chatLimits.get(id);
    if (!limit) this.chatLimits.set(id, (limit = new TokenBucket(CHAT_PER_SECOND, CHAT_BURST, now)));
    if (!limit.take(now)) throw new GameError("chat_too_fast", "Not so fast");
    this.broadcast({ t: "chat", from: m.id, name: m.name, text });
  }

  setReady(id: string, ready: boolean): void {
    if (this.phase !== "lobby" && this.phase !== "score")
      throw new GameError("wrong_phase", "You can only get ready in the lobby or on the score screen");
    this.requireMember(id).ready = ready;
    this.broadcastRoom();
  }

  start(id: string, now: number): void {
    this.requireHost(id);
    this.startGame(now);
  }

  private startGame(now: number): void {
    if (this.phase !== "lobby") throw new GameError("wrong_phase", "The game is already running");
    this.autoStartAt = 0;
    const ready = this.members.filter((m) => m.ready && (m.conn || m.bot));
    if (ready.length < 2) throw new GameError("not_enough_ready", "At least 2 players must be ready");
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
    if (this.phase === "lobby") throw new GameError("wrong_phase", "Already in the lobby");
    this.goLobby();
  }

  /** Called often (at least at the tick rate); ticks a running round at the room's own rate. */
  update(now: number): void {
    this.lastNow = now;
    switch (this.phase) {
      case "countdown":
        if (now >= this.phaseEndsAt) {
          this.phase = "playing";
          this.nextTickAt = now + 1000 / this.tickRate;
          this.broadcastRoom();
        }
        break;
      case "playing": {
        const stepMs = 1000 / this.tickRate;
        for (let n = 0; this.phase === "playing" && now >= this.nextTickAt && n < MAX_CATCH_UP_TICKS; n++) {
          this.steerBots();
          this.tickRound(this.nextTickAt);
          this.nextTickAt += stepMs;
        }
        // After a long stall the round goes on from now instead of racing to catch up
        if (now - this.nextTickAt > 1000) this.nextTickAt = now;
        break;
      }
      case "score":
        // If no human is connected right now, the score screen waits for a rejoin
        // (the room is deleted after the grace period anyway).
        if (this.connectedHumans().length === 0) break;
        if (now >= this.phaseEndsAt || this.allParticipantsReady()) {
          const limitReached = this.roundLimit !== null && this.roundNo >= this.roundLimit;
          if (this.canContinue() && !limitReached) this.startRound(now);
          else this.goLobby();
        }
        break;
      case "lobby":
        if (this.isPublic) this.updateAutoStart(now);
        break;
    }
  }

  /** Public rooms start by themselves a while after at least 2 connected players are ready. */
  private updateAutoStart(now: number): void {
    const ready = this.members.filter((m) => m.ready && m.conn).length >= 2;
    if (!ready) {
      if (this.autoStartAt) {
        this.autoStartAt = 0;
        this.broadcastRoom();
      }
      return;
    }
    if (!this.autoStartAt) {
      this.autoStartAt = now + this.cfg.server.publicAutoStartMs;
      this.broadcastRoom();
    } else if (now >= this.autoStartAt) {
      this.startGame(now);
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
      tickRate: this.tickRate,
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
      tickRate: this.tickRate,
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

  /** Continue with the next round as long as at least one human is connected and 2 can take part. */
  private canContinue(): boolean {
    const active = this.participants.map((id) => this.member(id)!).filter((m) => m.conn || m.bot);
    return active.length >= 2 && active.some((m) => m.conn);
  }

  private connectedHumans(): Member[] {
    return this.participants.map((id) => this.member(id)!).filter((m) => m.conn);
  }

  /** Disconnected players and bots do not block the score screen. */
  private allParticipantsReady(): boolean {
    const humans = this.connectedHumans();
    return humans.length > 0 && humans.every((m) => m.ready);
  }

  private requireSpace(): void {
    if (this.members.length >= this.cfg.server.maxPlayersPerRoom) throw new GameError("room_full", "The room is full");
  }

  private requireMember(id: string): Member {
    const m = this.member(id);
    if (!m) throw new GameError("not_in_room", "Not in this room");
    return m;
  }

  private requireHost(id: string): void {
    this.requireMember(id);
    if (this.isPublic) throw new GameError("not_host", "Public rooms have no host");
    if (id !== this.hostId) throw new GameError("not_host", "Only the host can do that");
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
      hostId: this.isPublic ? "" : this.hostId,
      speed: this.speed,
      public: this.isPublic,
      roundLimit: this.roundLimit,
      autoStartInMs: this.phase === "lobby" && this.autoStartAt ? Math.max(0, this.autoStartAt - this.lastNow) : null,
      members: this.members.map((m) => ({ id: m.id, name: m.name, ready: m.ready, connected: m.conn !== null, bot: m.bot })),
      participants: this.participants,
    });
  }

  private broadcast(msg: ServerMessage): void {
    for (const m of this.members) m.conn?.send(msg);
  }
}
