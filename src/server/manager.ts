import { defaultRng, type Rng } from "../game/rng.js";
import {
  normalizeRoomCode,
  parseClientMessage,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ClientMessage,
} from "../shared/protocol.js";
import type { FullConfig } from "./config.js";
import { Metrics, type LiveStats } from "./metrics.js";
import { GameError, Room, type Connection } from "./room.js";

interface Session {
  room: Room;
  playerId: string;
}

/** Manages all rooms and maps connections to their players. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly sessions = new Map<Connection, Session>();
  /** Since when no human has been connected in a room. */
  private readonly emptySince = new Map<string, number>();
  readonly metrics = new Metrics();

  constructor(
    private readonly cfg: FullConfig,
    private readonly now: () => number = () => performance.now(),
    private readonly rng: Rng = defaultRng,
  ) {}

  get roomCount(): number {
    return this.rooms.size;
  }

  room(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  /** Players waiting in the lobby of a public room (shown on the start screen). */
  waitingPublic(): number {
    let n = 0;
    for (const room of this.rooms.values()) {
      if (room.isPublic && room.phase === "lobby") n += room.members.filter((m) => !m.bot && m.conn).length;
    }
    return n;
  }

  /** Current state for the metrics. */
  liveStats(): LiveStats {
    let playersOnline = 0;
    let roomsPlaying = 0;
    for (const room of this.rooms.values()) {
      playersOnline += room.members.filter((m) => !m.bot && m.conn).length;
      if (room.phase !== "lobby") roomsPlaying++;
    }
    return { playersOnline, rooms: this.rooms.size, roomsPlaying };
  }

  session(conn: Connection): Session | undefined {
    return this.sessions.get(conn);
  }

  handleMessage(conn: Connection, raw: string): void {
    const msg = parseClientMessage(raw);
    if (!msg) {
      conn.send({ t: "error", code: "bad_message", message: "Invalid message" });
      return;
    }
    try {
      this.dispatch(conn, msg);
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      conn.send({ t: "error", code: e.code, message: e.message });
    }
  }

  handleClose(conn: Connection): void {
    this.leaveCurrent(conn);
  }

  /** Call at the tick rate. */
  update(now: number = this.now()): void {
    for (const [code, room] of this.rooms) {
      room.update(now);
      if (!room.isEmpty) {
        this.emptySince.delete(code);
        continue;
      }
      if (!room.hasHumans) {
        this.deleteRoom(code);
        continue;
      }
      const since = this.emptySince.get(code);
      if (since === undefined) this.emptySince.set(code, now);
      else if (now - since >= this.cfg.server.reconnectGraceMs) this.deleteRoom(code);
    }
  }

  private deleteRoom(code: string): void {
    this.rooms.delete(code);
    this.emptySince.delete(code);
  }

  private dispatch(conn: Connection, msg: ClientMessage): void {
    switch (msg.t) {
      case "create": {
        let code = this.newCode();
        if (msg.code !== undefined) {
          const wished = normalizeRoomCode(msg.code);
          if (!wished) throw new GameError("bad_code", `The room code needs ${ROOM_CODE_LENGTH} letters (no I or O)`);
          if (this.rooms.has(wished)) throw new GameError("room_exists", "This room already exists - use JOIN");
          code = wished;
        }
        this.createRoom(conn, msg.name, code, false);
        return;
      }
      case "quickJoin": {
        // The fullest public room that is still in the lobby; otherwise open a new one
        const current = this.sessions.get(conn)?.room;
        let best: Room | undefined;
        for (const room of this.rooms.values()) {
          if (!room.isPublic || room.phase !== "lobby" || room === current) continue;
          if (room.members.length >= this.cfg.server.maxPlayersPerRoom) continue;
          if (!best || room.members.length > best.members.length) best = room;
        }
        if (!best) {
          this.createRoom(conn, msg.name, this.newCode(), true);
          return;
        }
        this.leaveCurrent(conn);
        const m = best.join(conn, msg.name);
        this.sessions.set(conn, { room: best, playerId: m.id });
        this.metrics.joins++;
        return;
      }
      case "join": {
        const code = normalizeRoomCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        if (!room) throw new GameError("room_not_found", "Room not found");
        this.leaveCurrent(conn);
        const m = room.join(conn, msg.name);
        this.sessions.set(conn, { room, playerId: m.id });
        this.metrics.joins++;
        return;
      }
      case "rejoin": {
        const code = normalizeRoomCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        if (!room) throw new GameError("rejoin_failed", "The room no longer exists");
        const current = this.sessions.get(conn);
        if (current && (current.room !== room || current.playerId !== msg.id)) this.leaveCurrent(conn);
        const { member, replaced } = room.rejoin(conn, msg.id, msg.token, this.now());
        if (replaced && replaced !== conn) {
          this.sessions.delete(replaced);
          replaced.close?.();
        }
        this.sessions.set(conn, { room, playerId: member.id });
        this.emptySince.delete(room.code);
        return;
      }
      case "leave":
        this.leaveCurrent(conn);
        return;
    }

    const s = this.sessions.get(conn);
    if (!s) throw new GameError("not_in_room", "You are not in a room");
    switch (msg.t) {
      case "ready":
        s.room.setReady(s.playerId, msg.ready);
        return;
      case "start":
        s.room.start(s.playerId, this.now());
        return;
      case "turn":
        s.room.input(s.playerId, msg.turn, msg.seq);
        return;
      case "toLobby":
        s.room.toLobby(s.playerId);
        return;
      case "addBot":
        s.room.addBot(s.playerId);
        return;
      case "removeBot":
        s.room.removeBot(s.playerId);
        return;
      case "setSpeed":
        s.room.setSpeed(s.playerId, msg.speed);
        return;
      case "chat":
        s.room.chat(s.playerId, msg.text, this.now());
        return;
    }
  }

  private leaveCurrent(conn: Connection): void {
    const s = this.sessions.get(conn);
    if (!s) return;
    this.sessions.delete(conn);
    s.room.leave(s.playerId);
    // Without humans (including disconnected ones) nobody can come back: delete right away.
    // Otherwise update() decides after the grace period.
    if (!s.room.hasHumans) this.deleteRoom(s.room.code);
  }

  private createRoom(conn: Connection, name: string, code: string, isPublic: boolean): void {
    // Check before leaving, so a rejected attempt does not throw the player out of their room
    if (conn.canCreateRoom && !conn.canCreateRoom()) {
      this.metrics.limited.create++;
      throw new GameError("rate_limited", "Too many new rooms, please wait a moment");
    }
    this.leaveCurrent(conn);
    if (this.rooms.size >= this.cfg.server.maxRooms)
      throw new GameError("server_full", "The server is full, please try again later");
    const room = new Room(code, this.cfg, this.rng, undefined, isPublic);
    const m = room.join(conn, name); // throws on an invalid name before the room is registered
    room.onRoundEnd = (players, humans) => this.metrics.roundFinished(players, humans);
    this.rooms.set(room.code, room);
    this.sessions.set(conn, { room, playerId: m.id });
    this.metrics.roomsCreated++;
    this.metrics.joins++;
  }

  private newCode(): string {
    for (;;) {
      let code = "";
      for (let i = 0; i < ROOM_CODE_LENGTH; i++)
        code += ROOM_CODE_ALPHABET[Math.floor(this.rng() * ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }
}
