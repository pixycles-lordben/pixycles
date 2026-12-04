/**
 * Nachrichten zwischen Client und Server (JSON über WebSocket).
 * Wird von Server und Client gemeinsam genutzt.
 */
import type { Dir, Turn } from "../game/direction.js";
import type { DeathEvent, MoveEvent, PlayerExplosion, RoundResult } from "../game/round.js";
import type { ScoreRow } from "../game/scoring.js";

/** 8 Zeichen, damit der Scorescreen in 40 Spalten passt (C64-Textbildschirm). */
export const MAX_NAME_LENGTH = 8;
export const ROOM_CODE_LENGTH = 4;
/** WebSocket-Close-Code, wenn eine neue Verbindung dieselbe Sitzung übernimmt. */
export const CLOSE_REPLACED = 4000;
/** WebSocket-Close-Code bei zu vielen Verbindungen oder Nachrichten (Policy Violation). */
export const CLOSE_RATE_LIMIT = 1008;
/** Ohne leicht verwechselbare Zeichen (I, O). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export type Phase = "lobby" | "countdown" | "playing" | "score";

// ---------- Client -> Server ----------

export type ClientMessage =
  | { t: "create"; name: string }
  | { t: "join"; code: string; name: string }
  /** In der Lobby: bereit zum Spielen. Im Scorescreen: bereit für die nächste Runde. */
  | { t: "ready"; ready: boolean }
  /** Nur Host: Spiel starten (mindestens 2 Spieler bereit). */
  | { t: "start" }
  /** Abbiegen; seq ist eine pro Verbindung streng steigende laufende Nummer. */
  | { t: "turn"; turn: Turn; seq: number }
  /** Nur Host: zurück in die Lobby (bricht ein laufendes Spiel ab). */
  | { t: "toLobby" }
  /** Nur Host, nur in der Lobby: Bot auf einen freien Platz setzen / den letzten Bot entfernen. */
  | { t: "addBot" }
  | { t: "removeBot" }
  /** Nach Verbindungsabbruch: mit der ID und dem Token aus `welcome` wieder in den Raum. */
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
  | "room_full"
  | "game_running"
  | "not_in_room"
  | "not_host"
  | "not_enough_ready"
  | "wrong_phase"
  | "server_full"
  | "rejoin_failed"
  | "rate_limited";

export type ServerMessage =
  /**
   * Antwort auf create/join/rejoin: Raum-Code, eigene Spieler-ID und ein geheimer Token,
   * mit dem sich der Client nach einem Verbindungsabbruch wieder anmelden kann.
   */
  | { t: "welcome"; code: string; you: string; token: string }
  /** Raumzustand; wird bei jeder Änderung an alle im Raum geschickt. */
  | { t: "room"; code: string; phase: Phase; hostId: string; members: RoomMember[]; participants: string[] }
  /** Neue Runde: Feldgröße, Startpositionen und Zeit bis zum Start. */
  | {
      t: "roundStart";
      round: number;
      width: number;
      height: number;
      tickRate: number;
      startsInMs: number;
      players: RoundPlayer[];
    }
  /** Kompletter Rundenzustand für einen Client, der mitten in der Runde wieder einsteigt. */
  | {
      t: "snapshot";
      round: number;
      width: number;
      height: number;
      tickRate: number;
      tick: number;
      /** Restzeit des Countdowns (0, wenn die Runde schon läuft). */
      startsInMs: number;
      players: (RoundPlayer & { alive: boolean })[];
      /** Zellen des Feldes, siehe encodeCells. */
      cells: string;
    }
  /** Gebündelte Ereignisse eines Server-Ticks. */
  | {
      t: "tick";
      tick: number;
      moves: MoveEvent[];
      deaths: DeathEvent[];
      explosions: PlayerExplosion[];
      escapes: string[];
    }
  /** Rundenende mit Punkten dieser Runde und Gesamtstand. */
  | {
      t: "roundEnd";
      round: number;
      result: RoundResult;
      messages: string[];
      scores: ScoreRow[];
      standings: ScoreRow[];
      continueInMs: number;
    }
  | { t: "error"; code: ErrorCode; message: string };

// ---------- Feld-Kodierung ----------

/** Zellen (1 Byte je Zelle) als Base64 – funktioniert in Node und im Browser. */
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

// ---------- Validierung ----------

/** Bereinigt einen Spielernamen: Steuerzeichen raus, Leerraum zusammenfassen, Länge begrenzen. */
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

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** Prüft eine eingehende Nachricht. Gibt null zurück, wenn sie ungültig ist. */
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
      return typeof o.name === "string" ? { t: "create", name: o.name } : null;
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
