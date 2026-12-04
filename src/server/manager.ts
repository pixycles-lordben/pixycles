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

/** Verwaltet alle Räume und ordnet Verbindungen ihren Spielern zu. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly sessions = new Map<Connection, Session>();
  /** Seit wann in einem Raum kein Mensch mehr verbunden ist. */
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

  /** Aktueller Stand für die Statistik. */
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
      conn.send({ t: "error", code: "bad_message", message: "Ungültige Nachricht" });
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

  /** Im Tick-Takt aufrufen. */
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
        // Vor dem Verlassen prüfen, damit ein abgelehnter Versuch den Spieler nicht aus seinem Raum wirft
        if (conn.canCreateRoom && !conn.canCreateRoom()) {
          this.metrics.limited.create++;
          throw new GameError("rate_limited", "Zu viele neue Räume, bitte kurz warten");
        }
        this.leaveCurrent(conn);
        if (this.rooms.size >= this.cfg.server.maxRooms)
          throw new GameError("server_full", "Der Server ist voll, bitte später versuchen");
        const room = new Room(this.newCode(), this.cfg, this.rng);
        const m = room.join(conn, msg.name); // wirft bei ungültigem Namen, bevor der Raum registriert ist
        room.onRoundEnd = (players, humans) => this.metrics.roundFinished(players, humans);
        this.rooms.set(room.code, room);
        this.sessions.set(conn, { room, playerId: m.id });
        this.metrics.roomsCreated++;
        this.metrics.joins++;
        return;
      }
      case "join": {
        const code = normalizeRoomCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        if (!room) throw new GameError("room_not_found", "Raum nicht gefunden");
        this.leaveCurrent(conn);
        const m = room.join(conn, msg.name);
        this.sessions.set(conn, { room, playerId: m.id });
        this.metrics.joins++;
        return;
      }
      case "rejoin": {
        const code = normalizeRoomCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        if (!room) throw new GameError("rejoin_failed", "Raum gibt es nicht mehr");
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
    if (!s) throw new GameError("not_in_room", "Du bist in keinem Raum");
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
    }
  }

  private leaveCurrent(conn: Connection): void {
    const s = this.sessions.get(conn);
    if (!s) return;
    this.sessions.delete(conn);
    s.room.leave(s.playerId);
    // Ohne Menschen (auch getrennte) kann niemand zurückkommen: sofort weg.
    // Sonst entscheidet update() nach der Gnadenfrist.
    if (!s.room.hasHumans) this.deleteRoom(s.room.code);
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
