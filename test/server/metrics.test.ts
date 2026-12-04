import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { loadConfig, makeFullConfig } from "../../src/server/config.js";
import { Metrics } from "../../src/server/metrics.js";
import { createGameServer, type RunningServer } from "../../src/server/server.js";
import { FakeConn, setup } from "./helpers.js";

/** Liest einen Wert aus dem Prometheus-Text, z. B. `pixycles_rooms` oder `pixycles_rounds_total{players="2",humans="2"}`. */
function value(text: string, series: string): number | undefined {
  const line = text.split("\n").find((l) => l.startsWith(series + " "));
  return line === undefined ? undefined : Number(line.slice(series.length + 1));
}

describe("Metrics", () => {
  it("rendert gültiges Prometheus-Textformat", () => {
    const m = new Metrics();
    m.roomsCreated = 2;
    m.roundFinished(3, 1);
    m.roundFinished(3, 1);
    m.roundFinished(2, 2);
    m.limited.message = 4;
    const text = m.render({ playersOnline: 5, rooms: 2, roomsPlaying: 1, connections: 6 });

    expect(text).toContain("# TYPE pixycles_players_online gauge");
    expect(text).toContain("# TYPE pixycles_rounds_total counter");
    expect(value(text, "pixycles_players_online")).toBe(5);
    expect(value(text, "pixycles_connections")).toBe(6);
    expect(value(text, "pixycles_rooms_created_total")).toBe(2);
    expect(value(text, 'pixycles_rounds_total{players="3",humans="1"}')).toBe(2);
    expect(value(text, 'pixycles_rounds_total{players="2",humans="2"}')).toBe(1);
    expect(value(text, 'pixycles_rate_limited_total{kind="message"}')).toBe(4);
    expect(value(text, 'pixycles_rate_limited_total{kind="create"}')).toBe(0);
    expect(m.roundsTotal).toBe(3);
    // Jede Zeile ist Kommentar oder "name{labels} zahl"
    for (const line of text.trim().split("\n"))
      expect(line).toMatch(/^(# (HELP|TYPE) .+|pixycles_[a-z_]+(\{[^}]*\})? \d+)$/);
  });

  it("enthält keine Namen", () => {
    const { manager, send, roomWith } = setup();
    roomWith(["Geheim"]);
    send(new FakeConn(), { t: "create", name: "Auch" });
    const text = manager.metrics.render({ ...manager.liveStats(), connections: 0 });
    expect(text).not.toMatch(/geheim|auch/i);
  });
});

describe("Zählung im RoomManager", () => {
  it("zählt Räume, Beitritte, Spieler online und laufende Räume", () => {
    const { manager, send, roomWith } = setup();
    const { conns, code } = roomWith(["Anna", "Bob"], { ready: false });
    send(conns[0]!, { t: "addBot" });
    send(new FakeConn(), { t: "create", name: "Cleo" });

    expect(manager.metrics.roomsCreated).toBe(2);
    expect(manager.metrics.joins).toBe(3);
    expect(manager.liveStats()).toEqual({ playersOnline: 3, rooms: 2, roomsPlaying: 0 });

    for (const c of conns) send(c, { t: "ready", ready: true });
    send(conns[0]!, { t: "start" });
    expect(manager.liveStats().roomsPlaying).toBe(1);

    // Ein Wiedereinstieg ist kein neuer Beitritt
    const w = conns[1]!.last("welcome")!;
    send(conns[1]!, { t: "leave" });
    send(new FakeConn(), { t: "rejoin", code, id: w.you, token: w.token });
    expect(manager.metrics.joins).toBe(3);
  });

  it("zählt beendete Runden mit Spielern und Menschen", () => {
    const { manager, send, roomWith, runUntil } = setup();
    const { conns, room } = roomWith(["Anna"]);
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "start" });
    runUntil(() => room.phase === "score");
    expect([...manager.metrics.rounds]).toEqual([["2/1", 1]]);
  });

  it("zählt abgelehnte Räume", () => {
    const { manager, send } = setup();
    const conn = new FakeConn();
    const limited = Object.assign(conn, { canCreateRoom: () => false });
    send(limited, { t: "create", name: "Anna" });
    expect(conn.last("error")!.code).toBe("rate_limited");
    expect(manager.metrics.limited.create).toBe(1);
  });
});

describe("Statistik-Endpunkt", () => {
  let server: RunningServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it("ist standardmäßig aus", async () => {
    server = await createGameServer(makeFullConfig({ server: { staticDir: "" } }), 0);
    expect(server.metricsPort).toBeNull();
    const res = await fetch(`http://127.0.0.1:${server.port}/metrics`);
    expect(res.status).toBe(404);
  });

  it("liefert die Werte auf eigenem Port, nicht auf dem Spielport", async () => {
    server = await createGameServer(makeFullConfig({ server: { staticDir: "", metricsPort: 0 } }), 0);
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ t: "create", name: "Anna" }));
    await new Promise((r) => ws.once("message", r));

    const res = await fetch(`http://127.0.0.1:${server.metricsPort}/metrics`);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(value(text, "pixycles_connections")).toBe(1);
    expect(value(text, "pixycles_players_online")).toBe(1);
    expect(value(text, "pixycles_rooms_created_total")).toBe(1);

    expect((await fetch(`http://127.0.0.1:${server.port}/metrics`)).status).toBe(404);
    ws.terminate();
  });

  it("PIXYCLES_METRICS_PORT schaltet sie ein", () => {
    expect(loadConfig({ PIXYCLES_METRICS_PORT: "9091" }).server.metricsPort).toBe(9091);
    expect(loadConfig({}).server.metricsPort).toBeNull();
  });
});
