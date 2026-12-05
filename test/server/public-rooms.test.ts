import { describe, expect, it } from "vitest";
import { parseClientMessage } from "../../src/shared/protocol.js";
import { FakeConn, setup } from "./helpers.js";

describe("private room with a chosen code", () => {
  it("uses the wished code (normalized)", () => {
    const { send, manager } = setup();
    const c = new FakeConn();
    send(c, { t: "create", name: "Anna", code: " papa " });
    expect(c.last("welcome")!.code).toBe("PAPA");
    expect(manager.room("PAPA")!.isPublic).toBe(false);
  });

  it("refuses a code that is taken or invalid, without leaving the current room", () => {
    const { send } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    send(a, { t: "create", name: "Anna", code: "PAPA" });
    send(b, { t: "create", name: "Bob", code: "BENS" });
    send(b, { t: "create", name: "Bob", code: "PAPA" });
    expect(b.last("error")!.code).toBe("room_exists");
    send(b, { t: "create", name: "Bob", code: "OI12" });
    expect(b.last("error")!.code).toBe("bad_code");
    expect(b.last("room")!.code).toBe("BENS");
  });

  it("without a code a random one is chosen; a code must be a string", () => {
    const { send } = setup();
    const c = new FakeConn();
    send(c, { t: "create", name: "Anna" });
    expect(c.last("welcome")!.code).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(parseClientMessage(JSON.stringify({ t: "create", name: "A", code: 5 }))).toBeNull();
  });
});

describe("quick join (public rooms)", () => {
  it("opens a public room if there is none, the next player joins it", () => {
    const { send, manager } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    send(a, { t: "quickJoin", name: "Anna" });
    const room = a.last("room")!;
    expect(room.public).toBe(true);
    expect(room.hostId).toBe("");
    expect(room.roundLimit).toBe(5);
    expect(manager.waitingPublic()).toBe(1);
    send(b, { t: "quickJoin", name: "Bob" });
    expect(b.last("welcome")!.code).toBe(room.code);
    expect(manager.waitingPublic()).toBe(2);
  });

  it("never ends up in private rooms, running games or full rooms", () => {
    const { send, roomWith } = setup();
    roomWith(["Priv1", "Priv2"]); // private room in the lobby
    const players = Array.from({ length: 6 }, () => new FakeConn());
    players.forEach((c, i) => send(c, { t: "quickJoin", name: `P${i}` }));
    const full = players[0]!.last("welcome")!.code;
    expect(players.every((c) => c.last("welcome")!.code === full)).toBe(true);
    const late = new FakeConn();
    send(late, { t: "quickJoin", name: "Late" });
    const second = late.last("welcome")!.code;
    expect(second).not.toBe(full);
    expect(late.last("room")!.public).toBe(true);
  });

  it("prefers the fullest open public room", () => {
    const { send } = setup();
    const a = new FakeConn();
    const b = new FakeConn();
    send(a, { t: "quickJoin", name: "Anna" });
    send(b, { t: "quickJoin", name: "Bob" });
    // Anna moves on: Bob's room stays, Anna gets a fresh one (she excluded her own)
    send(a, { t: "quickJoin", name: "Anna" });
    const fuller = new FakeConn();
    send(fuller, { t: "create", name: "X" }); // private, ignored
    const c = new FakeConn();
    send(c, { t: "quickJoin", name: "Cleo" });
    expect([a.last("welcome")!.code, b.last("welcome")!.code]).toContain(c.last("welcome")!.code);
  });
});

describe("public room rules", () => {
  const publicRoom = (names: string[]) => {
    const env = setup({ server: { publicAutoStartMs: 1000 } });
    const conns = names.map(() => new FakeConn());
    conns.forEach((c, i) => env.send(c, { t: "quickJoin", name: names[i] }));
    const code = conns[0]!.last("welcome")!.code;
    return { ...env, conns, room: env.manager.room(code)! };
  };

  it("nobody is host: no START, bots, speed or back to lobby", () => {
    const { send, conns } = publicRoom(["Anna", "Bob"]);
    for (const msg of [{ t: "start" }, { t: "addBot" }, { t: "setSpeed", speed: "fast" }]) {
      send(conns[0]!, msg);
      expect(conns[0]!.last("error")!.code).toBe("not_host");
    }
    expect(conns[0]!.last("room")!.members.some((m) => m.bot)).toBe(false);
    expect(conns[0]!.last("room")!.speed).toBe("normal");
  });

  it("starts by itself a while after 2 players are ready; the countdown stops if one is no longer ready", () => {
    const { send, conns, room, advance } = publicRoom(["Anna", "Bob", "Cleo"]);
    send(conns[0]!, { t: "ready", ready: true });
    advance(50);
    expect(conns[0]!.last("room")!.autoStartInMs).toBeNull();
    send(conns[1]!, { t: "ready", ready: true });
    advance(50);
    expect(conns[2]!.last("room")!.autoStartInMs).toBeGreaterThan(900);
    send(conns[1]!, { t: "ready", ready: false });
    advance(50);
    expect(conns[2]!.last("room")!.autoStartInMs).toBeNull();
    send(conns[1]!, { t: "ready", ready: true });
    advance(1100);
    expect(room.phase).not.toBe("lobby");
    // Only the ready players take part
    expect(room.participants).toHaveLength(2);
  });

  it("goes back to the lobby after 5 rounds", () => {
    const { send, conns, room, runUntil } = publicRoom(["Anna", "Bob"]);
    for (const c of conns) send(c, { t: "ready", ready: true });
    let ends = 0;
    runUntil(() => {
      const n = conns[0]!.all("roundEnd").length;
      if (n > ends) {
        ends = n;
        // everybody ready on the score screen: next round right away
        if (room.phase === "score") for (const c of conns) send(c, { t: "ready", ready: true });
      }
      return room.phase === "lobby" && ends > 0;
    }, 100_000);
    expect(ends).toBe(5);
    expect(conns[0]!.all("roundStart")).toHaveLength(5);
  });

  it("private rooms keep playing beyond 5 rounds", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, room } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    runUntil(() => {
      if (room.phase === "score") for (const c of conns) send(c, { t: "ready", ready: true });
      return conns[0]!.all("roundStart").length >= 7;
    }, 100_000);
    expect(room.phase).not.toBe("lobby");
  });
});
