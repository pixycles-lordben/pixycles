import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import type { FullConfig } from "./config.js";
import { startLoop } from "./loop.js";
import { RoomManager } from "./manager.js";
import type { Connection } from "./room.js";

export interface RunningServer {
  port: number;
  manager: RoomManager;
  close(): Promise<void>;
}

/** Startet HTTP-Server (Health-Check), WebSocket-Endpunkt `/ws` und die Tick-Schleife. */
export async function createGameServer(cfg: FullConfig, port = cfg.server.port): Promise<RunningServer> {
  const manager = new RoomManager(cfg);

  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, rooms: manager.roomCount }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: 1024 });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws) => {
    alive.set(ws, true);
    const conn: Connection = {
      send(msg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    ws.on("pong", () => alive.set(ws, true));
    ws.on("message", (data, isBinary) => {
      if (!isBinary) manager.handleMessage(conn, data.toString());
    });
    ws.on("close", () => manager.handleClose(conn));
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
  }, cfg.server.heartbeatMs);

  const stopLoop = startLoop(1000 / cfg.game.tickRate, (now) => manager.update(now));

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, () => resolve());
  });

  return {
    port: (http.address() as AddressInfo).port,
    manager,
    async close() {
      stopLoop();
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
