import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { makeFullConfig } from "../../src/server/config.js";
import { createGameServer, type RunningServer } from "../../src/server/server.js";
import type { ServerMessage } from "../../src/shared/protocol.js";

/** Small test client over a real WebSocket. */
class Client {
  readonly ws: WebSocket;
  readonly msgs: ServerMessage[] = [];
  private waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];

  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on("message", (data) => {
      const m = JSON.parse(data.toString()) as ServerMessage;
      this.msgs.push(m);
      this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.resolve(m), false) : true));
    });
  }

  open() {
    return new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
  }

  send(msg: object) {
    this.ws.send(JSON.stringify(msg));
  }

  /** Waits for the first message (including already received ones) that satisfies `pred`. */
  waitFor<T extends ServerMessage["t"]>(t: T, pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true) {
    type M = Extract<ServerMessage, { t: T }>;
    const match = (m: ServerMessage): m is M => m.t === t && pred(m as M);
    const found = this.msgs.find(match);
    if (found) return Promise.resolve(found as M);
    return new Promise<M>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout while waiting for ${t}`)), 3000);
      this.waiters.push({
        pred: match,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as M);
        },
      });
    });
  }
}

let server: RunningServer | undefined;
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.close();
  await server?.close();
  server = undefined;
});

async function start() {
  const cfg = makeFullConfig({
    game: { width: 60, height: 30, startInset: 5, explosion: { particleCount: 8 } },
    server: { roundStartDelayMs: 50, scoreTimeoutMs: 200 },
  });
  server = await createGameServer(cfg, 0);
  return server;
}

async function client(port: number) {
  const c = new Client(port);
  clients.push(c);
  await c.open();
  return c;
}

describe("WebSocket server", () => {
  it("health check responds", async () => {
    const s = await start();
    const res = await fetch(`http://127.0.0.1:${s.port}/health`);
    expect(await res.json()).toEqual({ ok: true, rooms: 0 });
  });

  it("tells the start screen how many players wait in public rooms", async () => {
    const s = await start();
    const waiting = async () => (await (await fetch(`http://127.0.0.1:${s.port}/api/lobby`)).json()) as unknown;
    expect(await waiting()).toEqual({ waiting: 0 });
    const a = await client(s.port);
    a.send({ t: "quickJoin", name: "Anna" });
    await a.waitFor("welcome");
    expect(await waiting()).toEqual({ waiting: 1 });
  });

  it("two clients: create room, join, start, receive ticks and end of round", async () => {
    const s = await start();
    const a = await client(s.port);
    const b = await client(s.port);

    a.send({ t: "create", name: "Egon" });
    const { code } = await a.waitFor("welcome");
    b.send({ t: "join", code, name: "Whatever" });
    await b.waitFor("welcome");
    a.send({ t: "ready", ready: true });
    b.send({ t: "ready", ready: true });
    await a.waitFor("room", (m) => m.members.length === 2 && m.members.every((p) => p.ready));
    a.send({ t: "start" });

    const rs = await b.waitFor("roundStart");
    expect(rs.players.map((p) => p.name)).toEqual(["Egon", "Whatever"]);
    const first = await b.waitFor("tick");
    expect(first.tick).toBe(1);

    // Egon turns and drives into the top border; Whatever survives
    a.send({ t: "turn", turn: "left", seq: 1 });
    const end = await a.waitFor("roundEnd");
    expect(end.result.reason).toBe("survivor");
    expect(end.messages.at(-1)).toBe("WHATEVER WINS GAME!");

    // Tick numbers arrive without gaps and in order (before the roundEnd)
    await b.waitFor("roundEnd");
    const ticks = b.msgs.filter((m) => m.t === "tick").map((m) => (m as { tick: number }).tick);
    expect(ticks).toEqual(ticks.map((_, i) => i + 1));
    expect(ticks.at(-1)).toBe(end.result.tick);

    // after the timeout round 2 starts automatically
    const rs2 = await a.waitFor("roundStart", (m) => m.round === 2);
    expect(rs2.round).toBe(2);
  });

  it("dropped connection: room is cleaned up", async () => {
    const s = await start();
    const a = await client(s.port);
    a.send({ t: "create", name: "Egon" });
    await a.waitFor("welcome");
    expect(s.manager.roomCount).toBe(1);
    a.ws.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(s.manager.roomCount).toBe(0);
  });

  it("invalid messages are answered with an error", async () => {
    const s = await start();
    const a = await client(s.port);
    a.ws.send("hallo");
    expect((await a.waitFor("error")).code).toBe("bad_message");
  });
});
