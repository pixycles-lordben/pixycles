import { seededRng } from "../../src/game/rng.js";
import { makeFullConfig, type ConfigFile } from "../../src/server/config.js";
import { RoomManager } from "../../src/server/manager.js";
import type { Connection } from "../../src/server/room.js";
import type { ServerMessage } from "../../src/shared/protocol.js";

type Of<T extends ServerMessage["t"]> = Extract<ServerMessage, { t: T }>;

export class FakeConn implements Connection {
  msgs: ServerMessage[] = [];
  close?: () => void;
  send(msg: ServerMessage) {
    // wie über das Netz: Kopie, damit spätere Änderungen am Server-Zustand nicht durchschlagen
    this.msgs.push(JSON.parse(JSON.stringify(msg)));
  }
  all<T extends ServerMessage["t"]>(t: T): Of<T>[] {
    return this.msgs.filter((m): m is Of<T> => m.t === t);
  }
  last<T extends ServerMessage["t"]>(t: T): Of<T> | undefined {
    return this.all(t).at(-1);
  }
  clear() {
    this.msgs = [];
  }
}

export function setup(file: ConfigFile = {}) {
  const cfg = makeFullConfig({
    game: { width: 40, height: 20, startInset: 4, ...file.game, explosion: { particleCount: 0, ...file.game?.explosion } },
    server: { roundStartDelayMs: 100, scoreTimeoutMs: 1000, ...file.server },
  });
  const clock = { t: 0 };
  const manager = new RoomManager(cfg, () => clock.t, seededRng(1));
  const stepMs = 1000 / cfg.game.tickRate;

  const send = (conn: Connection, msg: object) => manager.handleMessage(conn, JSON.stringify(msg));

  /** Lässt die Zeit in Tick-Schritten laufen, bis `pred` erfüllt ist. */
  const runUntil = (pred: () => boolean, maxSteps = 10_000) => {
    for (let i = 0; i < maxSteps; i++) {
      if (pred()) return;
      clock.t += stepMs;
      manager.update(clock.t);
    }
    throw new Error("Bedingung nie erfüllt");
  };
  const advance = (ms: number) => {
    const end = clock.t + ms;
    while (clock.t + stepMs <= end) {
      clock.t += stepMs;
      manager.update(clock.t);
    }
  };

  /** Erstellt einen Raum mit n Spielern; alle bereit. */
  const roomWith = (names: string[], { ready = true } = {}) => {
    const conns = names.map(() => new FakeConn());
    send(conns[0]!, { t: "create", name: names[0] });
    const code = conns[0]!.last("welcome")!.code;
    for (let i = 1; i < names.length; i++) send(conns[i]!, { t: "join", code, name: names[i] });
    if (ready) for (const c of conns) send(c, { t: "ready", ready: true });
    const ids = conns.map((c) => c.last("welcome")!.you);
    return { conns, code, ids, room: manager.room(code)! };
  };

  return { cfg, clock, manager, send, runUntil, advance, roomWith };
}
