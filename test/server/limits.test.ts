import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { loadConfig, makeFullConfig, type ServerConfig } from "../../src/server/config.js";
import { clientIp, IpLimits, TokenBucket } from "../../src/server/limits.js";
import { createGameServer, type RunningServer } from "../../src/server/server.js";
import { CLOSE_RATE_LIMIT, type ServerMessage } from "../../src/shared/protocol.js";

describe("TokenBucket", () => {
  it("erlaubt die Spitze, danach nur noch die Rate", () => {
    const b = new TokenBucket(10, 3, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
    expect(b.take(50)).toBe(false); // erst ein halbes Token nachgefüllt
    expect(b.take(100)).toBe(true);
    expect(b.take(100)).toBe(false);
  });

  it("füllt nie über die Spitze hinaus auf", () => {
    const b = new TokenBucket(10, 2, 0);
    expect(b.isFull(60_000)).toBe(true);
    expect([b.take(60_000), b.take(60_000), b.take(60_000)]).toEqual([true, true, false]);
  });
});

describe("IpLimits", () => {
  it("begrenzt gleichzeitige Verbindungen pro IP", () => {
    const l = new IpLimits({ maxConnectionsPerIp: 2, roomCreatesPerMinute: 6 });
    expect([l.connect("a"), l.connect("a"), l.connect("a")]).toEqual([true, true, false]);
    expect(l.connect("b")).toBe(true);
    l.disconnect("a");
    expect(l.connect("a")).toBe(true);
  });

  it("begrenzt neue Räume pro IP und Minute", () => {
    const l = new IpLimits({ maxConnectionsPerIp: 10, roomCreatesPerMinute: 2 });
    expect([l.allowCreate("a", 0), l.allowCreate("a", 0), l.allowCreate("a", 0)]).toEqual([true, true, false]);
    expect(l.allowCreate("b", 0)).toBe(true);
    expect(l.allowCreate("a", 30_000)).toBe(true); // 2 pro Minute = eins alle 30 s
  });

  it("vergisst IPs ohne Verbindung und mit vollem Kontingent", () => {
    const l = new IpLimits({ maxConnectionsPerIp: 10, roomCreatesPerMinute: 2 });
    l.connect("a");
    l.allowCreate("a", 0);
    l.allowCreate("b", 0);
    l.disconnect("a");
    l.prune(10_000);
    expect(l.trackedIps).toBe(2); // beide Kontingente noch nicht wieder voll
    l.prune(60_000);
    expect(l.trackedIps).toBe(0);
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>, remote = "10.0.0.1") =>
    ({ headers, socket: { remoteAddress: remote } }) as unknown as IncomingMessage;

  it("nimmt ohne konfigurierten Header die Socket-Adresse, auch wenn ein Header mitkommt", () => {
    expect(clientIp(req({ "fly-client-ip": "1.2.3.4" }), "")).toBe("10.0.0.1");
  });

  it("nimmt den konfigurierten Header (erster Eintrag), sonst die Socket-Adresse", () => {
    expect(clientIp(req({ "fly-client-ip": "1.2.3.4" }), "Fly-Client-IP")).toBe("1.2.3.4");
    expect(clientIp(req({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" }), "x-forwarded-for")).toBe("5.6.7.8");
    expect(clientIp(req({}), "fly-client-ip")).toBe("10.0.0.1");
  });

  it("PIXYCLES_CLIENT_IP_HEADER setzt den Header", () => {
    expect(loadConfig({ PIXYCLES_CLIENT_IP_HEADER: "fly-client-ip" }).server.clientIpHeader).toBe("fly-client-ip");
    expect(loadConfig({}).server.clientIpHeader).toBe("");
  });
});

describe("Limits im WebSocket-Server", () => {
  let server: RunningServer | undefined;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    await server?.close();
    server = undefined;
  });

  async function start(overrides: Partial<ServerConfig>) {
    server = await createGameServer(makeFullConfig({ server: { staticDir: "", ...overrides } }), 0);
    return server.port;
  }

  function connect(port: number) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    sockets.push(ws);
    const msgs: ServerMessage[] = [];
    ws.on("message", (d) => msgs.push(JSON.parse(d.toString()) as ServerMessage));
    const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
    const opened = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return { ws, msgs, closed, opened };
  }

  const waitUntil = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(cond()).toBe(true);
  };

  it("trennt Verbindungen über dem Limit pro IP", async () => {
    const port = await start({ maxConnectionsPerIp: 2 });
    const a = connect(port);
    const b = connect(port);
    await Promise.all([a.opened, b.opened]);
    const c = connect(port);
    expect(await c.closed).toBe(CLOSE_RATE_LIMIT);

    // Nach dem Schließen einer Verbindung ist wieder Platz
    a.ws.close();
    await a.closed;
    await new Promise((r) => setTimeout(r, 50)); // Server verarbeitet das Schließen
    const d = connect(port);
    await d.opened;
    await new Promise((r) => setTimeout(r, 50));
    expect(d.ws.readyState).toBe(WebSocket.OPEN);
  });

  it("trennt eine Verbindung, die Nachrichten flutet", async () => {
    const port = await start({ messagesPerSecond: 5, messageBurst: 10 });
    const a = connect(port);
    await a.opened;
    for (let i = 0; i < 50; i++) a.ws.send(JSON.stringify({ t: "leave" }));
    expect(await a.closed).toBe(CLOSE_RATE_LIMIT);
  });

  it("lässt normale Nachrichtenmengen durch", async () => {
    const port = await start({ messagesPerSecond: 5, messageBurst: 10 });
    const a = connect(port);
    await a.opened;
    for (let i = 0; i < 10; i++) a.ws.send(JSON.stringify({ t: "leave" }));
    await new Promise((r) => setTimeout(r, 100));
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
  });

  it("begrenzt neue Räume pro IP", async () => {
    const port = await start({ roomCreatesPerMinute: 2 });
    const a = connect(port);
    await a.opened;
    for (let i = 0; i < 3; i++) a.ws.send(JSON.stringify({ t: "create", name: "A" }));
    await waitUntil(() => a.msgs.some((m) => m.t === "error"));
    expect(a.msgs.filter((m) => m.t === "welcome")).toHaveLength(2);
    expect(a.msgs.find((m) => m.t === "error")).toMatchObject({ code: "rate_limited" });
    // Der abgelehnte Versuch lässt den Spieler in seinem Raum; der erste Raum wurde beim zweiten verlassen und gelöscht
    await waitUntil(() => server!.manager.roomCount === 1);
  });
});
