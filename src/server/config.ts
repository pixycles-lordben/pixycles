import { readFileSync } from "node:fs";
import { makeConfig, type ConfigOverrides, type GameConfig } from "../game/config.js";
import { MAX_PLAYERS } from "../game/grid.js";

export interface ServerConfig {
  port: number;
  /** Delay between showing the start positions and the first tick. */
  roundStartDelayMs: number;
  /** After this time the score screen moves on, even if not everybody is ready. */
  scoreTimeoutMs: number;
  maxPlayersPerRoom: number;
  maxRooms: number;
  /** Interval for WebSocket pings; connections without a reply are dropped. */
  heartbeatMs: number;
  /**
   * How long a room is kept while no human is connected
   * (so players can come back after a dropped connection).
   */
  reconnectGraceMs: number;
  /** At most this many concurrent WebSocket connections per IP address. */
  maxConnectionsPerIp: number;
  /** Average messages per second and connection; whoever sends more is disconnected. */
  messagesPerSecond: number;
  /** Allowed short burst of messages per connection. */
  messageBurst: number;
  /** New rooms per IP address and minute. */
  roomCreatesPerMinute: number;
  /**
   * Header with the real client IP behind a proxy (on Fly.io "fly-client-ip").
   * Empty = address of the TCP connection. Only set it if a proxy is guaranteed to set the header.
   */
  clientIpHeader: string;
  /**
   * Port for the metrics (`/metrics`, Prometheus format) – separate from the game port, so they
   * are not publicly reachable. null = off, 0 = any free port (tests).
   */
  metricsPort: number | null;
  /** Directory with the built client (vite build); empty = no static files. */
  staticDir: string;
  /** Public rooms: rounds per game, then back to the lobby. */
  publicRounds: number;
  /** Public rooms: automatic start this long after at least 2 players are ready. */
  publicAutoStartMs: number;
}

export const DEFAULT_SERVER_CONFIG: ServerConfig = {
  port: 8080,
  roundStartDelayMs: 1500,
  scoreTimeoutMs: 15000,
  maxPlayersPerRoom: MAX_PLAYERS,
  maxRooms: 500,
  heartbeatMs: 10000,
  reconnectGraceMs: 60000,
  maxConnectionsPerIp: 10,
  messagesPerSecond: 20,
  messageBurst: 40,
  roomCreatesPerMinute: 6,
  clientIpHeader: "",
  metricsPort: null,
  staticDir: "dist/client",
  publicRounds: 5,
  publicAutoStartMs: 10000,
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
    throw new Error(`Invalid config: server.maxPlayersPerRoom must be between 2 and ${MAX_PLAYERS}`);
  return { game: makeConfig(file.game), server };
}

/**
 * Loads the config: optionally a JSON file (path from PIXYCLES_CONFIG),
 * then the environment variables PORT, PIXYCLES_CLIENT_IP_HEADER and PIXYCLES_METRICS_PORT override the file.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): FullConfig {
  let file: ConfigFile = {};
  if (env.PIXYCLES_CONFIG) {
    file = JSON.parse(readFileSync(env.PIXYCLES_CONFIG, "utf8")) as ConfigFile;
  }
  if (env.PORT) file = { ...file, server: { ...file.server, port: Number(env.PORT) } };
  if (env.PIXYCLES_CLIENT_IP_HEADER !== undefined)
    file = { ...file, server: { ...file.server, clientIpHeader: env.PIXYCLES_CLIENT_IP_HEADER } };
  if (env.PIXYCLES_METRICS_PORT)
    file = { ...file, server: { ...file.server, metricsPort: Number(env.PIXYCLES_METRICS_PORT) } };
  return makeFullConfig(file);
}
