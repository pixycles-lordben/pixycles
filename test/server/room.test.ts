import { describe, expect, it } from "vitest";
import { FakeConn, setup } from "./helpers.js";

describe("rooms", () => {
  it("create: room code, own ID and room state with host", () => {
    const { manager, send } = setup();
    const c = new FakeConn();
    send(c, { t: "create", name: "  Egon  " });
    const w = c.last("welcome")!;
    expect(w.code).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(c.last("room")).toEqual({
      t: "room",
      code: w.code,
      phase: "lobby",
      hostId: w.you,
      speed: "normal",
      public: false,
      roundLimit: null,
      autoStartInMs: null,
      members: [{ id: w.you, name: "Egon", ready: false, connected: true, bot: false }],
      participants: [],
    });
    expect(manager.roomCount).toBe(1);
  });

  it("join by code (case-insensitive); everybody sees the new player", () => {
    const { send } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    send(a, { t: "create", name: "Anna" });
    const code = a.last("welcome")!.code;
    send(b, { t: "join", code: ` ${code.toLowerCase()} `, name: "Bob" });
    expect(b.last("welcome")!.code).toBe(code);
    expect(a.last("room")!.members.map((m) => m.name)).toEqual(["Anna", "Bob"]);
  });

  it("errors: unknown code, empty name, broken message, no room", () => {
    const { send, manager } = setup();
    const c = new FakeConn();
    send(c, { t: "join", code: "ZZZZ", name: "X" });
    expect(c.last("error")!.code).toBe("room_not_found");
    send(c, { t: "create", name: "   " });
    expect(c.last("error")!.code).toBe("bad_name");
    expect(manager.roomCount).toBe(0);
    manager.handleMessage(c, "{kaputt");
    expect(c.last("error")!.code).toBe("bad_message");
    send(c, { t: "turn", turn: "up", seq: 1 });
    expect(c.last("error")!.code).toBe("bad_message");
    send(c, { t: "ready", ready: true });
    expect(c.last("error")!.code).toBe("not_in_room");
  });

  it("full room is rejected", () => {
    const { send, roomWith } = setup({ server: { maxPlayersPerRoom: 2 } });
    const { code } = roomWith(["Anna", "Bob"]);
    const c = new FakeConn();
    send(c, { t: "join", code, name: "Carl" });
    expect(c.last("error")!.code).toBe("room_full");
  });

  it("duplicate names get a number", () => {
    const { roomWith } = setup();
    const { room } = roomWith(["Egon", "egon", "Egon"]);
    expect(room.members.map((m) => m.name)).toEqual(["Egon", "egon2", "Egon3"]);
  });

  it("names are cleaned up and shortened to 8 characters", () => {
    const { roomWith } = setup();
    const { room } = roomWith(["Ein\u0000sehr   langer Name"]);
    expect(room.members[0]!.name).toBe("Einsehr");
  });

  it("host leaves the lobby: the next one becomes host", () => {
    const { send, roomWith } = setup();
    const { conns, ids, room } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "leave" });
    expect(room.hostId).toBe(ids[1]);
    expect(conns[1]!.last("room")!.members.map((m) => m.name)).toEqual(["Bob", "Carl"]);
  });

  it("empty room is deleted", () => {
    const { manager, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"]);
    manager.handleClose(conns[0]!);
    expect(manager.roomCount).toBe(1);
    manager.handleClose(conns[1]!);
    expect(manager.roomCount).toBe(0);
  });

  it("a new create leaves the old room", () => {
    const { send, manager, roomWith } = setup();
    const { conns, room } = roomWith(["Anna", "Bob"]);
    send(conns[1]!, { t: "create", name: "Bob" });
    expect(room.members.map((m) => m.name)).toEqual(["Anna"]);
    expect(manager.roomCount).toBe(2);
  });
});

