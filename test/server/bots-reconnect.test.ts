import { describe, expect, it } from "vitest";
import { decodeCells, encodeCells } from "../../src/shared/protocol.js";
import { FakeConn, setup } from "./helpers.js";

describe("bots in the room", () => {
  it("host adds and removes bots; bots are always ready", () => {
    const { send, roomWith } = setup();
    const { conns } = roomWith(["Anna"], { ready: false });
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "addBot" });
    let members = conns[0]!.last("room")!.members;
    expect(members.map((m) => [m.name, m.bot, m.ready])).toEqual([
      ["Anna", false, false],
      ["BOT1", true, true],
      ["BOT2", true, true],
    ]);
    send(conns[0]!, { t: "removeBot" });
    members = conns[0]!.last("room")!.members;
    expect(members.map((m) => m.name)).toEqual(["Anna", "BOT1"]);
  });

  it("host only, lobby only, not beyond the room size", () => {
    const { send, roomWith } = setup({ server: { maxPlayersPerRoom: 3 } });
    const { conns } = roomWith(["Anna", "Bob"]);
    send(conns[1]!, { t: "addBot" });
    expect(conns[1]!.last("error")!.code).toBe("not_host");
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "addBot" });
    expect(conns[0]!.last("error")!.code).toBe("room_full");
    send(conns[0]!, { t: "start" });
    send(conns[0]!, { t: "removeBot" });
    expect(conns[0]!.last("error")!.code).toBe("wrong_phase");
  });

  it("one human and one bot can play; the bot steers itself", () => {
    const { send, roomWith, runUntil } = setup({ game: { width: 80, height: 50, startInset: 8 } });
    const { conns, room } = roomWith(["Anna"]);
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "start" });
    expect(conns[0]!.last("roundStart")!.players.map((p) => p.name)).toEqual(["Anna", "BOT1"]);
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    const botId = room.members[1]!.id;
    // Anna drives straight into the wall, the bot evades and survives
    expect(conns[0]!.last("roundEnd")!.result.winners).toEqual([botId]);
  });

  it("with one human and bots the game continues after the score screen (not to the lobby)", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns } = roomWith(["Anna"]);
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    send(conns[0]!, { t: "ready", ready: true }); // bot is already ready
    runUntil(() => conns[0]!.all("roundStart").length === 2, 2);
  });

  it("a room with only bots is deleted", () => {
    const { send, manager, roomWith } = setup();
    const { conns } = roomWith(["Anna"]);
    send(conns[0]!, { t: "addBot" });
    send(conns[0]!, { t: "leave" });
    expect(manager.roomCount).toBe(0);
  });
});

