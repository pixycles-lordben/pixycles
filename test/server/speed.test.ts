import { describe, expect, it } from "vitest";
import { parseClientMessage, SPEED_FACTORS } from "../../src/shared/protocol.js";
import { setup } from "./helpers.js";

describe("game speed", () => {
  it("normal is today's speed, slow 30 % slower, fast 20 % faster", () => {
    expect(SPEED_FACTORS).toEqual({ slow: 0.7, normal: 1, fast: 1.2 });
  });

  it("only accepts the three known speeds", () => {
    expect(parseClientMessage(JSON.stringify({ t: "setSpeed", speed: "fast" }))).toEqual({ t: "setSpeed", speed: "fast" });
    expect(parseClientMessage(JSON.stringify({ t: "setSpeed", speed: "warp" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "setSpeed" }))).toBeNull();
  });

  it("the host sets it in the lobby; everybody sees it", () => {
    const { send, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"], { ready: false });
    send(conns[0]!, { t: "setSpeed", speed: "slow" });
    for (const c of conns) expect(c.last("room")!.speed).toBe("slow");
  });

  it("others cannot change it, nor can the host during a game", () => {
    const { send, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"]);
    send(conns[1]!, { t: "setSpeed", speed: "fast" });
    expect(conns[1]!.last("error")!.code).toBe("not_host");
    send(conns[0]!, { t: "start" });
    send(conns[0]!, { t: "setSpeed", speed: "fast" });
    expect(conns[0]!.last("error")!.code).toBe("wrong_phase");
    expect(conns[0]!.last("room")!.speed).toBe("normal");
  });

  it("roundStart carries the tick rate of the chosen speed", () => {
    const { cfg, send, roomWith } = setup();
    const { conns } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "setSpeed", speed: "fast" });
    send(conns[0]!, { t: "start" });
    expect(conns[1]!.last("roundStart")!.tickRate).toBeCloseTo(cfg.game.tickRate * 1.2);
  });

  it.each([
    ["slow", 0.7],
    ["normal", 1],
    ["fast", 1.2],
  ] as const)("%s: the round ticks %f times the configured rate per second", (speed, factor) => {
    const { cfg, clock, manager, send, roomWith, runUntil } = setup({ game: { width: 400, startInset: 4 } });
    const { conns, room } = roomWith(["Anna", "Bob"]);
    send(conns[0]!, { t: "setSpeed", speed });
    send(conns[0]!, { t: "start" });
    runUntil(() => room.phase === "playing");
    // Drive the room with a fine loop (as the server does) for one second
    const start = room.round!.tickCount;
    const end = clock.t + 1000;
    while (clock.t < end) {
      clock.t += 1;
      manager.update(clock.t);
    }
    const ticks = room.round!.tickCount - start;
    expect(Math.abs(ticks - cfg.game.tickRate * factor)).toBeLessThanOrEqual(1);
  });
});