describe("game start", () => {
  it("only the host may start, and only with at least 2 ready", () => {
    const { send, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"], { ready: false });
    send(conns[1]!, { t: "start" });
    expect(conns[1]!.last("error")!.code).toBe("not_host");
    send(conns[0]!, { t: "ready", ready: true });
    send(conns[0]!, { t: "start" });
    expect(conns[0]!.last("error")!.code).toBe("not_enough_ready");
    send(conns[1]!, { t: "ready", ready: true });
    send(conns[0]!, { t: "start" });
    expect(conns[0]!.last("roundStart")).toBeDefined();
  });

  it("roundStart goes to everybody, with field size and start positions", () => {
    const { cfg, send, roomWith } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    for (const c of conns) {
      expect(c.last("roundStart")).toEqual({
        t: "roundStart",
        round: 1,
        width: 40,
        height: 20,
        tickRate: cfg.game.tickRate,
        startsInMs: 100,
        players: [
          { id: ids[0], name: "Anna", slot: 0, x: 4, y: 10, dir: 1 },
          { id: ids[1], name: "Bob", slot: 1, x: 35, y: 10, dir: 3 },
        ],
      });
      expect(c.last("room")!.phase).toBe("countdown");
    }
  });

  it("whoever is not ready does not take part but watches", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob", "Carl"], { ready: false });
    send(conns[0]!, { t: "ready", ready: true });
    send(conns[1]!, { t: "ready", ready: true });
    send(conns[0]!, { t: "start" });
    expect(conns[2]!.last("room")!.participants).toEqual([ids[0], ids[1]]);
    expect(conns[2]!.last("roundStart")!.players).toHaveLength(2);
    runUntil(() => conns[2]!.all("tick").length > 0);
  });

  it("nobody can join during a game", () => {
    const { send, roomWith } = setup();
    const { conns, code } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    const c = new FakeConn();
    send(c, { t: "join", code, name: "Carl" });
    expect(c.last("error")!.code).toBe("game_running");
  });
});

describe("tick loop", () => {
  it("after the countdown batched tick messages arrive", () => {
    const { send, roomWith, advance, runUntil, clock } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    advance(90);
    expect(conns[0]!.all("tick")).toHaveLength(0);
    expect(conns[0]!.last("room")!.phase).toBe("countdown");
    runUntil(() => conns[0]!.last("room")!.phase === "playing");
    expect(clock.t).toBeGreaterThanOrEqual(100); // countdown lasts 100 ms
    expect(conns[0]!.all("tick")).toHaveLength(0);
    runUntil(() => conns[1]!.all("tick").length > 0);
    const ticks = conns[1]!.all("tick");
    expect(ticks[0]).toEqual({
      t: "tick",
      tick: 1,
      moves: [
        { id: ids[0], x: 5, y: 10, dir: 1 },
        { id: ids[1], x: 34, y: 10, dir: 3 },
      ],
      deaths: [],
      explosions: [],
      escapes: [],
    });
  });

  it("inputs are applied in the next tick", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 3);
    send(conns[0]!, { t: "turn", turn: "left", seq: 1 });
    send(conns[0]!, { t: "turn", turn: "left", seq: 2 }); // double tap
    runUntil(() => conns[0]!.all("tick").length === 5);
    const [t4, t5] = conns[0]!.all("tick").slice(3);
    expect(t4!.moves.find((m) => m.id === ids[0])).toEqual({ id: ids[0], x: 7, y: 9, dir: 0 });
    expect(t5!.moves.find((m) => m.id === ids[0])).toEqual({ id: ids[0], x: 6, y: 9, dir: 3 });
  });

  it("inputs from spectators are ignored", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, room, ids } = roomWith(["Anna", "Bob", "Carl"], { ready: false });
    send(conns[0]!, { t: "ready", ready: true });
    send(conns[1]!, { t: "ready", ready: true });
    send(conns[0]!, { t: "start" });
    send(conns[2]!, { t: "turn", turn: "left", seq: 1 });
    runUntil(() => conns[0]!.all("tick").length === 1);
    expect(room.round!.players.map((p) => p.id)).toEqual([ids[0], ids[1]]);
    expect(conns[2]!.last("error")).toBeUndefined();
  });
});