describe("Reconnect", () => {
  it("welcome contains a secret token", () => {
    const { roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"]);
    const [a, b] = conns.map((c) => c.last("welcome")!.token);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it("after a drop in the middle of a round: same ID, snapshot of the field, steering works again", () => {
    const { send, manager, roomWith, runUntil, clock } = setup();
    const { conns, code, ids, room } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 5);
    const token = conns[2]!.last("welcome")!.token;
    manager.handleClose(conns[2]!);
    runUntil(() => conns[0]!.all("tick").length === 8);

    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[2], token });
    expect(c.last("welcome")).toMatchObject({ code, you: ids[2], token });
    expect(c.last("room")!.members.find((m) => m.id === ids[2])!.connected).toBe(true);

    const snap = c.last("snapshot")!;
    expect(snap.tick).toBe(8);
    expect(snap.startsInMs).toBe(0);
    expect(decodeCells(snap.cells)).toEqual(room.round!.grid.cells);
    const carl = snap.players.find((p) => p.id === ids[2])!;
    expect(carl).toMatchObject({ x: room.round!.player(ids[2]!).x, alive: true });

    send(c, { t: "turn", turn: "left", seq: 1 });
    runUntil(() => c.all("tick").length === 1);
    expect(room.round!.player(ids[2]!).dir).toBe(0); // was right (1), turned left = up
    expect(clock.t).toBeGreaterThan(0);
  });

  it("after a rejoin sequence numbers start over (client was reloaded)", () => {
    const { send, manager, roomWith, runUntil } = setup();
    const { conns, code, ids, room } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 2);
    send(conns[2]!, { t: "turn", turn: "left", seq: 50 });
    runUntil(() => conns[0]!.all("tick").length === 3);
    const token = conns[2]!.last("welcome")!.token;
    manager.handleClose(conns[2]!);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[2], token });
    const before = room.round!.player(ids[2]!).dir;
    send(c, { t: "turn", turn: "right", seq: 1 });
    runUntil(() => c.all("tick").length === 1);
    expect(room.round!.player(ids[2]!).dir).toBe((before + 1) % 4);
  });

  it("rejoin during the countdown returns the remaining time", () => {
    const { send, manager, roomWith, advance } = setup({ server: { roundStartDelayMs: 1000 } });
    const { conns, code, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    const token = conns[1]!.last("welcome")!.token;
    manager.handleClose(conns[1]!);
    advance(400);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[1], token });
    const snap = c.last("snapshot")!;
    expect(snap.tick).toBe(0);
    // time runs in tick steps (16.7 ms): about 383 ms passed
    expect(snap.startsInMs).toBeGreaterThan(550);
    expect(snap.startsInMs).toBeLessThanOrEqual(650);
  });

  it("rejoin on the score screen returns the last end of round", () => {
    const { send, manager, roomWith, runUntil } = setup();
    const { conns, code, ids } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 1);
    const token = conns[2]!.last("welcome")!.token;
    manager.handleClose(conns[2]!);
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[2], token });
    const end = c.last("roundEnd")!;
    expect(end.round).toBe(1);
    expect(end.continueInMs).toBeLessThanOrEqual(1000);
  });

  it("wrong token or unknown room: rejoin_failed", () => {
    const { send, roomWith } = setup();
    const { conns, code, ids } = roomWith(["Anna", "Bob"]);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[1], token: "0".repeat(32) });
    expect(c.last("error")!.code).toBe("rejoin_failed");
    send(c, { t: "rejoin", code: "ZZZZ", id: ids[1], token: conns[1]!.last("welcome")!.token });
    expect(c.last("error")!.code).toBe("rejoin_failed");
  });

  it("leaving in the lobby = gone; rejoin fails", () => {
    const { send, manager, roomWith } = setup();
    const { conns, code, ids } = roomWith(["Anna", "Bob"]);
    const token = conns[1]!.last("welcome")!.token;
    manager.handleClose(conns[1]!);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[1], token });
    expect(c.last("error")!.code).toBe("rejoin_failed");
  });

  it("a new connection replaces an old one still open (e.g. a hanging connection)", () => {
    const { send, manager, roomWith } = setup();
    const { conns, code, ids, room } = roomWith(["Anna", "Bob"]);
    let closed = false;
    conns[1]!.close = () => (closed = true);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[1], token: conns[1]!.last("welcome")!.token });
    expect(closed).toBe(true);
    expect(room.member(ids[1]!)!.conn).toBe(c);
    expect(manager.session(conns[1]!)).toBeUndefined();
    manager.handleClose(conns[1]!); // late close of the old connection changes nothing
    expect(room.member(ids[1]!)!.conn).toBe(c);
  });

  it("room is kept during the grace period, even if nobody is connected", () => {
    const { send, manager, roomWith, advance } = setup({ server: { reconnectGraceMs: 5000 } });
    const { conns, code, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    const token = conns[0]!.last("welcome")!.token;
    manager.handleClose(conns[0]!);
    manager.handleClose(conns[1]!);
    advance(3000);
    expect(manager.roomCount).toBe(1);
    const c = new FakeConn();
    send(c, { t: "rejoin", code, id: ids[0], token });
    expect(c.last("welcome")).toBeDefined();
    expect(c.last("room")!.hostId).toBe(ids[0]);
    manager.handleClose(c);
    advance(5100);
    expect(manager.roomCount).toBe(0);
  });
});

describe("field encoding", () => {
  it("encodeCells/decodeCells are lossless", () => {
    const cells = new Uint8Array(320 * 200);
    for (let i = 0; i < cells.length; i++) cells[i] = (i * 7) % 8;
    expect(decodeCells(encodeCells(cells))).toEqual(cells);
  });
});
