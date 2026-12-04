import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { CLOSE_RATE_LIMIT, CLOSE_REPLACED } from "../shared/protocol.js";
import type { FullConfig } from "./config.js";
import { startLoop } from "./loop.js";
import { clientIp, IpLimits, TokenBucket } from "./limits.js";
import { RoomManager } from "./manager.js";
import type { Connection } from "./room.js";
import { serveStatic } from "./static.js";

export interface RunningServer {
  port: number;
  manager: RoomManager;
  limits: IpLimits;
  close(): Promise<void>;
}

/** Startet HTTP-Server (Client-Dateien, Health-Check), WebSocket-Endpunkt `/ws` und die Tick-Schleife. */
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
    if (cfg.server.staticDir && serveStatic(cfg.server.staticDir, req, res)) return;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: 1024 });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws, req) => {
    const ip = clientIp(req, cfg.server.clientIpHeader);
    if (!limits.connect(ip)) {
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
        // Kein Mensch schickt so viel: Verbindung trennen statt Eingaben stillschweigend zu verwerfen.
        limited = true;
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

  const stopLoop = startLoop(1000 / cfg.game.tickRate, (now) => manager.update(now));

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, () => resolve());
  });

  return {
    port: (http.address() as AddressInfo).port,
    manager,
    limits,
    async close() {
      stopLoop();
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