describe("end of round and score screen", () => {
  it("roundEnd with result, messages, points and standings", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, ids } = roomWith(["Egon", "Whatever"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("roundEnd").length > 0);
    const end = conns[1]!.last("roundEnd")!;
    // Both drive head-on towards each other in row 10
    expect(end.result.reason).toBe("draw");
    expect(end.messages).toEqual(["WHATEVER KILLS EGON", "EGON KILLS WHATEVER", "DRAW GAME!"]);
    expect(end.scores.map((s) => [s.id, s.kills, s.killed])).toEqual([
      [ids[0], 1, 1],
      [ids[1], 1, 1],
    ]);
    expect(end.standings).toEqual(end.scores);
    expect(end.continueInMs).toBe(1000);
    expect(conns[0]!.last("room")!.phase).toBe("score");
  });

  it("continues as soon as everybody is ready; standings accumulate", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns } = roomWith(["Egon", "Whatever"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    send(conns[0]!, { t: "ready", ready: true });
    send(conns[1]!, { t: "ready", ready: true });
    runUntil(() => conns[0]!.last("roundStart")!.round === 2, 2);
    runUntil(() => conns[0]!.all("roundEnd").length === 2);
    const end2 = conns[0]!.last("roundEnd")!;
    expect(end2.round).toBe(2);
    expect(end2.standings.map((s) => s.kills)).toEqual([2, 2]);
  });

  it("continues after the timeout, even if not everybody is ready", () => {
    const { send, roomWith, runUntil, advance } = setup();
    const { conns } = roomWith(["Egon", "Whatever"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    send(conns[0]!, { t: "ready", ready: true });
    advance(900);
    expect(conns[0]!.all("roundStart")).toHaveLength(1);
    advance(150);
    expect(conns[0]!.all("roundStart")).toHaveLength(2);
  });

  it("host can go back to the lobby", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns } = roomWith(["Egon", "Whatever"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    send(conns[1]!, { t: "toLobby" });
    expect(conns[1]!.last("error")!.code).toBe("not_host");
    send(conns[0]!, { t: "toLobby" });
    const room = conns[1]!.last("room")!;
    expect(room.phase).toBe("lobby");
    expect(room.members.every((m) => !m.ready)).toBe(true);
  });
});

describe("dropped connection in game", () => {
  it("the player stays in the round and keeps driving straight", () => {
    const { send, manager, roomWith, runUntil } = setup();
    const { conns, ids, room } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 2);
    manager.handleClose(conns[2]!);
    const r = conns[0]!.last("room")!;
    expect(r.members.find((m) => m.id === ids[2])!.connected).toBe(false);
    const before = room.round!.player(ids[2]!);
    const [x, dir] = [before.x, before.dir];
    runUntil(() => conns[0]!.all("tick").length === 4);
    expect(room.round!.player(ids[2]!).x).toBe(x + 2);
    expect(room.round!.player(ids[2]!).dir).toBe(dir);
  });

  it("if only one connected player remains, the game returns to the lobby after the score screen", () => {
    const { send, manager, roomWith, runUntil } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => conns[0]!.all("tick").length === 1);
    manager.handleClose(conns[1]!);
    runUntil(() => conns[0]!.all("roundEnd").length === 1);
    send(conns[0]!, { t: "ready", ready: true });
    runUntil(() => conns[0]!.last("room")!.phase === "lobby", 2);
    expect(conns[0]!.last("room")!.members.map((m) => m.id)).toEqual([ids[0]]);
  });

  it("a disconnected host hands over the host role immediately", () => {
    const { send, manager, roomWith } = setup();
    const { conns, ids, room } = roomWith(["Anna", "Bob", "Carl"]);
    send(conns[0]!, { t: "start" });
    manager.handleClose(conns[0]!);
    expect(room.hostId).toBe(ids[1]);
  });
});
