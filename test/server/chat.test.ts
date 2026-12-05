import { describe, expect, it } from "vitest";
import { MAX_CHAT_LENGTH, parseClientMessage, sanitizeChat } from "../../src/shared/protocol.js";
import { FakeConn, setup } from "./helpers.js";

describe("chat messages", () => {
  it("are cleaned up: one line, uppercase, only font characters, limited length", () => {
    expect(sanitizeChat("  hallo\n  welt\t! ")).toBe("HALLO WELT !");
    expect(sanitizeChat("grüße 🎮 aus köln")).toBe("GRÜSSE AUS KÖLN");
    expect(sanitizeChat("x".repeat(100))).toHaveLength(MAX_CHAT_LENGTH);
    expect(sanitizeChat("  \u0000 🎮 ")).toBeNull();
    expect(sanitizeChat(42)).toBeNull();
  });

  it("only text messages are accepted", () => {
    expect(parseClientMessage(JSON.stringify({ t: "chat", text: "hi" }))).toEqual({ t: "chat", text: "hi" });
    expect(parseClientMessage(JSON.stringify({ t: "chat", text: 1 }))).toBeNull();
  });
});

describe("chat in the room", () => {
  it("in the lobby everybody gets the message with the sender's name, including the sender", () => {
    const { send, roomWith } = setup();
    const { conns, ids } = roomWith(["Anna", "Bob"], { ready: false });
    send(conns[1]!, { t: "chat", text: "good luck" });
    for (const c of conns) expect(c.last("chat")).toEqual({ t: "chat", from: ids[1], name: "Bob", text: "GOOD LUCK" });
  });

  it("is open on the score screen, but not during the countdown or a round", () => {
    const { send, roomWith, runUntil } = setup();
    const { conns, room } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "start" });
    send(conns[0]!, { t: "chat", text: "now?" });
    expect(conns[0]!.last("error")!.code).toBe("wrong_phase");
    runUntil(() => room.phase === "playing");
    send(conns[1]!, { t: "chat", text: "now?" });
    expect(conns[1]!.last("error")!.code).toBe("wrong_phase");
    expect(conns[0]!.all("chat")).toHaveLength(0);
    runUntil(() => room.phase === "score");
    send(conns[1]!, { t: "chat", text: "gg" });
    expect(conns[0]!.last("chat")!.text).toBe("GG");
  });

  it("empty messages are dropped silently", () => {
    const { send, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"], { ready: false });
    send(conns[0]!, { t: "chat", text: "   " });
    expect(conns[1]!.all("chat")).toHaveLength(0);
    expect(conns[0]!.all("error")).toHaveLength(0);
  });

  it("limits each player to short bursts of 3, then about 1 message per second", () => {
    const { send, roomWith, advance } = setup();
    const { conns } = roomWith(["Anna", "Bob"], { ready: false });
    for (let i = 0; i < 4; i++) send(conns[0]!, { t: "chat", text: `m${i}` });
    expect(conns[1]!.all("chat").map((m) => m.text)).toEqual(["M0", "M1", "M2"]);
    expect(conns[0]!.last("error")!.code).toBe("chat_too_fast");
    // The limit is per player
    send(conns[1]!, { t: "chat", text: "me too" });
    expect(conns[0]!.last("chat")!.text).toBe("ME TOO");
    advance(1100);
    send(conns[0]!, { t: "chat", text: "later" });
    expect(conns[1]!.last("chat")!.text).toBe("LATER");
  });

  it("you have to be in a room", () => {
    const { send } = setup();
    const c = new FakeConn();
    send(c, { t: "chat", text: "hello?" });
    expect(c.last("error")!.code).toBe("not_in_room");
  });
});
