/**
 * Messages between client and server (JSON over WebSocket).
 * Shared by server and client.
 */
import type { Dir, Turn } from "../game/direction.js";
import type { DeathEvent, MoveEvent, PlayerExplosion, RoundResult } from "../game/round.js";
import type { ScoreRow } from "../game/scoring.js";

/** 8 characters, so the score screen fits into 40 columns (C64 text screen). */
export const MAX_NAME_LENGTH = 8;
export const ROOM_CODE_LENGTH = 4;
/** Maximum length of a chat message. */
export const MAX_CHAT_LENGTH = 60;
/** WebSocket close code when a new connection takes over the same session. */
export const CLOSE_REPLACED = 4000;
/** WebSocket close code for too many connections or messages (policy violation). */
export const CLOSE_RATE_LIMIT = 1008;
/** Without easily confused characters (I, O). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export type Phase = "lobby" | "countdown" | "playing" | "score";

/** Game speed of a room, chosen by the host in the lobby. */
export type Speed = "slow" | "normal" | "fast";
export const SPEEDS: readonly Speed[] = ["slow", "normal", "fast"];
/** Factor on the configured tick rate (normal = today's speed, slow 30 % slower, fast 20 % faster). */
export const SPEED_FACTORS: Record<Speed, number> = { slow: 0.7, normal: 1, fast: 1.2 };
export const DEFAULT_SPEED: Speed = "normal";

// ---------- Client -> Server ----------

export type ClientMessage =
  /** New private room; `code` is the room code wished for (otherwise a random one). */
  | { t: "create"; name: string; code?: string }
  /** Public room with strangers: joins an open public room in the lobby, or opens a new one. */
  | { t: "quickJoin"; name: string }
  | { t: "join"; code: string; name: string }
  /** In the lobby: ready to play. On the score screen: ready for the next round. */
  | { t: "ready"; ready: boolean }
  /** Host only: start the game (at least 2 players ready). */
  | { t: "start" }
  /** Turn; seq is a sequence number strictly increasing per connection. */
  | { t: "turn"; turn: Turn; seq: number }
  /** Host only: back to the lobby (aborts a running game). */
  | { t: "toLobby" }
  /** Host only, lobby only: put a bot on a free slot / remove the last bot. */
  | { t: "addBot" }
  | { t: "removeBot" }
  /** Host only, lobby only: game speed for the next game. */
  | { t: "setSpeed"; speed: Speed }
  /** Chat message to everybody in the room; only in the lobby and on the score screen. */
  | { t: "chat"; text: string }
  /** After a dropped connection: back into the room with the ID and token from `welcome`. */
  | { t: "rejoin"; code: string; id: string; token: string }
  | { t: "leave" };

// ---------- Server -> Client ----------

export interface RoomMember {
  id: string;
  name: string;
  ready: boolean;
  connected: boolean;
  bot: boolean;
}

export interface RoundPlayer {
  id: string;
  name: string;
  slot: number;
  x: number;
  y: number;
  dir: Dir;
}

export type ErrorCode =
  | "bad_message"
  | "bad_name"
  | "room_not_found"
  | "room_exists"
  | "bad_code"
  | "room_full"
  | "game_running"
  | "not_in_room"
  | "not_host"
  | "not_enough_ready"
  | "wrong_phase"
  | "server_full"
  | "rejoin_failed"
  | "rate_limited"
  | "chat_too_fast";

