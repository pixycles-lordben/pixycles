import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { CLOSE_RATE_LIMIT, CLOSE_REPLACED } from "../shared/protocol.js";
import type { FullConfig } from "./config.js";
import { startLoop } from "./loop.js";
import { clientIp, IpLimits, TokenBucket } from "./limits.js";
import { RoomManager } from "./manager.js";
import type { Connection } from "./room.js";
import { serveStatic } from "./static.js";

/**
 * Step of the game loop in ms. Finer than any tick rate, because every room ticks
 * at its own rate (speed setting); a coarse loop would make the ticks uneven.
 */
const LOOP_MS = 4;

export interface RunningServer {
  port: number;
  manager: RoomManager;
  limits: IpLimits;
  /** Port of the metrics, null if disabled. */
  metricsPort: number | null;
  close(): Promise<void>;
}

/** Starts the HTTP server (client files, health check), the WebSocket endpoint `/ws` and the tick loop. */
export async function createGameServer(cfg: FullConfig, port = cfg.server.port): Promise<RunningServer> {
  const manager = new RoomManager(cfg);
  const limits = new IpLimits(cfg.server);
  const now = () => performance.now();

  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, rooms: manager.roomCount }));
      return;
    }
    // For the start screen: how many players are waiting in public rooms (no personal data)
    if (req.url === "/api/lobby") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ waiting: manager.waitingPublic() }));
      return;
    }
    if (cfg.server.staticDir && serveStatic(cfg.server.staticDir, req, res)) return;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: 1024 });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws, req) => {
    const ip = clientIp(req, cfg.server.clientIpHeader);
    if (!limits.connect(ip)) {
      manager.metrics.limited.connection++;
      ws.close(CLOSE_RATE_LIMIT, "too many connections");
      return;
    }
    alive.set(ws, true);
    const messages = new TokenBucket(cfg.server.messagesPerSecond, cfg.server.messageBurst, now());
    let limited = false;
    const conn: Connection = {
      send(msg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
      close() {
        ws.close(CLOSE_REPLACED, "replaced");
      },
      canCreateRoom: () => limits.allowCreate(ip, now()),
    };
    ws.on("pong", () => alive.set(ws, true));
    ws.on("message", (data, isBinary) => {
      if (limited) return;
      if (!messages.take(now())) {
        // No human sends this much: disconnect instead of silently dropping inputs.
        limited = true;
        manager.metrics.limited.message++;
        ws.close(CLOSE_RATE_LIMIT, "too many messages");
        return;
      }
      if (!isBinary) manager.handleMessage(conn, data.toString());
    });
    ws.on("close", () => {
      limits.disconnect(ip);
      manager.handleClose(conn);
    });
    ws.on("error", () => ws.terminate());
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
    limits.prune(now());
  }, cfg.server.heartbeatMs);

  const stopLoop = startLoop(LOOP_MS, (now) => manager.update(now));

  await listen(http, port);

  // Metrics on a separate port; on Fly.io the internal Prometheus scrapes them there
  const metricsHttp =
    cfg.server.metricsPort === null
      ? null
      : createServer((req, res) => {
          if (req.url !== "/metrics") {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("Not found");
            return;
          }
          res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
          res.end(manager.metrics.render({ ...manager.liveStats(), connections: wss.clients.size }));
        });
  if (metricsHttp) await listen(metricsHttp, cfg.server.metricsPort!);

  return {
    port: (http.address() as AddressInfo).port,
    manager,
    limits,
    metricsPort: metricsHttp ? (metricsHttp.address() as AddressInfo).port : null,
    async close() {
      stopLoop();
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
      if (metricsHttp) await new Promise<void>((resolve) => metricsHttp.close(() => resolve()));
    },
  };
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve());
  });
}
