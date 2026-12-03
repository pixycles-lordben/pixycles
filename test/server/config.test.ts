import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadConfig, makeFullConfig, type ConfigFile } from "../../src/server/config.js";

describe("Config", () => {
  it("config.example.json ist gültig und enthält genau die Standardwerte", () => {
    const example = JSON.parse(readFileSync("config.example.json", "utf8")) as ConfigFile;
    expect(makeFullConfig(example)).toEqual(makeFullConfig({}));
    // jede Einstellung steht in der Beispieldatei
    const defaults = makeFullConfig({});
    expect(Object.keys(example.server!).sort()).toEqual(Object.keys(defaults.server).sort());
    expect(Object.keys(example.game!).sort()).toEqual(Object.keys(defaults.game).sort());
  });

  it("loadConfig liest die Datei aus PIXELCYCLES_CONFIG; PORT überschreibt den Port", () => {
    const cfg = loadConfig({ PIXELCYCLES_CONFIG: "config.example.json", PORT: "9001" });
    expect(cfg.server.port).toBe(9001);
    expect(cfg.game.width).toBe(320);
  });

  it("ungültige Werte werden abgelehnt", () => {
    expect(() => makeFullConfig({ game: { width: 2 } })).toThrow(/width/);
    expect(() => makeFullConfig({ game: { explosion: { minRange: 5, maxRange: 2 } } })).toThrow(/maxRange/);
    expect(() => makeFullConfig({ server: { maxPlayersPerRoom: 9 } })).toThrow(/maxPlayersPerRoom/);
  });
});
