import { readFileSync } from "node:fs";
import { makeConfig, type ConfigOverrides, type GameConfig } from "../game/config.js";
import { MAX_PLAYERS } from "../game/grid.js";

export interface ServerConfig {
  port: number;
  /** Wartezeit zwischen Anzeige der Startpositionen und dem ersten Tick. */
  roundStartDelayMs: number;
  /** Nach dieser Zeit geht es vom Scorescreen weiter, auch wenn nicht alle bereit sind. */
  scoreTimeoutMs: number;
  maxPlayersPerRoom: number;
  maxRooms: number;
  /** Intervall für WebSocket-Pings; Verbindungen ohne Antwort werden getrennt. */
  heartbeatMs: number;
  /**
   * So lange bleibt ein Raum erhalten, in dem gerade kein Mensch verbunden ist
   * (damit Spieler nach einem Verbindungsabbruch zurückkommen können).
   */
  reconnectGraceMs: number;
  /** Verzeichnis mit dem gebauten Client (vite build); leer = keine statischen Dateien. */
  staticDir: string;
}

export const DEFAULT_SERVER_CONFIG: ServerConfig = {
  port: 8080,
  roundStartDelayMs: 1500,
  scoreTimeoutMs: 15000,
  maxPlayersPerRoom: MAX_PLAYERS,
  maxRooms: 500,
  heartbeatMs: 10000,
  reconnectGraceMs: 60000,
  staticDir: "dist/client",
};

export interface FullConfig {
  game: GameConfig;
  server: ServerConfig;
}

export interface ConfigFile {
  game?: ConfigOverrides;
  server?: Partial<ServerConfig>;
}

export function makeFullConfig(file: ConfigFile = {}): FullConfig {
  const server = { ...DEFAULT_SERVER_CONFIG, ...file.server };
  if (server.maxPlayersPerRoom < 2 || server.maxPlayersPerRoom > MAX_PLAYERS)
    throw new Error(`Ungültige Config: server.maxPlayersPerRoom muss zwischen 2 und ${MAX_PLAYERS} liegen`);
  return { game: makeConfig(file.game), server };
}

/**
 * Lädt die Config: optional eine JSON-Datei (Pfad aus PIXELCYCLES_CONFIG),
 * danach überschreibt die Umgebungsvariable PORT den Port.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): FullConfig {
  let file: ConfigFile = {};
  if (env.PIXELCYCLES_CONFIG) {
    file = JSON.parse(readFileSync(env.PIXELCYCLES_CONFIG, "utf8")) as ConfigFile;
  }
  if (env.PORT) file = { ...file, server: { ...file.server, port: Number(env.PORT) } };
  return makeFullConfig(file);
}