export type ServerMessage =
  /**
   * Reply to create/join/rejoin: room code, own player ID and a secret token
   * the client can use to rejoin after a dropped connection.
   */
  | { t: "welcome"; code: string; you: string; token: string }
  /** Room state; sent to everybody in the room on every change. */
  | {
      t: "room";
      code: string;
      phase: Phase;
      /** Empty in public rooms: they have no host. */
      hostId: string;
      speed: Speed;
      /** Public room: open for strangers, starts by itself, limited number of rounds. */
      public: boolean;
      /** Rounds per game (public rooms), null = unlimited. */
      roundLimit: number | null;
      /** Public room in the lobby: time until the automatic start, null = not (yet) starting. */
      autoStartInMs: number | null;
      members: RoomMember[];
      participants: string[];
    }
  /** New round: field size, start positions and time until the start. */
  | {
      t: "roundStart";
      round: number;
      width: number;
      height: number;
      tickRate: number;
      startsInMs: number;
      players: RoundPlayer[];
    }
  /** Complete round state for a client rejoining in the middle of a round. */
  | {
      t: "snapshot";
      round: number;
      width: number;
      height: number;
      tickRate: number;
      tick: number;
      /** Remaining countdown time (0 if the round is already running). */
      startsInMs: number;
      players: (RoundPlayer & { alive: boolean })[];
      /** Cells of the field, see encodeCells. */
      cells: string;
    }
  /** Batched events of one server tick. */
  | {
      t: "tick";
      tick: number;
      moves: MoveEvent[];
      deaths: DeathEvent[];
      explosions: PlayerExplosion[];
      escapes: string[];
    }
  /** End of round with the points of this round and the overall standings. */
  | {
      t: "roundEnd";
      round: number;
      result: RoundResult;
      messages: string[];
      scores: ScoreRow[];
      standings: ScoreRow[];
      continueInMs: number;
    }
  /**
   * Chat message, relayed to everybody in the room (including the sender).
   * Not stored on the server; the name is sent along, so it can be shown after the sender left.
   */
  | { t: "chat"; from: string; name: string; text: string }
  | { t: "error"; code: ErrorCode; message: string };

// ---------- Field encoding ----------

/** Cells (1 byte per cell) as base64 – works in Node and in the browser. */
export function encodeCells(cells: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < cells.length; i += 0x8000) bin += String.fromCharCode(...cells.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeCells(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- Validation ----------

/** Cleans up a player name: removes control characters, collapses whitespace, limits the length. */
export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw
    .replace(/[\p{C}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return name.length > 0 ? name : null;
}

/**
 * Cleans up a chat message: one line, uppercase like the rest of the game, only characters
 * the pixel font has (printable ASCII and German umlauts), limited length.
 */
export function sanitizeChat(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .replace(/\s+/g, " ")
    .toUpperCase()
    .replace(/[^\x20-\x7EÄÖÜ]/g, "")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, MAX_CHAT_LENGTH)
    .trim();
  return text.length > 0 ? text : null;
}

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** Checks an incoming message. Returns null if it is invalid. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case "create":
      if (typeof o.name !== "string") return null;
      if (o.code === undefined) return { t: "create", name: o.name };
      return typeof o.code === "string" ? { t: "create", name: o.name, code: o.code } : null;
    case "quickJoin":
      return typeof o.name === "string" ? { t: "quickJoin", name: o.name } : null;
    case "join":
      return typeof o.name === "string" && typeof o.code === "string"
        ? { t: "join", code: o.code, name: o.name }
        : null;
    case "ready":
      return typeof o.ready === "boolean" ? { t: "ready", ready: o.ready } : null;
    case "turn":
      return (o.turn === "left" || o.turn === "right") && Number.isSafeInteger(o.seq)
        ? { t: "turn", turn: o.turn, seq: o.seq as number }
        : null;
    case "rejoin":
      return typeof o.code === "string" && typeof o.id === "string" && typeof o.token === "string"
        ? { t: "rejoin", code: o.code, id: o.id, token: o.token }
        : null;
    case "chat":
      return typeof o.text === "string" ? { t: "chat", text: o.text } : null;
    case "setSpeed":
      return SPEEDS.includes(o.speed as Speed) ? { t: "setSpeed", speed: o.speed as Speed } : null;
    case "start":
    case "toLobby":
    case "addBot":
    case "removeBot":
    case "leave":
      return { t: o.t };
    default:
      return null;
  }
}
